#!/usr/bin/env node
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const DEFAULT_ROOT = resolve(__dirname, '..');
const PATHS_FILE = resolve(__dirname, 'paths.json');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff2': 'font/woff2',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream',
  '.hdr': 'application/octet-stream',
  '.exr': 'application/octet-stream',
  '.wasm': 'application/wasm',
  '.ktx2': 'image/ktx2',
};

function printUsage() {
  console.log(
    [
      'Usage: node tools/spatial-linter.mjs (--url <http://...> | --entry <path/to/index.html>) [options]',
      '',
      'Options:',
      '  --url <url>           Target HTTP/HTTPS URL to inspect',
      '  --entry <file>        Local HTML entry file served via ephemeral HTTP server',
      '  --root <dir>          Static server root (default: d:\\ClaudeWorkspace\\代码视频)',
      '  --engine <mode>       auto | threejs | canvas (default: auto)',
      '  --samples <n>         Number of samples when --times omitted (default: 6)',
      '  --times <t1,t2,...>   Comma-separated sample timestamps in seconds',
      '  --out <path>          Write JSON report to file',
      '  --screenshot <path>   Save PNG screenshot of first sampled frame',
      '  --cpu                 Use SwiftShader CPU fallback instead of D3D11 GPU',
      '  -h, --help            Show this help message',
    ].join('\n')
  );
}

function parseArgs(argv) {
  const opts = {
    url: null,
    entry: null,
    root: DEFAULT_ROOT,
    rootExplicit: false,
    engine: 'auto',
    samples: 6,
    times: null,
    out: null,
    screenshot: null,
    cpu: process.env.CODEVIDEO_CPU === '1',
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
      return opts;
    }
    const next = () => {
      if (i + 1 >= argv.length) {
        throw new Error(`Missing value for ${arg}`);
      }
      i += 1;
      return argv[i];
    };
    switch (arg) {
      case '--url':
        opts.url = next();
        break;
      case '--entry':
        opts.entry = next();
        break;
      case '--root':
        opts.root = resolve(next());
        opts.rootExplicit = true;
        break;
      case '--engine':
        opts.engine = String(next()).toLowerCase();
        if (!['auto', 'threejs', 'canvas'].includes(opts.engine)) {
          throw new Error(`Invalid --engine "${opts.engine}". Expected auto|threejs|canvas`);
        }
        break;
      case '--samples': {
        const val = Number(next());
        if (!Number.isInteger(val) || val < 1) {
          throw new Error(`Invalid --samples "${val}". Expected positive integer`);
        }
        opts.samples = val;
        break;
      }
      case '--times': {
        const raw = next();
        const parsed = raw
          .split(',')
          .map((s) => Number(s.trim()))
          .filter((n) => Number.isFinite(n) && n >= 0);
        if (parsed.length === 0) {
          throw new Error(`Invalid --times "${raw}". Expected comma-separated non-negative numbers`);
        }
        opts.times = parsed;
        break;
      }
      case '--out':
        opts.out = resolve(next());
        break;
      case '--screenshot':
        opts.screenshot = resolve(next());
        break;
      case '--cpu':
        opts.cpu = true;
        break;
      default:
        throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (!opts.url && !opts.entry) {
    throw new Error('Either --url or --entry is required');
  }
  if (opts.url && opts.entry) {
    throw new Error('Specify either --url or --entry, not both');
  }
  return opts;
}

async function isFile(filePath) {
  return stat(filePath)
    .then((info) => info.isFile())
    .catch(() => false);
}

function isInsideDir(baseDir, candidatePath) {
  const normBase = resolve(baseDir);
  const normCand = resolve(candidatePath);
  return normCand === normBase || normCand.startsWith(normBase + sep);
}

async function loadPlaywright(playwrightNodeModules) {
  const nmRoot = resolve(playwrightNodeModules);
  const req = createRequire(resolve(nmRoot, 'package.json'));
  for (const pkg of ['playwright', 'playwright-core']) {
    try {
      return req(pkg);
    } catch {
      // Try next candidate
    }
  }
  for (const relEntry of ['playwright/index.mjs', 'playwright-core/index.mjs']) {
    const candidate = resolve(nmRoot, relEntry);
    if (await isFile(candidate)) {
      return import(pathToFileURL(candidate).href);
    }
  }
  throw new Error(`Unable to load playwright or playwright-core from ${nmRoot}`);
}

async function startStaticServer(rootDir, playwrightNodeModules) {
  const normRoot = resolve(rootDir);
  const nmRoot = playwrightNodeModules ? resolve(playwrightNodeModules) : null;
  const threeRoot = nmRoot ? resolve(nmRoot, 'three') : null;

  const server = createServer(async (req, res) => {
    try {
      const parsedUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
      let pathname = decodeURIComponent(parsedUrl.pathname);
      if (pathname === '/') pathname = '/index.html';

      const relPath = pathname.replace(/^\/+/, '');
      let filePath = resolve(normRoot, relPath);

      if (!isInsideDir(normRoot, filePath)) {
        res.writeHead(403).end();
        return;
      }

      if (!(await isFile(filePath))) {
        if (pathname === '/favicon.ico') {
          res.writeHead(204).end();
          return;
        }
        if (pathname.startsWith('/_ext_three/') && threeRoot) {
          const suffix = pathname.slice('/_ext_three/'.length);
          const candidate = resolve(threeRoot, suffix);
          if (isInsideDir(threeRoot, candidate) && (await isFile(candidate))) {
            filePath = candidate;
          } else {
            res.writeHead(404).end();
            return;
          }
        } else if (pathname.startsWith('/node_modules/') && nmRoot) {
          const suffix = pathname.slice('/node_modules/'.length);
          const candidate = resolve(nmRoot, suffix);
          if (isInsideDir(nmRoot, candidate) && (await isFile(candidate))) {
            filePath = candidate;
          } else {
            res.writeHead(404).end();
            return;
          }
        } else {
          res.writeHead(404).end();
          return;
        }
      }

      const ext = extname(filePath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
        'Cache-Control': 'no-store',
      });
      const stream = createReadStream(filePath);
      stream.on('error', () => {
        if (!res.headersSent) res.writeHead(500);
        res.end();
      });
      stream.pipe(res);
    } catch {
      if (!res.headersSent) res.writeHead(404);
      res.end();
    }
  });

  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  return {
    server,
    baseUrl: `http://127.0.0.1:${address.port}`,
  };
}

