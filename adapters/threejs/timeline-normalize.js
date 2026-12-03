function isPlainObject(val) {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function roundTime(t) {
  return Math.round(t * 1e6) / 1e6;
}

/**
 * Normalize relative and absolute timing across shots, callouts, and sfx
 * without mutating the input episode object.
 */
export function normalizeEpisodeTimeline(rawEpisode) {
  const src = isPlainObject(rawEpisode) ? rawEpisode : {};
  const rawShots = Array.isArray(src.shots) ? src.shots : [];
  const shots = [];
  const shotMap = Object.create(null);

  let cursor = 0;
  let usedRelativeShot = false;

  for (let i = 0; i < rawShots.length; i += 1) {
    const raw = isPlainObject(rawShots[i]) ? rawShots[i] : {};
    const hasStart = raw.start !== undefined && raw.start !== null && Number.isFinite(Number(raw.start));
    const hasDuration = raw.duration !== undefined && raw.duration !== null && Number.isFinite(Number(raw.duration)) && Number(raw.duration) > 0;
    const hasEnd = raw.end !== undefined && raw.end !== null && Number.isFinite(Number(raw.end));

    if (!hasStart || hasDuration) {
      usedRelativeShot = true;
    }

    const start = roundTime(hasStart ? Number(raw.start) : cursor);
    const duration = hasDuration
      ? roundTime(Math.max(0.001, Number(raw.duration)))
      : hasEnd
        ? roundTime(Math.max(0.001, Number(raw.end) - start))
        : 1;
    const end = hasDuration
      ? roundTime(start + duration)
      : hasEnd
        ? roundTime(Math.max(start + 0.001, Number(raw.end)))
        : roundTime(start + 1);
    cursor = Math.max(cursor, end);

    const normalized = {
      ...raw,
      start,
      end,
      duration,
    };
    shots.push(normalized);
    if (normalized.id) {
      shotMap[String(normalized.id)] = normalized;
    }
  }

  const lastEnd = shots.reduce((mx, s) => Math.max(mx, s.end), 0);
  const rawEpDur = src.duration !== undefined && src.duration !== null && Number.isFinite(Number(src.duration))
    ? Number(src.duration)
    : null;

  let duration;
  if (usedRelativeShot || rawEpDur === null) {
    const candidate = Math.max(rawEpDur || 0, lastEnd);
    duration = candidate > 0 ? candidate : 4;
  } else {
    duration = Math.max(0.5, rawEpDur);
  }

  const rawCallouts = Array.isArray(src.callouts) ? src.callouts : [];
  const callouts = rawCallouts.map((raw) => {
    if (!isPlainObject(raw)) return raw;
    const shotKey = raw.shot ? String(raw.shot) : null;
    const shotObj = shotKey ? shotMap[shotKey] : null;
    if (shotObj) {
      const hasTimeOffset = raw.timeOffset !== undefined && Number.isFinite(Number(raw.timeOffset));
      const hasNumericOffset = !Array.isArray(raw.offset) && raw.offset !== undefined && raw.offset !== null && Number.isFinite(Number(raw.offset));
      const timeOff = hasTimeOffset ? Number(raw.timeOffset) : (hasNumericOffset ? Number(raw.offset) : 0);
      const start = (hasTimeOffset || hasNumericOffset || raw.start === undefined)
        ? shotObj.start + timeOff
        : Number(raw.start);
      const end = raw.duration !== undefined
        ? start + Math.max(0.01, Number(raw.duration))
        : raw.end !== undefined
          ? Number(raw.end)
          : shotObj.end;
      return { ...raw, start, end };
    }
    if (raw.start !== undefined && raw.duration !== undefined && raw.end === undefined) {
      const start = Number(raw.start) || 0;
      return { ...raw, start, end: start + Math.max(0.01, Number(raw.duration)) };
    }
    return { ...raw };
  });

  const rawSfx = Array.isArray(src.sfx) ? src.sfx : [];
  const sfx = rawSfx.map((raw) => {
    if (!isPlainObject(raw)) return raw;
    const shotKey = raw.shot ? String(raw.shot) : null;
    const shotObj = shotKey ? shotMap[shotKey] : null;
    if (shotObj) {
      const at = (raw.offset !== undefined || raw.at === undefined)
        ? shotObj.start + (Number(raw.offset ?? 0) || 0)
        : Number(raw.at);
      return { ...raw, at };
    }
    return { ...raw, at: Number(raw.at ?? 0) || 0 };
  });

  return {
    ...src,
    duration,
    shots,
    callouts,
    sfx,
  };
}
