#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { basename, dirname, extname, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { normalizeEpisodeTimeline } from '../adapters/threejs/timeline-normalize.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const WORKSPACE_ROOT = resolve(__dirname, '..');
const PATHS_FILE = resolve(__dirname, 'paths.json');
const LINTER_SCRIPT = resolve(__dirname, 'spatial-linter.mjs');
const MEDIA_PREVIEW_SCRIPT = resolve(__dirname, 'media_preview.py');
const VOICE_TO_SRT_SCRIPT = resolve(__dirname, 'voice_to_srt.py');
const SFX_LIBRARY_DIR = resolve(WORKSPACE_ROOT, 'sfx-library');
const SFX_INDEX_FILE = resolve(SFX_LIBRARY_DIR, 'index.json');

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
      'Usage: node tools/build-episode.mjs --episode <episode.json|projectDir> [options]',
      '',
      'Options:',
      '  --episode <path>       Path to episode.json or project directory (required)',
      '  --out <mp4Path>        Output MP4 path (default: <projectDir>/delivery/<id>.mp4)',
      '  --in-video <mp4Path>   Source MP4 for --stage audio (default: --out path)',
      '  --audio <wavPath>      Optional audio file to mux',
      '  --source-text <path>   Optional source text for voice_to_srt.py (requires --audio)',
      '  --lang <zh|en>         Language code for voice_to_srt.py (default: zh)',
      '  --fps <n>              Override FPS (default: episode.fps || 30)',
      '  --width <n>            Override width, forced even (default: episode.width || 1080)',
      '  --mode <mode>          film | walkthrough (default: film)',
      '  --stage <stage>        all | frames | encode | audio (default: all)',
      '  --frames-dir <dir>     Temp JPEG frames dir for frames/encode stages',
      '  --keep-frames          Keep frames-dir after encode completes',
      '  --cache                Enable shot-level incremental video cache',
      '  --no-cache             Disable shot-level incremental cache (default)',
      '  --cache-dir <dir>      Shot cache dir (default: <projectDir>/.cache/shots)',
      '  --skip-lint            Skip spatial-linter.mjs gate',
      '  --draft                Fast draft preset (540w @ 15fps unless overridden)',
      '  --shots <id1,id2>      Render only selected shot IDs slice',
      '  --board                Also generate 3x3 media_preview.py board (off by default)',
      '  --no-board             Disable 3x3 board (default; kept for compatibility)',
      '  --cpu                  Use SwiftShader CPU fallback instead of D3D11 GPU',
      '  --workers <n>          Total parallel tabs for --stage frames (default: 4 GPU / 1 CPU, range 1..8)',
      '  --browsers <n>         Independent Edge processes for --stage frames (default: 2 GPU / 1 CPU, range 1..4)',
      '  -h, --help             Show help',
    ].join('\n')
  );
}

function parseArgs(argv) {
  const opts = {
    episode: null,
    out: null,
    inVideo: null,
    audio: null,
    sourceText: null,
    lang: 'zh',
    fps: null,
    width: null,
    mode: 'film',
    stage: 'all',
    framesDir: null,
    keepFrames: false,
    cache: false,
    cacheDir: null,
    skipLint: false,
    draft: false,
    shots: null,
    board: false,
    cpu: process.env.CODEVIDEO_CPU === '1',
    workers: null,
    browsers: null,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
      return opts;
    }
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${arg}`);
      i += 1;
      return argv[i];
    };
    switch (arg) {
      case '--episode':
        opts.episode = resolve(next());
        break;
      case '--out':
        opts.out = resolve(next());
        break;
      case '--in-video':
        opts.inVideo = resolve(next());
        break;
      case '--audio':
        opts.audio = resolve(next());
        break;
      case '--source-text':
        opts.sourceText = resolve(next());
        break;
      case '--lang':
        opts.lang = String(next()).trim();
        break;
      case '--fps':
        opts.fps = Number(next());
        break;
      case '--width':
        opts.width = Number(next());
        break;
      case '--mode':
        opts.mode = String(next()).toLowerCase();
        if (!['film', 'walkthrough'].includes(opts.mode)) {
          throw new Error(`Invalid --mode "${opts.mode}". Expected film|walkthrough`);
        }
        break;
      case '--stage':
        opts.stage = String(next()).toLowerCase();
        if (!['all', 'frames', 'encode', 'audio'].includes(opts.stage)) {
          throw new Error(`Invalid --stage "${opts.stage}". Expected all|frames|encode|audio`);
        }
        break;
      case '--frames-dir':
        opts.framesDir = resolve(next());
        break;
      case '--keep-frames':
        opts.keepFrames = true;
        break;
      case '--cache':
        opts.cache = true;
        break;
      case '--no-cache':
        opts.cache = false;
        break;
      case '--cache-dir':
        opts.cacheDir = resolve(next());
        break;
      case '--skip-lint':
        opts.skipLint = true;
        break;
      case '--draft':
        opts.draft = true;
        break;
      case '--shots':
        opts.shots = String(next())
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        break;
      case '--board':
        opts.board = true;
        break;
      case '--no-board':
        opts.board = false;
        break;
      case '--cpu':
        opts.cpu = true;
        break;
      case '--workers': {
        const w = Number(next());
        if (!Number.isFinite(w) || w < 1) {
          throw new Error(`Invalid --workers "${w}". Expected positive integer 1..8`);
        }
        opts.workers = Math.max(1, Math.min(8, Math.round(w)));
        break;
      }
      case '--browsers': {
        const b = Number(next());
        if (!Number.isFinite(b) || b < 1) {
          throw new Error(`Invalid --browsers "${b}". Expected positive integer 1..4`);
        }
        opts.browsers = Math.max(1, Math.min(4, Math.round(b)));
        break;
      }
      default:
        throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (!opts.episode) throw new Error('--episode is required');
  return opts;
}

function makeEven(n, fallback = 2) {
  const val = Math.max(2, Math.round(Number(n) || fallback));
  return val % 2 === 0 ? val : val + 1;
}

async function isFile(filePath) {
  return stat(filePath).then((s) => s.isFile()).catch(() => false);
}

async function isDir(dirPath) {
  return stat(dirPath).then((s) => s.isDirectory()).catch(() => false);
}

function isInsideDir(baseDir, candidatePath) {
  const normBase = resolve(baseDir);
  const normCand = resolve(candidatePath);
  return normCand === normBase || normCand.startsWith(normBase + sep);
}

function sanitizeKey(raw, fallback = 'shot') {
  const clean = String(raw ?? fallback).replace(/[^a-zA-Z0-9_-]/g, '_');
  return clean || fallback;
}

function canonicalize(val) {
  if (val === null || val === undefined) return val;
  if (Array.isArray(val)) return val.map(canonicalize);
  if (typeof val === 'object') {
    const out = {};
    for (const k of Object.keys(val).sort()) {
      const v = val[k];
      if (v !== undefined) out[k] = canonicalize(v);
    }
    return out;
  }
  return val;
}

function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex');
}

async function hashFileIfExists(filePath) {
  if (!filePath || !(await isFile(filePath))) return null;
  const buf = await readFile(filePath);
  return sha256Hex(buf);
}

async function loadPlaywright(playwrightNodeModules) {
  const nmRoot = resolve(playwrightNodeModules);
  const req = createRequire(resolve(nmRoot, 'package.json'));
  for (const pkg of ['playwright', 'playwright-core']) {
    try {
      return req(pkg);
    } catch {
      // Try next
    }
  }
  for (const relEntry of ['playwright/index.mjs', 'playwright-core/index.mjs']) {
    const candidate = resolve(nmRoot, relEntry);
    if (await isFile(candidate)) {
      return import(pathToFileURL(candidate).href);
    }
  }
  throw new Error(`Unable to load playwright from ${nmRoot}`);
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
        if ((pathname.startsWith('/_ext_three/') || pathname.startsWith('/three/')) && threeRoot) {
          const prefix = pathname.startsWith('/_ext_three/') ? '/_ext_three/' : '/three/';
          const candidate = resolve(threeRoot, pathname.slice(prefix.length));
          if (isInsideDir(threeRoot, candidate) && (await isFile(candidate))) {
            filePath = candidate;
          } else {
            res.writeHead(404).end();
            return;
          }
        } else if (pathname.startsWith('/node_modules/') && nmRoot) {
          const candidate = resolve(nmRoot, pathname.slice('/node_modules/'.length));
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
  const { port } = server.address();
  return { server, baseUrl: `http://127.0.0.1:${port}` };
}