function computeSampleTimesInPage({ customTimes, samples }) {
  if (Array.isArray(customTimes) && customTimes.length > 0) {
    return customTimes;
  }
  const cv = window.__codeVideo ?? {};
  const timeline = cv.timeline ?? {};
  const shots = Array.isArray(timeline.shots) ? timeline.shots : [];
  if (shots.length > 0) {
    const midpoints = shots
      .map((s) => {
        const start = Number(s?.start ?? s?.t_start ?? 0);
        const end = Number(s?.end ?? s?.t_end ?? start);
        if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
        return Math.max(0, (start + end) * 0.5);
      })
      .filter((v) => v !== null);
    if (midpoints.length > 0) {
      if (midpoints.length <= samples) return midpoints;
      if (samples === 1) return [midpoints[0]];
      const picked = [];
      for (let i = 0; i < samples; i += 1) {
        const idx = Math.round((i * (midpoints.length - 1)) / (samples - 1));
        picked.push(midpoints[idx]);
      }
      return picked;
    }
  }
  const duration = Number(timeline.duration ?? timeline.meta?.duration_sec ?? 0);
  if (Number.isFinite(duration) && duration > 0) {
    if (samples === 1) return [duration * 0.5];
    return Array.from({ length: samples }, (_, i) => (i / (samples - 1)) * duration);
  }
  return [0];
}

