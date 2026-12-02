import { loadLookTokens, quantizeTime, getSafeBandPx } from './token-loader.js';

export { loadLookTokens, quantizeTime, getSafeBandPx };

const grainTileCache = new Map();

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function getGrainTile(amount, seed) {
  const key = `${seed >>> 0}:${Math.round(amount * 1000)}`;
  if (grainTileCache.has(key)) return grainTileCache.get(key);

  const size = 128;
  const tile =
    typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(size, size)
      : document.createElement('canvas');
  tile.width = size;
  tile.height = size;
  const tctx = tile.getContext('2d');
  const img = tctx.createImageData(size, size);
  const data = img.data;
  const rand = mulberry32(seed);
  const alpha = Math.max(0, Math.min(255, Math.round(amount * 255)));

  for (let i = 0; i < data.length; i += 4) {
    const v = Math.floor(rand() * 256);
    data[i] = v;
    data[i + 1] = v;
    data[i + 2] = v;
    data[i + 3] = alpha;
  }
  tctx.putImageData(img, 0, 0);
  grainTileCache.set(key, tile);
  return tile;
}

export function drawGrainOverlay(ctx, w, h, amount = 0.04, seed = 1) {
  if (!ctx || w <= 0 || h <= 0 || !Number.isFinite(amount) || amount <= 0) return;
  const clamped = Math.min(1, amount);
  ctx.save();
  if (typeof document !== 'undefined' || typeof OffscreenCanvas !== 'undefined') {
    const tile = getGrainTile(clamped, seed);
    const pattern = ctx.createPattern(tile, 'repeat');
    if (pattern) {
      ctx.globalCompositeOperation = 'overlay';
      ctx.fillStyle = pattern;
      ctx.fillRect(0, 0, w, h);
    }
  } else {
    const rand = mulberry32(seed);
    ctx.fillStyle = `rgba(128, 128, 128, ${clamped})`;
    const count = Math.min(2000, Math.floor((w * h) / 512));
    for (let i = 0; i < count; i += 1) {
      ctx.fillRect(Math.floor(rand() * w), Math.floor(rand() * h), 2, 2);
    }
  }
  ctx.restore();
}

export async function bootCanvasApp({ renderFrame, tokensUrl, timelineUrl, canvas } = {}) {
  const tokens = tokensUrl ? await loadLookTokens(tokensUrl) : {};
  let timeline = { duration: 0, fps: 30, width: 1080, height: 1920, shots: [] };
  if (timelineUrl) {
    const res = await fetch(timelineUrl);
    if (!res.ok) {
      throw new Error(`Failed to load timeline (${res.status}): ${timelineUrl}`);
    }
    timeline = await res.json();
  }

  const params = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams();
  const baseW = Number(timeline?.width ?? 1080);
  const baseH = Number(timeline?.height ?? 1920);
  const width = Number(params.get('width')) || baseW;
  const height = Math.round((width * baseH) / baseW);

  const targetCanvas = canvas ?? document.querySelector('#frame') ?? document.querySelector('canvas');
  if (!targetCanvas) {
    throw new Error('bootCanvasApp requires a canvas element (#frame or canvas).');
  }
  targetCanvas.width = width;
  targetCanvas.height = height;
  const ctx = targetCanvas.getContext('2d', { willReadFrequently: true });
  const maxDuration = Number(timeline?.duration) > 0 ? Number(timeline.duration) : Infinity;

  function renderAt(time) {
    const clamped = Math.max(0, Math.min(Number(time) || 0, maxDuration));
    const qt = quantizeTime(clamped, tokens);
    const shot = Array.isArray(timeline?.shots)
      ? timeline.shots.find((s) => qt < s.end) ?? timeline.shots.at(-1) ?? null
      : null;
    const safeBand = getSafeBandPx(tokens, width, height);
    renderFrame({ ctx, t: qt, rawTime: clamped, width, height, tokens, timeline, shot, safeBand });
    return { t: qt, rawTime: clamped, shot: shot?.id ?? null };
  }

  if (typeof window !== 'undefined') {
    window.__renderAt = renderAt;
    window.__codeVideo = { renderer: 'canvas', canvas: targetCanvas, ctx, tokens, timeline };
    window.addEventListener('hf-seek', ({ detail }) => renderAt(detail?.time ?? 0));
  }

  renderAt(0);
  return { canvas: targetCanvas, ctx, tokens, timeline, renderAt };
}
