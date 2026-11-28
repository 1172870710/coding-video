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