async function evaluateSampleInPage({ t, enginePreference }) {
  const renderResult = await window.__renderAt(t);
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

  const cv = window.__codeVideo ?? {};
  let engine = enginePreference;
  if (engine === 'auto') {
    const declared = String(cv.renderer ?? '').toLowerCase();
    if (declared === 'threejs' || declared === 'canvas') {
      engine = declared;
    } else if (cv.THREE && cv.scene && cv.camera) {
      engine = 'threejs';
    } else if (cv.threeRenderer) {
      engine = 'threejs';
    } else {
      engine = 'canvas';
    }
  }

  const canvas = cv.canvas ?? document.querySelector('#frame') ?? document.querySelector('canvas');
  const errors = [];
  const warnings = [];
  const round4 = (v) => (Number.isFinite(v) ? Math.round(v * 10000) / 10000 : null);

  let rgbStddev = 0;
  let bottomMeanLum = 0;
  let safeBandMeanLum = null;
  let expectedCaptionColor = '#FFFFFF';
  let subtitleContrast = 0;
  let safeBandContrast = null;

  if (!canvas || canvas.width <= 0 || canvas.height <= 0) {
    errors.push({
      code: 'BLANK_FRAME',
      t,
      message: 'No renderable canvas element or zero canvas dimensions',
    });
  } else {
    const probeW = 180;
    const aspect = canvas.height / Math.max(1, canvas.width);
    const probeH = Math.max(64, Math.min(360, Math.round(probeW * aspect)));
    const probe = document.createElement('canvas');
    probe.width = probeW;
    probe.height = probeH;
    const pctx = probe.getContext('2d', { willReadFrequently: true });
    pctx.drawImage(canvas, 0, 0, probeW, probeH);
    const data = pctx.getImageData(0, 0, probeW, probeH).data;

    const totalPx = probeW * probeH;
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    let sumR2 = 0;
    let sumG2 = 0;
    let sumB2 = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      sumR += r;
      sumG += g;
      sumB += b;
      sumR2 += r * r;
      sumG2 += g * g;
      sumB2 += b * b;
    }
    const meanR = sumR / totalPx;
    const meanG = sumG / totalPx;
    const meanB = sumB / totalPx;
    const varR = Math.max(0, sumR2 / totalPx - meanR * meanR);
    const varG = Math.max(0, sumG2 / totalPx - meanG * meanG);
    const varB = Math.max(0, sumB2 / totalPx - meanB * meanB);
    rgbStddev = Math.sqrt((varR + varG + varB) / 3);

    if (rgbStddev < 1.0) {
      errors.push({
        code: 'BLANK_FRAME',
        t,
        message: `Frame RGB stddev ${rgbStddev.toFixed(3)} < 1.0`,
        detail: { rgbStddev: round4(rgbStddev) },
      });
    }

    const linLut = new Float64Array(256);
    for (let v = 0; v < 256; v += 1) {
      const s = v / 255;
      linLut[v] = s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    }

    const measureBandLuminance = (yMinRatio, yMaxRatio) => {
      const y0 = Math.max(0, Math.min(probeH - 1, Math.floor(yMinRatio * probeH)));
      const y1 = Math.max(y0 + 1, Math.min(probeH, Math.ceil(yMaxRatio * probeH)));
      let sumL = 0;
      let count = 0;
      for (let y = y0; y < y1; y += 1) {
        const rowStart = y * probeW * 4;
        for (let x = 0; x < probeW; x += 1) {
          const idx = rowStart + x * 4;
          const lum =
            0.2126 * linLut[data[idx]] +
            0.7152 * linLut[data[idx + 1]] +
            0.0722 * linLut[data[idx + 2]];
          sumL += lum;
          count += 1;
        }
      }
      return count > 0 ? sumL / count : 0;
    };

    const captionLuminance = (hex) => {
      const clean = String(hex).replace('#', '');
      const r = parseInt(clean.slice(0, 2), 16);
      const g = parseInt(clean.slice(2, 4), 16);
      const b = parseInt(clean.slice(4, 6), 16);
      return 0.2126 * linLut[r] + 0.7152 * linLut[g] + 0.0722 * linLut[b];
    };

    const contrastRatio = (l1, l2) => {
      const hi = Math.max(l1, l2);
      const lo = Math.min(l1, l2);
      return (hi + 0.05) / (lo + 0.05);
    };

    const tokens = cv.tokens ?? {};
    const subtitleTheme = String(tokens?.subtitle?.theme ?? '').toLowerCase();

    const evalBand = (label, yMin, yMax) => {
      const meanLum = measureBandLuminance(yMin, yMax);
      const capHex = subtitleTheme === 'dark' || meanLum > 0.65 ? '#111111' : '#FFFFFF';
      const capLum = captionLuminance(capHex);
      const ratio = contrastRatio(meanLum, capLum);
      if (ratio < 3.0) {
        warnings.push({
          code: 'SUBTITLE_CONTRAST',
          t,
          message: `Subtitle band (${label}) contrast ${ratio.toFixed(2)} < 3.0 against ${capHex} (meanLum=${meanLum.toFixed(3)})`,
          detail: { band: label, meanLum: round4(meanLum), captionColor: capHex, contrast: round4(ratio) },
        });
      }
      return { meanLum, capHex, ratio };
    };

    const bottomRes = evalBand('0.75-1.00', 0.75, 1.0);
    bottomMeanLum = bottomRes.meanLum;
    expectedCaptionColor = bottomRes.capHex;
    subtitleContrast = bottomRes.ratio;

    const safe = tokens?.safe_area;
    if (safe && typeof safe === 'object') {
      const band = safe.subtitle_band_pct ?? safe.subtitle_band ?? safe;
      let topRatio = null;
      let bottomRatio = null;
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
      if (
        Number.isFinite(topRatio) &&
        Number.isFinite(bottomRatio) &&
        bottomRatio > topRatio &&
        topRatio >= 0 &&
        bottomRatio <= 1
      ) {
        const safeRes = evalBand(`safe_area:${topRatio.toFixed(2)}-${bottomRatio.toFixed(2)}`, topRatio, bottomRatio);
        safeBandMeanLum = safeRes.meanLum;
        safeBandContrast = safeRes.ratio;
      }
    }
  }

  let heroCount = 0;
  let propCount = 0;

  if (engine === 'threejs' && cv.THREE && cv.scene && cv.camera) {
    const { THREE, scene, camera } = cv;
    scene.updateMatrixWorld(true);
    camera.updateMatrixWorld(true);
    if (camera.matrixWorldInverse) {
      camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
    }

    const isEffectivelyVisible = (obj) => {
      let cur = obj;
      while (cur) {
        if (cur.visible === false) return false;
        cur = cur.parent;
      }
      return true;
    };

    const hasNonFiniteElements = (mat) => {
      const elems = mat?.elements;
      if (!elems) return false;
      for (let i = 0; i < elems.length; i += 1) {
        if (!Number.isFinite(elems[i])) return true;
      }
      return false;
    };

    if (hasNonFiniteElements(camera.matrixWorld)) {
      errors.push({ code: 'NAN_MATRIX', t, message: 'camera.matrixWorld contains non-finite value' });
    }
    if (hasNonFiniteElements(camera.projectionMatrix)) {
      errors.push({ code: 'NAN_MATRIX', t, message: 'camera.projectionMatrix contains non-finite value' });
    }

    const heroes = [];
    const colliders = [];

    scene.traverse((obj) => {
      if (!isEffectivelyVisible(obj)) return;
      if (obj.isMesh && hasNonFiniteElements(obj.matrixWorld)) {
        errors.push({
          code: 'NAN_MATRIX',
          t,
          message: `Mesh "${obj.name || obj.uuid}" matrixWorld contains non-finite value`,
        });
      }
      const role = obj.userData?.lintRole;
      if (role === 'hero') {
        heroes.push(obj);
        colliders.push(obj);
      } else if (role === 'prop') {
        colliders.push(obj);
      }
    });

    heroCount = heroes.length;
    propCount = colliders.length - heroes.length;

    const worldBoxCache = new Map();
    const getBox = (obj) => {
      if (worldBoxCache.has(obj)) return worldBoxCache.get(obj);
      const box = new THREE.Box3().setFromObject(obj);
      worldBoxCache.set(obj, box);
      return box;
    };

    const corner = new THREE.Vector3();
    const viewCorner = new THREE.Vector3();

    for (const hero of heroes) {
      const label = hero.name || hero.uuid;
      const box = getBox(hero);
      if (
        box.isEmpty() ||
        !Number.isFinite(box.min.x) ||
        !Number.isFinite(box.min.y) ||
        !Number.isFinite(box.min.z) ||
        !Number.isFinite(box.max.x) ||
        !Number.isFinite(box.max.y) ||
        !Number.isFinite(box.max.z)
      ) {
        warnings.push({
          code: 'HERO_FRAMING',
          t,
          message: `Hero "${label}" has empty or non-finite world Box3`,
        });
        continue;
      }

      const xs = [box.min.x, box.max.x];
      const ys = [box.min.y, box.max.y];
      const zs = [box.min.z, box.max.z];

      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      let behindCamera = false;
      let nonFiniteProj = false;

      for (let xi = 0; xi < 2; xi += 1) {
        for (let yi = 0; yi < 2; yi += 1) {
          for (let zi = 0; zi < 2; zi += 1) {
            corner.set(xs[xi], ys[yi], zs[zi]);
            if (camera.isPerspectiveCamera && camera.matrixWorldInverse) {
              viewCorner.copy(corner).applyMatrix4(camera.matrixWorldInverse);
              if (!Number.isFinite(viewCorner.z) || viewCorner.z >= 0) {
                behindCamera = true;
              }
            }
            corner.project(camera);
            if (!Number.isFinite(corner.x) || !Number.isFinite(corner.y) || !Number.isFinite(corner.z)) {
              nonFiniteProj = true;
            }
            if (corner.z > 1) {
              behindCamera = true;
            }
            minX = Math.min(minX, corner.x);
            maxX = Math.max(maxX, corner.x);
            minY = Math.min(minY, corner.y);
            maxY = Math.max(maxY, corner.y);
          }
        }
      }

      const verticalCoverage = (maxY - minY) * 0.5;
      const screenBottom = (1 - minY) * 0.5;
      const outOfBounds = minX < -1.03 || maxX > 1.03 || minY < -1.03 || maxY > 1.03;
      const badCoverage = verticalCoverage < 0.03 || verticalCoverage > 0.96;
      const subtitleOverlap = screenBottom > 0.84 && hero.userData?.allowSubtitleOverlap !== true;

      if (nonFiniteProj || behindCamera || outOfBounds || badCoverage || subtitleOverlap) {
        const reasons = [];
        if (nonFiniteProj) reasons.push('non-finite projection');
        if (behindCamera) reasons.push('behind camera / z > 1');
        if (outOfBounds) reasons.push(`NDC out of [-1.03, 1.03] ([${minX.toFixed(2)},${maxX.toFixed(2)}]x[${minY.toFixed(2)},${maxY.toFixed(2)}])`);
        if (badCoverage) reasons.push(`verticalCoverage=${verticalCoverage.toFixed(3)} outside [0.03, 0.96]`);
        if (subtitleOverlap) reasons.push(`screenBottom=${screenBottom.toFixed(3)} > 0.84`);
        warnings.push({
          code: 'HERO_FRAMING',
          t,
          message: `Hero "${label}" framing failed: ${reasons.join('; ')}`,
          detail: {
            hero: label,
            ndcX: [round4(minX), round4(maxX)],
            ndcY: [round4(minY), round4(maxY)],
            verticalCoverage: round4(verticalCoverage),
            screenBottom: round4(screenBottom),
          },
        });
      }
    }

    const isAncestorOrDescendant = (a, b) => {
      for (let p = a.parent; p; p = p.parent) {
        if (p === b) return true;
      }
      for (let p = b.parent; p; p = p.parent) {
        if (p === a) return true;
      }
      return false;
    };

    const sizeA = new THREE.Vector3();
    const sizeB = new THREE.Vector3();
    const interBox = new THREE.Box3();
    const interSize = new THREE.Vector3();

    for (let i = 0; i < colliders.length; i += 1) {
      const a = colliders[i];
      const boxA = getBox(a);
      if (boxA.isEmpty()) continue;
      boxA.getSize(sizeA);
      const volA = sizeA.x * sizeA.y * sizeA.z;
      if (!Number.isFinite(volA) || volA <= 0) continue;

      for (let j = i + 1; j < colliders.length; j += 1) {
        const b = colliders[j];
        if (isAncestorOrDescendant(a, b)) continue;
        const groupA = a.userData?.lintGroup;
        const groupB = b.userData?.lintGroup;
        if (groupA !== undefined && groupA !== null && groupA !== '' && groupA === groupB) {
          continue;
        }
        const boxB = getBox(b);
        if (boxB.isEmpty()) continue;
        boxB.getSize(sizeB);
        const volB = sizeB.x * sizeB.y * sizeB.z;
        if (!Number.isFinite(volB) || volB <= 0) continue;

        interBox.copy(boxA).intersect(boxB);
        if (interBox.isEmpty()) continue;
        interBox.getSize(interSize);

        const overlapVol = interSize.x * interSize.y * interSize.z;
        const minVol = Math.min(volA, volB);
        if (
          interSize.x > 0.05 &&
          interSize.y > 0.05 &&
          interSize.z > 0.05 &&
          overlapVol > 0.15 * minVol
        ) {
          const nameA = a.name || a.uuid;
          const nameB = b.name || b.uuid;
          warnings.push({
            code: 'COLLISION_OVERLAP',
            t,
            message: `Overlap between "${nameA}" and "${nameB}": size=(${interSize.x.toFixed(3)}, ${interSize.y.toFixed(3)}, ${interSize.z.toFixed(3)}), ratio=${(overlapVol / minVol).toFixed(3)}`,
            detail: {
              a: nameA,
              b: nameB,
              overlapSize: [round4(interSize.x), round4(interSize.y), round4(interSize.z)],
              volumeRatio: round4(overlapVol / minVol),
            },
          });
        }
      }
    }
  }

  return {
    engine,
    shot: renderResult?.shot ?? null,
    rgbStddev: round4(rgbStddev),
    bottomMeanLum: round4(bottomMeanLum),
    safeBandMeanLum: safeBandMeanLum !== null ? round4(safeBandMeanLum) : null,
    expectedCaptionColor,
    subtitleContrast: round4(subtitleContrast),
    safeBandContrast: safeBandContrast !== null ? round4(safeBandContrast) : null,
    heroCount,
    propCount,
    errors,
    warnings,
  };
}