function runCommandCapture(cmd, args, cwd = WORKSPACE_ROOT) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(cmd, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', reject);
    child.on('close', (code) => {
      resolvePromise({ code: code ?? 1, stdout, stderr });
    });
  });
}

async function writeChunkWithBackpressure(stream, buffer) {
  if (!stream.write(buffer)) {
    await once(stream, 'drain');
  }
}

function buildFfmpegArgs({ pipeMode, fps, framesPattern, audio, audioOffset = 0, audioDuration = null, outMp4 }) {
  const inputArgs = pipeMode
    ? ['-f', 'image2pipe', '-vcodec', 'mjpeg', '-framerate', String(fps), '-i', 'pipe:0']
    : ['-framerate', String(fps), '-i', framesPattern];
  const audioArgs = [];
  if (audio) {
    if (audioOffset > 0) audioArgs.push('-ss', audioOffset.toFixed(3));
    if (audioOffset > 0 && audioDuration) audioArgs.push('-t', audioDuration.toFixed(3));
    audioArgs.push('-i', audio);
  }
  const audioCodecArgs = audio ? ['-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-shortest'] : [];
  return [
    '-y',
    ...inputArgs,
    ...audioArgs,
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-crf',
    '18',
    '-movflags',
    '+faststart',
    ...audioCodecArgs,
    outMp4,
  ];
}

function buildShotCacheFfmpegArgs({ pipeMode, fps, framesPattern, outMp4 }) {
  const inputArgs = pipeMode
    ? ['-f', 'image2pipe', '-vcodec', 'mjpeg', '-framerate', String(fps), '-i', 'pipe:0']
    : ['-framerate', String(fps), '-i', framesPattern];
  return [
    '-y',
    ...inputArgs,
    '-an',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-crf',
    '18',
    '-g',
    String(fps),
    '-keyint_min',
    String(fps),
    '-sc_threshold',
    '0',
    '-bf',
    '0',
    '-video_track_timescale',
    '90000',
    '-movflags',
    '+faststart',
    outMp4,
  ];
}

