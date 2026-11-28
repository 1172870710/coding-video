export async function loadLookTokens(url) {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to load look tokens (${res.status}): ${url}`);
  }
  return res.json();
}

export function quantizeTime(t, tokens = {}) {
  const raw = Math.max(0, Number(t) || 0);
  const stepFps = Number(tokens?.motion?.step_fps ?? tokens?.motion?.stepFps ?? 0);
  if (Number.isFinite(stepFps) && stepFps > 0) {
    return Math.floor(raw * stepFps + 1e-9) / stepFps;
  }
  return raw;
}

export function getSafeBandPx(tokens = {}, width = 1080, height = 1920) {
  const safe = tokens?.safe_area ?? {};
  const band = safe.subtitle_band_pct ?? safe.subtitle_band ?? safe;
  let topRatio = 0.70;
  let bottomRatio = 0.73;

  if (Array.isArray(band) && band.length >= 2) {
    topRatio = Number(band[0]);
    bottomRatio = Number(band[1]);
  } else if (band && typeof band === 'object') {
    if (band.top !== undefined && band.bottom !== undefined) {
      topRatio = Number(band.top);
      bottomRatio = Number(band.bottom);
    } else if (band.y_min !== undefined && band.y_max !== undefined) {
      topRatio = Number(band.y_min);
      bottomRatio = Number(band.y_max);
    } else if (band.y !== undefined && band.height !== undefined) {
      topRatio = Number(band.y);
      bottomRatio = Number(band.y) + Number(band.height);
    }
  }

  const marginXRatio = Number(safe.margin_pct ?? safe.margin_x ?? 0.08);
  const topPx = Math.round(topRatio * height);
  const bottomPx = Math.round(bottomRatio * height);
  return {
    topRatio,
    bottomRatio,
    topPx,
    bottomPx,
    heightPx: Math.max(0, bottomPx - topPx),
    marginXPx: Math.round(marginXRatio * width),
    width,
    height,
  };
}