async function main() {
  const startedAt = Date.now();
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(err.message);
    printUsage();
    process.exit(1);
  }

  if (opts.help) {
    printUsage();
    process.exit(0);
  }

  const paths = JSON.parse(await readFile(PATHS_FILE, 'utf8'));
  const playwright = await loadPlaywright(paths.playwright_node_modules);

  let server = null;
  let browser = null;
  let resolvedEngine = opts.engine === 'auto' ? 'unknown' : opts.engine;
  const sampleSummaries = [];
  const errors = [];
  const warnings = [];

  try {
    let targetUrl = opts.url;
    if (opts.entry) {
      const entryPath = resolve(opts.entry);
      if (!(await isFile(entryPath))) {
        throw new Error(`Entry file not found: ${entryPath}`);
      }
      let rootDir = opts.root;
      if (!isInsideDir(rootDir, entryPath)) {
        if (opts.rootExplicit) {
          throw new Error(`Entry file ${entryPath} is outside --root ${rootDir}`);
        }
        rootDir = dirname(entryPath);
      }
      const rel = relative(rootDir, entryPath).split(sep).join('/');
      const started = await startStaticServer(rootDir, paths.playwright_node_modules);
      server = started.server;
      targetUrl = `${started.baseUrl}/${rel}`;
    }

    const launchArgs = opts.cpu
      ? [
          '--use-gl=angle',
          '--use-angle=swiftshader',
          '--enable-webgl',
          '--ignore-gpu-blocklist',
          '--enable-unsafe-swiftshader',
          '--mute-audio',
          '--disable-background-timer-throttling',
        ]
      : [
          '--use-gl=angle',
          '--use-angle=d3d11',
          '--enable-webgl',
          '--enable-gpu-rasterization',
          '--ignore-gpu-blocklist',
          '--mute-audio',
          '--disable-background-timer-throttling',
        ];

    browser = await playwright.chromium.launch({
      executablePath: paths.edge,
      headless: true,
      args: launchArgs,
    });

    const page = await browser.newPage({
      viewport: { width: 1080, height: 1920 },
      deviceScaleFactor: 1,
    });

    const pendingRuntimeErrors = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        pendingRuntimeErrors.push(`console.error: ${msg.text()}`);
      }
    });
    page.on('pageerror', (err) => {
      pendingRuntimeErrors.push(`pageerror: ${err?.message ?? String(err)}`);
    });

    await page.goto(targetUrl, { waitUntil: 'load', timeout: 30000 });
    await page.waitForFunction(() => typeof window.__renderAt === 'function', null, {
      timeout: 18000,
    });

    if (pendingRuntimeErrors.length > 0) {
      for (const msg of pendingRuntimeErrors.splice(0)) {
        errors.push({ code: 'RUNTIME_ERROR', t: null, message: msg });
      }
    }

    const sampleTimes = await page.evaluate(computeSampleTimesInPage, {
      customTimes: opts.times,
      samples: opts.samples,
    });

    let totalHeroesSeen = 0;

    for (let idx = 0; idx < sampleTimes.length; idx += 1) {
      const t = sampleTimes[idx];
      const res = await page.evaluate(evaluateSampleInPage, {
        t,
        enginePreference: opts.engine,
      });

      resolvedEngine = res.engine;
      totalHeroesSeen += res.heroCount;

      if (idx === 0 && opts.screenshot) {
        await mkdir(dirname(opts.screenshot), { recursive: true });
        const canvasHandle = await page.evaluateHandle(
          () => window.__codeVideo?.canvas ?? document.querySelector('#frame') ?? document.querySelector('canvas')
        );
        try {
          const elem = canvasHandle.asElement();
          const box = elem ? await elem.boundingBox() : null;
          if (elem && box && box.width > 0 && box.height > 0) {
            await elem.screenshot({ path: opts.screenshot });
          } else {
            await page.screenshot({ path: opts.screenshot });
          }
        } finally {
          await canvasHandle.dispose();
        }
      }

      const sampleErrors = [...res.errors];
      if (pendingRuntimeErrors.length > 0) {
        for (const msg of pendingRuntimeErrors.splice(0)) {
          sampleErrors.push({ code: 'RUNTIME_ERROR', t, message: msg });
        }
      }

      errors.push(...sampleErrors);
      warnings.push(...res.warnings);

      sampleSummaries.push({
        t: Math.round(t * 10000) / 10000,
        shot: res.shot,
        rgbStddev: res.rgbStddev,
        bottomMeanLum: res.bottomMeanLum,
        ...(res.safeBandMeanLum !== null ? { safeBandMeanLum: res.safeBandMeanLum } : {}),
        expectedCaptionColor: res.expectedCaptionColor,
        subtitleContrast: res.subtitleContrast,
        ...(res.safeBandContrast !== null ? { safeBandContrast: res.safeBandContrast } : {}),
        heroCount: res.heroCount,
        propCount: res.propCount,
        status: sampleErrors.length === 0 ? 'PASS' : 'FAIL',
      });
    }

    if (resolvedEngine === 'threejs' && sampleTimes.length > 0 && totalHeroesSeen === 0) {
      warnings.push({
        code: 'NO_HERO_TAGGED',
        t: null,
        message: 'Three.js scene has no visible object with userData.lintRole === "hero"; HERO_FRAMING skipped',
      });
    }
  } catch (err) {
    errors.push({
      code: 'RUNTIME_ERROR',
      t: null,
      message: err?.message ?? String(err),
    });
  } finally {
    await browser?.close().catch(() => {});
    if (server) {
      server.closeAllConnections?.();
      server.close();
    }
  }

  const report = {
    status: errors.length === 0 ? 'PASS' : 'FAIL',
    engine: resolvedEngine,
    durationMs: Date.now() - startedAt,
    samples: sampleSummaries,
    errors,
    warnings,
  };

  if (opts.out) {
    await mkdir(dirname(opts.out), { recursive: true });
    await writeFile(opts.out, JSON.stringify(report, null, 2) + '\n', 'utf8');
  }

  console.log(JSON.stringify(report));
  process.exit(report.status === 'PASS' ? 0 : 1);
}

main();