async function probeMediaDuration(paths, mediaPath, fallbackDuration) {
  const ffprobePath = paths.ffprobe
    ? paths.ffprobe
    : paths.ffmpeg
      ? resolve(dirname(paths.ffmpeg), extname(paths.ffmpeg) === '.exe' ? 'ffprobe.exe' : 'ffprobe')
      : null;
  if (!ffprobePath || !(await isFile(ffprobePath))) return fallbackDuration;
  try {
    const res = await runCommandCapture(ffprobePath, [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'default=noprint_wrappers=1:nokey=1',
      mediaPath,
    ]);
    if (res.code === 0) {
      const parsed = Number(res.stdout.trim());
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  } catch {
    // Fall back to episode duration
  }
  return fallbackDuration;
}

async function resolveSfxCuePath(clip, projectDir, sfxIndex) {
  const key = String(clip ?? '').trim();
  if (!key) throw new Error('SFX cue is missing "clip"');
  if (sfxIndex[key]?.file) {
    return resolve(SFX_LIBRARY_DIR, sfxIndex[key].file);
  }
  const libCandidate = resolve(SFX_LIBRARY_DIR, key.endsWith('.wav') ? key : `${key}.wav`);
  if (await isFile(libCandidate)) return libCandidate;
  const projCandidate = resolve(projectDir, key);
  if (await isFile(projCandidate)) return projCandidate;
  throw new Error(`SFX clip not found in sfx-library or projectDir: "${key}"`);
}

async function mixEpisodeAudio({ ffmpegPath, episode, episodeId, projectDir, rangeStart = 0, duration, narrationAudio, outDir }) {
  const rawCues = Array.isArray(episode.sfx) ? episode.sfx : [];
  if (rawCues.length === 0) return { mixedWav: null };

  const cues = rawCues.filter((c) => {
    const at = Number(c?.at ?? 0) || 0;
    const span = c?.loop ? Math.max(0.1, Number(c?.duration ?? duration)) : Math.max(5.0, Number(c?.duration ?? 5.0));
    return at + span >= rangeStart && at <= rangeStart + duration;
  });
  if (cues.length === 0) return { mixedWav: null };

  const sfxIndex = (await isFile(SFX_INDEX_FILE))
    ? JSON.parse(await readFile(SFX_INDEX_FILE, 'utf8'))
    : {};

  await mkdir(outDir, { recursive: true });
  const mixedWav = resolve(outDir, `_tmp_${episodeId}_mix.wav`);
  const inputArgs = [];
  const filterChains = [];
  const mixLabels = ['[a0]'];

  if (narrationAudio) {
    inputArgs.push('-i', narrationAudio);
    const trimExpr = rangeStart > 0
      ? `atrim=start=${rangeStart.toFixed(3)}:duration=${duration.toFixed(3)},asetpts=PTS-STARTPTS,`
      : '';
    filterChains.push(
      `[0:a]aresample=48000,aformat=channel_layouts=mono,${trimExpr}apad=whole_dur=${duration.toFixed(3)},atrim=0:${duration.toFixed(3)},volume=1.0[a0]`
    );
  } else {
    inputArgs.push('-f', 'lavfi', '-t', duration.toFixed(3), '-i', 'anullsrc=channel_layout=mono:sample_rate=48000');
    filterChains.push('[0:a]anull[a0]');
  }

  for (let i = 0; i < cues.length; i += 1) {
    const cue = cues[i];
    const wavPath = await resolveSfxCuePath(cue.clip, projectDir, sfxIndex);
    const defaultGain = sfxIndex[cue.clip]?.defaultGain ?? 0.6;
    const gain = Number.isFinite(Number(cue.gain)) ? Number(cue.gain) : defaultGain;
    const relAt = (Number(cue.at ?? 0) || 0) - rangeStart;
    const inputIdx = i + 1;

    if (cue.loop) {
      const loopDur = Math.max(0.1, Number(cue.duration ?? Math.max(0.1, duration - Math.max(0, relAt))));
      inputArgs.push('-stream_loop', '-1', '-t', loopDur.toFixed(3), '-i', wavPath);
    } else {
      inputArgs.push('-i', wavPath);
    }

    const ops = ['aresample=48000', 'aformat=channel_layouts=mono'];
    if (relAt < 0) {
      const trimStart = -relAt;
      if (cue.duration !== undefined && Number(cue.duration) > trimStart && !cue.loop) {
        ops.push(`atrim=start=${trimStart.toFixed(3)}:end=${Number(cue.duration).toFixed(3)}`, 'asetpts=PTS-STARTPTS');
      } else {
        ops.push(`atrim=start=${trimStart.toFixed(3)}`, 'asetpts=PTS-STARTPTS');
      }
    } else if (cue.duration !== undefined && Number(cue.duration) > 0 && !cue.loop) {
      ops.push(`atrim=0:${Number(cue.duration).toFixed(3)}`, 'asetpts=PTS-STARTPTS');
    }
    ops.push(`volume=${gain}`);
    const delayMs = Math.round(Math.max(0, relAt) * 1000);
    if (delayMs > 0) {
      ops.push(`adelay=${delayMs}|${delayMs}`);
    }
    const label = `[s${i}]`;
    filterChains.push(`[${inputIdx}:a]${ops.join(',')}${label}`);
    mixLabels.push(label);
  }

  filterChains.push(
    `${mixLabels.join('')}amix=inputs=${mixLabels.length}:duration=first:normalize=0,loudnorm=I=-15:TP=-1.5:LRA=9,atrim=0:${duration.toFixed(3)}[out]`
  );

  const mixArgs = [
    '-y',
    ...inputArgs,
    '-filter_complex',
    filterChains.join(';'),
    '-map',
    '[out]',
    '-ar',
    '48000',
    '-ac',
    '1',
    '-c:a',
    'pcm_s16le',
    mixedWav,
  ];
  const res = await runCommandCapture(ffmpegPath, mixArgs);
  if (res.code !== 0) {
    await rm(mixedWav, { force: true }).catch(() => {});
    throw new Error(`SFX mix failed (ffmpeg exited ${res.code}): ${res.stderr.slice(-1200)}`);
  }
  return { mixedWav };
}

async function resolveAssetDiskPath(ref, kind, projectDir, assetsIndex) {
  if (!ref || typeof ref !== 'string') return null;
  const trimmed = ref.trim();
  if (!trimmed || trimmed.startsWith('http://') || trimmed.startsWith('https://')) return null;
  if (trimmed.startsWith('/')) return resolve(WORKSPACE_ROOT, trimmed.slice(1));
  if (trimmed.startsWith('assets-library/')) return resolve(WORKSPACE_ROOT, trimmed);
  if (trimmed.startsWith('./') || trimmed.startsWith('../') || trimmed.includes('/') || /\.(hdr|exr|glb|gltf)$/i.test(trimmed)) {
    return resolve(projectDir, trimmed);
  }
  const entry = assetsIndex?.[kind]?.[trimmed];
  if (entry?.file) return resolve(WORKSPACE_ROOT, 'assets-library', entry.file);
  return null;
}

async function computeShotCachePlan({ episode, projectDir, width, height, fps, mode, duration, cacheDir, framesDir }) {
  const shots = Array.isArray(episode.shots) ? episode.shots : [];
  let styleFileHash = null;
  if (typeof episode.style === 'string' && episode.style.trim()) {
    const rawStyle = episode.style.trim();
    const stylePath = rawStyle.includes('/') || rawStyle.endsWith('.json')
      ? resolve(projectDir, rawStyle)
      : resolve(WORKSPACE_ROOT, 'style-library', `${rawStyle}.json`);
    styleFileHash = await hashFileIfExists(stylePath);
  }

  let tokensFileHash = null;
  if (typeof episode.tokens === 'string' && episode.tokens.trim()) {
    tokensFileHash = await hashFileIfExists(resolve(projectDir, episode.tokens));
  }

  const customJsHash = typeof episode.custom === 'string' && episode.custom.trim()
    ? await hashFileIfExists(resolve(projectDir, episode.custom))
    : null;

  const assetsIndexFile = resolve(WORKSPACE_ROOT, 'assets-library', 'index.json');
  const assetsIndex = (await isFile(assetsIndexFile))
    ? JSON.parse(await readFile(assetsIndexFile, 'utf8'))
    : {};
  const hdriPath = await resolveAssetDiskPath(episode.environment?.hdri, 'hdri', projectDir, assetsIndex);
  const hdriFileHash = hdriPath ? await hashFileIfExists(hdriPath) : null;

  const modelSpecs = Array.isArray(episode.models) ? episode.models : [];
  const modelFileHashes = [];
  for (const m of modelSpecs) {
    if (!m?.src) continue;
    const mPath = await resolveAssetDiskPath(m.src, 'models', projectDir, assetsIndex);
    modelFileHashes.push({ id: m.id ?? null, hash: mPath ? await hashFileIfExists(mPath) : null });
  }

  const globalVisualConfig = {
    cacheVersion: 2,
    width,
    height,
    fps,
    mode,
    style: episode.style ?? null,
    styleFileHash,
    tokens: episode.tokens ?? null,
    tokensFileHash,
    tokensOverride: episode.tokensOverride ?? null,
    background: episode.background ?? null,
    environment: episode.environment ?? null,
    hdriFileHash,
    lighting: episode.lighting ?? null,
    worldMaterials: episode.worldMaterials ?? null,
    actors: episode.actors ?? [],
    models: modelSpecs,
    modelFileHashes,
    customJsHash,
  };

  const allCallouts = Array.isArray(episode.callouts) ? episode.callouts : [];
  const worldsMap = episode.worlds && typeof episode.worlds === 'object' && !Array.isArray(episode.worlds)
    ? episode.worlds
    : null;
  const firstWorldName = worldsMap ? Object.keys(worldsMap)[0] : null;
  const totalEndFrame = Math.max(shots.length, Math.round(duration * fps));

  const planShots = [];
  for (let i = 0; i < shots.length; i += 1) {
    const shot = shots[i];
    const shotId = String(shot?.id ?? `shot_${String(i + 1).padStart(2, '0')}`);
    const safeShotId = sanitizeKey(shotId, `s${i + 1}`);
    const startFrame = Math.round((Number(shot.start) || 0) * fps);
    const nextStartFrame = i === shots.length - 1
      ? totalEndFrame
      : Math.round((Number(shots[i + 1]?.start) || Number(shot.end) || 0) * fps);
    const endFrame = Math.max(startFrame + 1, nextStartFrame);
    const frameCount = endFrame - startFrame;

    const worldKey = shot.world && worldsMap?.[shot.world]
      ? shot.world
      : firstWorldName;
    const activeWorldDef = worldsMap
      ? (worldKey ? { name: worldKey, def: worldsMap[worldKey] } : null)
      : (episode.world ?? null);

    const { start: _omitStart, end: _omitEnd, ...shotNoBounds } = shot;
    const usesGlobalActorTime = Object.values(shot.actorPoses ?? {}).some(
      (p) => p && typeof p === 'object' && p.globalTime === true
    );
    const shotHashPayload = {
      ...shotNoBounds,
      duration: Number(shot.duration ?? (shot.end - shot.start)),
      frameCount,
      ...(customJsHash || usesGlobalActorTime ? { shotStart: Number(shot.start) || 0 } : {}),
    };

    const relevantCallouts = allCallouts
      .filter((c) => {
        if (!c) return false;
        const sMatch = (!c.shot || c.shot === shot.id)
          && (!Array.isArray(c.shots) || c.shots.includes(shot.id));
        if (!sMatch) return false;
        const cStart = Number(c.start ?? 0);
        const cEnd = c.end === undefined ? Infinity : Number(c.end);
        return cEnd >= Number(shot.start) && cStart <= Number(shot.end);
      })
      .map((c) => {
        const { start: rawCStart, end: rawCEnd, ...restC } = c;
        const cStart = Number(rawCStart ?? 0);
        const cEnd = rawCEnd === undefined ? null : Number(rawCEnd);
        return {
          ...restC,
          relStart: Number((cStart - Number(shot.start)).toFixed(6)),
          relEnd: cEnd === null ? null : Number((cEnd - Number(shot.start)).toFixed(6)),
        };
      });

    const fullPayload = canonicalize({
      global: globalVisualConfig,
      world: activeWorldDef,
      shot: shotHashPayload,
      callouts: relevantCallouts,
    });
    const hash = sha256Hex(JSON.stringify(fullPayload)).slice(0, 12);
    const cacheMp4 = resolve(cacheDir, `${safeShotId}_${hash}.mp4`);
    const hit = await isFile(cacheMp4);
    const shotFramesDir = resolve(framesDir, 'shots', `${safeShotId}_${hash}`);

    planShots.push({
      index: i,
      id: shotId,
      safeId: safeShotId,
      hash,
      start: Number(shot.start),
      end: Number(shot.end),
      duration: Number(shot.duration),
      startFrame,
      endFrame,
      frameCount,
      cacheMp4,
      framesDir: shotFramesDir,
      hit,
    });
  }

  const hits = planShots.filter((s) => s.hit).length;
  return {
    cacheDir,
    shots: planShots,
    hits,
    misses: planShots.length - hits,
    total: planShots.length,
  };
}

async function runPostMuxSteps({ opts, outMp4, boardPathOut }) {
  let srtPath = null;
  if (opts.audio && opts.sourceText) {
    const outSrt = outMp4.replace(/\.mp4$/i, '.srt');
    const outReport = resolve(dirname(outMp4), `${basename(outMp4, extname(outMp4))}_srt_report.json`);
    const srtRes = await runCommandCapture('python', [
      VOICE_TO_SRT_SCRIPT,
      '--audio',
      opts.audio,
      '--source-text-file',
      opts.sourceText,
      '--language',
      opts.lang || 'zh',
      '--output-srt',
      outSrt,
      '--report-json',
      outReport,
      '--overwrite',
    ]);
    if (srtRes.code !== 0) {
      throw new Error(`voice_to_srt.py failed: ${srtRes.stderr || srtRes.stdout}`);
    }
    srtPath = outSrt;
  }

  let boardPath = boardPathOut ?? null;
  if (opts.board && !boardPath) {
    const prevRes = await runCommandCapture('python', [
      MEDIA_PREVIEW_SCRIPT,
      '--out-dir',
      dirname(outMp4),
      'video',
      outMp4,
      '--frames',
      '9',
      '--cols',
      '3',
    ]);
    if (prevRes.code !== 0) {
      throw new Error(`media_preview.py failed: ${prevRes.stderr || prevRes.stdout}`);
    }
    const match = prevRes.stdout.match(/preview=([^\s]+)/);
    boardPath = match ? resolve(match[1]) : null;
  }

  return { srtPath, boardPath };
}

async function concatCachedShotsAndMux({ paths, episode, episodeId, projectDir, opts, duration, planShots, framesDir, outMp4 }) {
  await mkdir(dirname(outMp4), { recursive: true });
  await mkdir(framesDir, { recursive: true });
  const concatFile = resolve(framesDir, 'concat.txt');
  const concatBody = planShots
    .map((s) => `file '${s.cacheMp4.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`)
    .join('\n') + '\n';
  await writeFile(concatFile, concatBody, 'utf8');

  let tempMixedWav = null;
  try {
    const mixRes = await mixEpisodeAudio({
      ffmpegPath: paths.ffmpeg,
      episode,
      episodeId,
      projectDir,
      rangeStart: 0,
      duration,
      narrationAudio: opts.audio,
      outDir: dirname(outMp4),
    });
    tempMixedWav = mixRes.mixedWav;
    const effectiveAudio = tempMixedWav || opts.audio;

    const concatArgs = [
      '-y',
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      concatFile,
    ];
    if (effectiveAudio) {
      concatArgs.push(
        '-i',
        effectiveAudio,
        '-map',
        '0:v:0',
        '-map',
        '1:a:0',
        '-c:v',
        'copy',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-ar',
        '48000',
        '-shortest'
      );
    } else {
      concatArgs.push('-c:v', 'copy');
    }
    concatArgs.push('-movflags', '+faststart', outMp4);

    const ffRes = await runCommandCapture(paths.ffmpeg, concatArgs);
    if (ffRes.code !== 0) {
      throw new Error(`ffmpeg concat failed (${ffRes.code}): ${ffRes.stderr.slice(-1200)}`);
    }
  } finally {
    if (tempMixedWav) await rm(tempMixedWav, { force: true }).catch(() => {});
    await rm(concatFile, { force: true }).catch(() => {});
  }
}

async function main() {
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

  let episodeFile = opts.episode;
  if (await isDir(episodeFile)) {
    episodeFile = resolve(episodeFile, 'episode.json');
  }
  if (!(await isFile(episodeFile))) {
    console.error(`Episode file not found: ${episodeFile}`);
    process.exit(1);
  }
  if (!isInsideDir(WORKSPACE_ROOT, episodeFile)) {
    console.error(`Episode file must be inside workspace (${WORKSPACE_ROOT}): ${episodeFile}`);
    process.exit(1);
  }

  const paths = JSON.parse(await readFile(PATHS_FILE, 'utf8'));
  const rawEpisode = JSON.parse(await readFile(episodeFile, 'utf8'));
  const episode = normalizeEpisodeTimeline(rawEpisode);
  const projectDir = dirname(episodeFile);
  const episodeId = String(episode.id || basename(projectDir) || 'episode');

  const baseW = Number(episode.width) || 1080;
  const baseH = Number(episode.height) || 1920;
  const defaultDraftW = opts.draft ? Math.min(540, baseW) : baseW;
  const defaultDraftFps = opts.draft ? 15 : Number(episode.fps ?? 30);
  let width = makeEven(opts.width ?? defaultDraftW, 1080);
  let height = makeEven((width * baseH) / baseW, 1920);
  let fps = Math.max(1, Math.round(Number(opts.fps ?? defaultDraftFps)));

  const shots = Array.isArray(episode.shots) ? episode.shots : [];
  const lastShotEnd = shots.reduce((mx, s) => Math.max(mx, Number(s?.end ?? 0)), 0);
  let rangeStart = 0;
  let duration = Math.max(0.5, Number(episode.duration ?? (lastShotEnd > 0 ? lastShotEnd : 4)));

  if (opts.shots && opts.shots.length > 0 && opts.mode !== 'walkthrough') {
    const matched = shots.filter((s) => opts.shots.includes(String(s?.id)));
    if (matched.length === 0) {
      const avail = shots.map((s) => s?.id).filter(Boolean).join(', ');
      throw new Error(`No shots matched --shots "${opts.shots.join(',')}". Available: [${avail}]`);
    }
    rangeStart = Math.min(...matched.map((s) => Number(s?.start) || 0));
    const rangeEnd = Math.max(...matched.map((s) => Number(s?.end) || 0));
    duration = Math.max(0.1, rangeEnd - rangeStart);
  }
  let totalFrames = Math.max(1, Math.round(duration * fps));

  const outMp4 = opts.out ?? resolve(projectDir, 'delivery', `${episodeId}.mp4`);
  const framesDir = opts.framesDir ?? resolve(WORKSPACE_ROOT, '.codex_work', `build_${episodeId}_frames`);
  const cacheDir = opts.cacheDir ?? resolve(projectDir, '.cache', 'shots');
  let lintStatus = 'SKIPPED';

  if (opts.stage === 'audio') {
    const inVideo = opts.inVideo ?? outMp4;
    if (!(await isFile(inVideo))) {
      throw new Error(`--stage audio source video not found: ${inVideo}`);
    }
    const probedDuration = await probeMediaDuration(paths, inVideo, duration);
    await mkdir(dirname(outMp4), { recursive: true });
    const tmpMp4 = resolve(dirname(outMp4), `${basename(outMp4, extname(outMp4))}.remux_tmp.mp4`);
    let tempMixedWav = null;
    try {
      const mixRes = await mixEpisodeAudio({
        ffmpegPath: paths.ffmpeg,
        episode,
        episodeId,
        projectDir,
        rangeStart: 0,
        duration: probedDuration,
        narrationAudio: opts.audio,
        outDir: dirname(outMp4),
      });
      tempMixedWav = mixRes.mixedWav;
      const effectiveAudio = tempMixedWav || opts.audio;
      if (!effectiveAudio) {
        throw new Error('--stage audio requires episode.sfx[] cues or --audio <wavPath>');
      }
      const remuxArgs = [
        '-y',
        '-i',
        inVideo,
        '-i',
        effectiveAudio,
        '-map',
        '0:v:0',
        '-map',
        '1:a:0',
        '-c:v',
        'copy',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-ar',
        '48000',
        '-shortest',
        '-movflags',
        '+faststart',
        tmpMp4,
      ];
      const remuxRes = await runCommandCapture(paths.ffmpeg, remuxArgs);
      if (remuxRes.code !== 0) {
        throw new Error(`ffmpeg audio remux failed (${remuxRes.code}): ${remuxRes.stderr.slice(-1200)}`);
      }
      if (await isFile(outMp4)) {
        await rm(outMp4, { force: true });
      }
      await rename(tmpMp4, outMp4);
    } finally {
      if (tempMixedWav) await rm(tempMixedWav, { force: true }).catch(() => {});
      await rm(tmpMp4, { force: true }).catch(() => {});
    }

    const { srtPath, boardPath } = await runPostMuxSteps({ opts, outMp4 });
    console.log(
      JSON.stringify({
        status: 'OK',
        stage: 'audio',
        mp4: outMp4,
        board: boardPath,
        srt: srtPath,
        duration: probedDuration,
        videoCopied: true,
      })
    );
    return;
  }

  const useShotCache = Boolean(opts.cache && opts.mode === 'film' && !opts.shots && shots.length > 0);
  let cacheSummary = null;

  if (opts.stage === 'all' || opts.stage === 'frames') {
    const cachePlan = useShotCache
      ? await computeShotCachePlan({ episode, projectDir, width, height, fps, mode: opts.mode, duration, cacheDir, framesDir })
      : null;

    if (opts.stage === 'frames' && cachePlan && cachePlan.misses === 0 && opts.skipLint) {
      await mkdir(framesDir, { recursive: true });
      await writeFile(
        resolve(framesDir, 'cache_plan.json'),
        JSON.stringify(
          {
            episodeId,
            duration,
            fps,
            width,
            height,
            totalFrames,
            lintStatus,
            cacheDir: cachePlan.cacheDir,
            shots: cachePlan.shots,
          },
          null,
          2
        ) + '\n',
        'utf8'
      );
      console.log(
        JSON.stringify({
          status: 'FRAMES_OK',
          framesDir,
          frames: totalFrames,
          fps,
          width,
          height,
          duration,
          ...(opts.draft ? { draft: true } : {}),
          lintStatus,
          cache: {
            hits: cachePlan.hits,
            misses: cachePlan.misses,
            total: cachePlan.total,
            shots: cachePlan.shots.map((s) => ({ id: s.id, hash: s.hash, hit: s.hit })),
          },
        })
      );
      return;
    }

    const relEpisodeUrl = relative(WORKSPACE_ROOT, episodeFile).split(sep).join('/');
    let server = null;
    let browser = null;
    try {
      const started = await startStaticServer(WORKSPACE_ROOT, paths.playwright_node_modules);
      server = started.server;

      const query = new URLSearchParams({
        episode: `/${relEpisodeUrl}`,
        width: String(width),
      });
      if (opts.mode === 'walkthrough') {
        query.set('mode', 'walkthrough');
      }
      const playerUrl = `${started.baseUrl}/adapters/threejs/player.html?${query.toString()}`;

      if (!opts.skipLint) {
        const lintArgs = [LINTER_SCRIPT, '--url', playerUrl];
        if (opts.cpu) lintArgs.push('--cpu');
        if (opts.shots && opts.shots.length > 0 && opts.mode !== 'walkthrough') {
          const tA = (rangeStart + Math.min(0.05, duration * 0.1)).toFixed(3);
          const tB = (rangeStart + duration * 0.5).toFixed(3);
          const tC = (rangeStart + Math.max(duration * 0.9, duration - 0.05)).toFixed(3);
          lintArgs.push('--times', `${tA},${tB},${tC}`);
        } else {
          lintArgs.push('--samples', '4');
        }
        const lintRes = await runCommandCapture(process.execPath, lintArgs);
        let lintReport = null;
        try {
          lintReport = JSON.parse(lintRes.stdout.trim());
        } catch {
          // Fallback below
        }
        if (lintRes.code !== 0 || lintReport?.status !== 'PASS') {
          console.error(
            JSON.stringify(
              {
                status: 'LINT_FAIL',
                lintReport: lintReport ?? lintRes.stdout.trim(),
                stderr: lintRes.stderr.trim() || undefined,
              },
              null,
              2
            )
          );
          process.exit(1);
        }
        lintStatus = lintReport.status;
      }

      const needsBrowser = !cachePlan || cachePlan.misses > 0;
      let playwright = null;
      let launchArgs = null;
      let page = null;
      let canvas = null;
      const pageErrors = [];

      if (needsBrowser) {
        playwright = await loadPlaywright(paths.playwright_node_modules);
        launchArgs = opts.cpu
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

        page = await browser.newPage({
          viewport: { width, height },
          deviceScaleFactor: 1,
        });
        page.on('pageerror', (err) => pageErrors.push(err?.message ?? String(err)));
        page.on('console', (msg) => {
          if (msg.type() === 'error') pageErrors.push(msg.text());
        });

        await page.goto(playerUrl, { waitUntil: 'load', timeout: 30000 });
        await page.waitForFunction(() => typeof window.__renderAt === 'function', null, { timeout: 18000 });
        canvas = page.locator('#frame');
      }

      if (cachePlan) {
        totalFrames = cachePlan.shots.reduce((sum, s) => sum + s.frameCount, 0);
        if (opts.stage === 'frames') {
          await mkdir(framesDir, { recursive: true });
          for (const s of cachePlan.shots) {
            if (s.hit) continue;
            await mkdir(s.framesDir, { recursive: true });
            for (let k = 0; k < s.frameCount; k += 1) {
              await page.evaluate((timeSec) => window.__renderAt(timeSec), (s.startFrame + k) / fps);
              const jpegBuf = await canvas.screenshot({ type: 'jpeg', quality: 92 });
              await writeFile(resolve(s.framesDir, `f_${String(k).padStart(5, '0')}.jpg`), jpegBuf);
            }
          }
          if (pageErrors.length > 0) {
            throw new Error(`Browser errors during render: ${pageErrors.join(' | ')}`);
          }
          await writeFile(
            resolve(framesDir, 'cache_plan.json'),
            JSON.stringify(
              {
                episodeId,
                duration,
                fps,
                width,
                height,
                totalFrames,
                lintStatus,
                cacheDir: cachePlan.cacheDir,
                shots: cachePlan.shots,
              },
              null,
              2
            ) + '\n',
            'utf8'
          );
          console.log(
            JSON.stringify({
              status: 'FRAMES_OK',
              framesDir,
              frames: totalFrames,
              fps,
              width,
              height,
              duration,
              ...(opts.draft ? { draft: true } : {}),
              lintStatus,
              cache: {
                hits: cachePlan.hits,
                misses: cachePlan.misses,
                total: cachePlan.total,
                shots: cachePlan.shots.map((s) => ({ id: s.id, hash: s.hash, hit: s.hit })),
              },
            })
          );
          return;
        }

        // opts.stage === 'all' with --cache
        await mkdir(cachePlan.cacheDir, { recursive: true });
        for (const s of cachePlan.shots) {
          if (s.hit) continue;
          const tmpShotMp4 = resolve(cachePlan.cacheDir, `_tmp_${s.safeId}_${s.hash}.mp4`);
          try {
            const ffArgs = buildShotCacheFfmpegArgs({ pipeMode: true, fps, outMp4: tmpShotMp4 });
            const ff = spawn(paths.ffmpeg, ffArgs, { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
            let ffStderr = '';
            ff.stderr.on('data', (chunk) => {
              ffStderr += chunk.toString();
            });
            const ffDone = new Promise((resolvePromise, reject) => {
              ff.on('error', reject);
              ff.on('close', (code) => {
                if (code === 0) resolvePromise();
                else reject(new Error(`ffmpeg shot cache (${s.id}) exited ${code}: ${ffStderr.slice(-1200)}`));
              });
            });
            for (let k = 0; k < s.frameCount; k += 1) {
              await page.evaluate((timeSec) => window.__renderAt(timeSec), (s.startFrame + k) / fps);
              const jpegBuf = await canvas.screenshot({ type: 'jpeg', quality: 92 });
              await writeChunkWithBackpressure(ff.stdin, jpegBuf);
            }
            ff.stdin.end();
            await ffDone;
            await rename(tmpShotMp4, s.cacheMp4);
          } finally {
            await rm(tmpShotMp4, { force: true }).catch(() => {});
          }
        }
        if (pageErrors.length > 0) {
          throw new Error(`Browser errors during render: ${pageErrors.join(' | ')}`);
        }

        await concatCachedShotsAndMux({
          paths,
          episode,
          episodeId,
          projectDir,
          opts,
          duration,
          planShots: cachePlan.shots,
          framesDir,
          outMp4,
        });
        cacheSummary = {
          hits: cachePlan.hits,
          misses: cachePlan.misses,
          total: cachePlan.total,
          shots: cachePlan.shots.map((s) => ({ id: s.id, hash: s.hash, hit: s.hit })),
        };
      } else if (opts.stage === 'frames') {
        await mkdir(framesDir, { recursive: true });
        const requestedWorkers = opts.workers ?? (opts.cpu ? 1 : 4);
        const workerCount = Math.max(1, Math.min(8, requestedWorkers, Math.max(1, Math.floor(totalFrames / 30))));
        const requestedBrowsers = opts.browsers ?? (opts.cpu ? 1 : 2);
        const browserCount = Math.max(1, Math.min(4, requestedBrowsers, workerCount));
        const extraPages = [];
        const extraBrowsers = [];
        try {
          const browserPool = [browser];
          for (let b = 1; b < browserCount; b += 1) {
            const extraB = await playwright.chromium.launch({
              executablePath: paths.edge,
              headless: true,
              args: launchArgs,
            });
            extraBrowsers.push(extraB);
            browserPool.push(extraB);
          }

          const workers = [{ page, canvas }];
          for (let w = 1; w < workerCount; w += 1) {
            const targetBrowser = browserPool[w % browserCount];
            const wPage = await targetBrowser.newPage({
              viewport: { width, height },
              deviceScaleFactor: 1,
            });
            wPage.on('pageerror', (err) => pageErrors.push(err?.message ?? String(err)));
            wPage.on('console', (msg) => {
              if (msg.type() === 'error') pageErrors.push(msg.text());
            });
            extraPages.push(wPage);
            await wPage.goto(playerUrl, { waitUntil: 'load', timeout: 30000 });
            await wPage.waitForFunction(() => typeof window.__renderAt === 'function', null, { timeout: 18000 });
            workers.push({ page: wPage, canvas: wPage.locator('#frame') });
          }

          const chunkSize = Math.ceil(totalFrames / workerCount);
          await Promise.all(
            workers.map(async (worker, wIdx) => {
              const startIdx = wIdx * chunkSize;
              const endIdx = Math.min(totalFrames, startIdx + chunkSize);
              const pendingWrites = [];
              for (let i = startIdx; i < endIdx; i += 1) {
                await worker.page.evaluate((timeSec) => window.__renderAt(timeSec), rangeStart + i / fps);
                const jpegBuf = await worker.canvas.screenshot({ type: 'jpeg', quality: 92 });
                pendingWrites.push(writeFile(resolve(framesDir, `f_${String(i).padStart(5, '0')}.jpg`), jpegBuf));
                if (pendingWrites.length >= 8) {
                  await Promise.all(pendingWrites.splice(0, 4));
                }
              }
              if (pendingWrites.length > 0) {
                await Promise.all(pendingWrites);
              }
            })
          );
        } finally {
          await Promise.all(extraPages.map((p) => p.close().catch(() => {})));
          await Promise.all(extraBrowsers.map((b) => b.close().catch(() => {})));
        }
        if (pageErrors.length > 0) {
          throw new Error(`Browser errors during render: ${pageErrors.join(' | ')}`);
        }
        await writeFile(
          resolve(framesDir, 'meta.json'),
          JSON.stringify({ episodeId, rangeStart, duration, fps, width, height, frames: totalFrames, lintStatus }, null, 2) + '\n',
          'utf8'
        );
        console.log(
          JSON.stringify({
            status: 'FRAMES_OK',
            framesDir,
            frames: totalFrames,
            fps,
            width,
            height,
            duration,
            gpu: !opts.cpu,
            browsers: browserCount,
            workers: workerCount,
            ...(rangeStart > 0 ? { rangeStart } : {}),
            ...(opts.draft ? { draft: true } : {}),
            lintStatus,
          })
        );
        return;
      } else {
        // opts.stage === 'all' (no cache, direct pipe to FFmpeg)
        await mkdir(dirname(outMp4), { recursive: true });
        let tempMixedWav = null;
        try {
          const mixRes = await mixEpisodeAudio({
            ffmpegPath: paths.ffmpeg,
            episode,
            episodeId,
            projectDir,
            rangeStart,
            duration,
            narrationAudio: opts.audio,
            outDir: dirname(outMp4),
          });
          tempMixedWav = mixRes.mixedWav;
          const effectiveAudio = tempMixedWav || opts.audio;

          const ffArgs = buildFfmpegArgs({
            pipeMode: true,
            fps,
            audio: effectiveAudio,
            audioOffset: tempMixedWav ? 0 : rangeStart,
            audioDuration: duration,
            outMp4,
          });
          const ff = spawn(paths.ffmpeg, ffArgs, { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
          let ffStderr = '';
          ff.stderr.on('data', (chunk) => {
            ffStderr += chunk.toString();
          });
          const ffDone = new Promise((resolvePromise, reject) => {
            ff.on('error', reject);
            ff.on('close', (code) => {
              if (code === 0) resolvePromise();
              else reject(new Error(`ffmpeg exited ${code}: ${ffStderr.slice(-1200)}`));
            });
          });

          for (let i = 0; i < totalFrames; i += 1) {
            await page.evaluate((timeSec) => window.__renderAt(timeSec), rangeStart + i / fps);
            const jpegBuf = await canvas.screenshot({ type: 'jpeg', quality: 92 });
            await writeChunkWithBackpressure(ff.stdin, jpegBuf);
          }
          ff.stdin.end();
          await ffDone;
        } finally {
          if (tempMixedWav) await rm(tempMixedWav, { force: true }).catch(() => {});
        }

        if (pageErrors.length > 0) {
          throw new Error(`Browser errors during render: ${pageErrors.join(' | ')}`);
        }
      }
    } finally {
      await browser?.close().catch(() => {});
      if (server) {
        server.closeAllConnections?.();
        server.close();
      }
    }
  } else {
    // opts.stage === 'encode'
    const cachePlanPath = resolve(framesDir, 'cache_plan.json');
    if (opts.cache && (await isFile(cachePlanPath))) {
      const savedPlan = JSON.parse(await readFile(cachePlanPath, 'utf8'));
      fps = Number(savedPlan.fps) || fps;
      width = Number(savedPlan.width) || width;
      height = Number(savedPlan.height) || height;
      duration = Number(savedPlan.duration) || duration;
      totalFrames = Number(savedPlan.totalFrames) || totalFrames;
      lintStatus = savedPlan.lintStatus ?? lintStatus;
      const effectiveCacheDir = opts.cacheDir ?? savedPlan.cacheDir ?? cacheDir;
      await mkdir(effectiveCacheDir, { recursive: true });

      const planShots = (Array.isArray(savedPlan.shots) ? savedPlan.shots : []).map((s) => ({
        ...s,
        cacheMp4: resolve(effectiveCacheDir, `${s.safeId}_${s.hash}.mp4`),
      }));

      for (const s of planShots) {
        const alreadyCached = s.hit && (await isFile(s.cacheMp4));
        if (alreadyCached) continue;
        const tmpShotMp4 = resolve(effectiveCacheDir, `_tmp_${s.safeId}_${s.hash}.mp4`);
        try {
          const ffArgs = buildShotCacheFfmpegArgs({
            pipeMode: false,
            fps,
            framesPattern: resolve(s.framesDir, 'f_%05d.jpg'),
            outMp4: tmpShotMp4,
          });
          const ffRes = await runCommandCapture(paths.ffmpeg, ffArgs);
          if (ffRes.code !== 0) {
            throw new Error(`ffmpeg shot encode (${s.id}) exited ${ffRes.code}: ${ffRes.stderr.slice(-1200)}`);
          }
          await rename(tmpShotMp4, s.cacheMp4);
        } finally {
          await rm(tmpShotMp4, { force: true }).catch(() => {});
        }
      }

      await concatCachedShotsAndMux({
        paths,
        episode,
        episodeId,
        projectDir,
        opts,
        duration,
        planShots,
        framesDir,
        outMp4,
      });

      const hits = planShots.filter((s) => s.hit).length;
      cacheSummary = {
        hits,
        misses: planShots.length - hits,
        total: planShots.length,
        shots: planShots.map((s) => ({ id: s.id, hash: s.hash, hit: s.hit })),
      };
    } else {
      const metaPath = resolve(framesDir, 'meta.json');
      if (await isFile(metaPath)) {
        const meta = JSON.parse(await readFile(metaPath, 'utf8'));
        fps = Number(meta.fps) || fps;
        width = Number(meta.width) || width;
        height = Number(meta.height) || height;
        rangeStart = Number(meta.rangeStart) || rangeStart;
        duration = Number(meta.duration) || duration;
        totalFrames = Number(meta.frames) || totalFrames;
        lintStatus = meta.lintStatus ?? lintStatus;
      }
      await mkdir(dirname(outMp4), { recursive: true });
      let tempMixedWav = null;
      try {
        const mixRes = await mixEpisodeAudio({
          ffmpegPath: paths.ffmpeg,
          episode,
          episodeId,
          projectDir,
          rangeStart,
          duration,
          narrationAudio: opts.audio,
          outDir: dirname(outMp4),
        });
        tempMixedWav = mixRes.mixedWav;
        const effectiveAudio = tempMixedWav || opts.audio;

        const ffArgs = buildFfmpegArgs({
          pipeMode: false,
          fps,
          framesPattern: resolve(framesDir, 'f_%05d.jpg'),
          audio: effectiveAudio,
          audioOffset: tempMixedWav ? 0 : rangeStart,
          audioDuration: duration,
          outMp4,
        });
        const ffRes = await runCommandCapture(paths.ffmpeg, ffArgs);
        if (ffRes.code !== 0) {
          throw new Error(`ffmpeg exited ${ffRes.code}: ${ffRes.stderr.slice(-1200)}`);
        }
      } finally {
        if (tempMixedWav) await rm(tempMixedWav, { force: true }).catch(() => {});
      }
    }
  }

  const { srtPath, boardPath } = await runPostMuxSteps({ opts, outMp4 });

  let framesCleaned = false;
  if (opts.stage === 'encode' && !opts.keepFrames) {
    try {
      await rm(framesDir, { recursive: true, force: true });
      framesCleaned = true;
    } catch {
      framesCleaned = false;
    }
  }

  console.log(
    JSON.stringify({
      status: 'OK',
      mp4: outMp4,
      board: boardPath,
      srt: srtPath,
      duration,
      ...(rangeStart > 0 ? { rangeStart } : {}),
      ...(opts.draft ? { draft: true } : {}),
      fps,
      width,
      height,
      frames: totalFrames,
      lintStatus,
      ...(cacheSummary ? { cache: cacheSummary } : {}),
      ...(opts.stage === 'encode' && !opts.keepFrames ? { framesCleaned } : {}),
    })
  );
}

main().catch((err) => {
  console.error(err?.stack ?? err?.message ?? String(err));
  process.exit(1);
});
