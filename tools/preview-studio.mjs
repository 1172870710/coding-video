#!/usr/bin/env node
import { createServer } from 'node:http';
import { createReadStream, watch } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { extname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirnameSafe(__filename);
const WORKSPACE_ROOT = resolve(__dirname, '..');
const PATHS_FILE = resolve(__dirname, 'paths.json');

function dirnameSafe(p) {
  return resolve(p, '..');
}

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
      'Usage: node tools/preview-studio.mjs --episode <episode.json|projectDir> [options]',
      '',
      'Options:',
      '  --episode <path>   Path to episode.json or project directory (required)',
      '  --port <n>         HTTP port (default: 4173, falls back to free port if busy)',
      '  --width <n>        Preview render width (default: 540)',
      '  --open             Open preview URL in default browser',
      '  -h, --help         Show help',
    ].join('\n')
  );
}

function parseArgs(argv) {
  const opts = {
    episode: null,
    port: 4173,
    portExplicit: false,
    width: 540,
    open: false,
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
      case '--port':
        opts.port = Number(next());
        opts.portExplicit = true;
        break;
      case '--width':
        opts.width = Math.max(160, Math.round(Number(next()) || 540));
        break;
      case '--open':
        opts.open = true;
        break;
      default:
        throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (!opts.episode) throw new Error('--episode is required');
  return opts;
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

function shouldIgnoreWatchPath(filename) {
  if (!filename) return false;
  const norm = String(filename).replace(/\\/g, '/').toLowerCase();
  if (
    norm.includes('/.cache/') ||
    norm.startsWith('.cache/') ||
    norm.includes('/delivery/') ||
    norm.startsWith('delivery/') ||
    norm.includes('.remux_tmp') ||
    norm.endsWith('.mp4') ||
    norm.endsWith('.wav') ||
    norm.endsWith('.srt')
  ) {
    return true;
  }
  return false;
}

function openBrowserUrl(url) {
  try {
    if (process.platform === 'win32') {
      spawn('cmd', ['/c', 'start', '', url], { windowsHide: true, detached: true, stdio: 'ignore' }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch {
    // Ignore browser launch failures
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

  const paths = (await isFile(PATHS_FILE))
    ? JSON.parse(await readFile(PATHS_FILE, 'utf8'))
    : {};
  const nmRoot = paths.playwright_node_modules ? resolve(paths.playwright_node_modules) : null;
  const threeRoot = nmRoot ? resolve(nmRoot, 'three') : null;
  const projectDir = dirnameSafe(episodeFile);
  const relEpisodeUrl = relative(WORKSPACE_ROOT, episodeFile).split(sep).join('/');

  const sseClients = new Set();
  const heartbeat = setInterval(() => {
    for (const res of sseClients) {
      try {
        res.write(': ping\n\n');
      } catch {
        sseClients.delete(res);
      }
    }
  }, 25000);
  heartbeat.unref?.();

  const server = createServer(async (req, res) => {
    try {
      const parsedUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
      let pathname = decodeURIComponent(parsedUrl.pathname);

      if (pathname === '/__events') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache, no-store',
          Connection: 'keep-alive',
        });
        res.write('event: connected\ndata: {}\n\n');
        sseClients.add(res);
        req.on('close', () => sseClients.delete(res));
        return;
      }

      if (pathname === '/') pathname = '/adapters/threejs/preview.html';
      const relPath = pathname.replace(/^\/+/, '');
      let filePath = resolve(WORKSPACE_ROOT, relPath);
      if (!isInsideDir(WORKSPACE_ROOT, filePath)) {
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

  async function listenOnPort(port) {
    return new Promise((resolvePromise, reject) => {
      const onError = (err) => {
        server.off('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        server.off('error', onError);
        resolvePromise(server.address().port);
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(port, '127.0.0.1');
    });
  }

  let actualPort;
  try {
    actualPort = await listenOnPort(opts.port);
  } catch (err) {
    if (err?.code === 'EADDRINUSE' && !opts.portExplicit) {
      actualPort = await listenOnPort(0);
    } else {
      throw err;
    }
  }

  let debounceTimer = null;
  let pendingFile = null;
  const watchers = [];
  const notifyReload = (fileLabel) => {
    pendingFile = fileLabel;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      const payload = JSON.stringify({ file: pendingFile ?? 'episode.json', ts: Date.now() });
      for (const client of sseClients) {
        try {
          client.write(`event: reload\ndata: ${payload}\n\n`);
        } catch {
          sseClients.delete(client);
        }
      }
    }, 150);
  };

  for (const watchDir of [projectDir]) {
    if (await isDir(watchDir)) {
      try {
        const w = watch(watchDir, { recursive: true }, (_eventType, filename) => {
          if (shouldIgnoreWatchPath(filename)) return;
          notifyReload(filename ? String(filename) : watchDir);
        });
        watchers.push(w);
      } catch {
        // Recursive watch fallback not critical
      }
    }
  }

  const previewUrl = `http://127.0.0.1:${actualPort}/adapters/threejs/preview.html?episode=/${relEpisodeUrl}&width=${opts.width}`;
  console.log(JSON.stringify({ status: 'PREVIEW_READY', url: previewUrl, port: actualPort, episode: episodeFile }));
  console.log(`Preview Studio URL: ${previewUrl}`);

  if (opts.open) {
    openBrowserUrl(previewUrl);
  }

  const shutdown = () => {
    clearInterval(heartbeat);
    if (debounceTimer) clearTimeout(debounceTimer);
    for (const w of watchers) {
      try {
        w.close();
      } catch {
        // Ignore
      }
    }
    for (const client of sseClients) {
      try {
        client.end();
      } catch {
        // Ignore
      }
    }
    server.closeAllConnections?.();
    server.close(() => process.exit(0));
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  await once(server, 'close');
}

main().catch((err) => {
  console.error(err?.stack ?? err?.message ?? String(err));
  process.exit(1);
});
