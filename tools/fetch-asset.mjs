#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const WORKSPACE_ROOT = resolve(__dirname, '..');
const ASSETS_DIR = resolve(WORKSPACE_ROOT, 'assets-library');
const INDEX_FILE = resolve(ASSETS_DIR, 'index.json');
const USER_AGENT = 'CodeVideo-AssetFetcher/1.0';

function printUsage() {
  console.log(
    [
      'Usage: node tools/fetch-asset.mjs <command> [options]',
      '',
      'Commands:',
      '  search <query>   [--type hdri|textures|models|all] [--source polyhaven|ambientcg|all] [--limit 10]',
      '  get <id>         --type hdri|textures|models [--source polyhaven|ambientcg] [--res 1k|2k] [--force]',
      '  scan             Scan assets-library/{hdri,textures,models} for unregistered local assets',
      '  list             [--type hdri|textures|models]',
      '',
      'Examples:',
      '  node tools/fetch-asset.mjs search "sky" --type hdri --limit 5',
      '  node tools/fetch-asset.mjs get kloofendal_48d_partly_cloudy_puresky --type hdri --res 1k',
      '  node tools/fetch-asset.mjs get wooden_crate_01 --type models --res 1k',
      '  node tools/fetch-asset.mjs scan',
    ].join('\n')
  );
}

async function isFile(filePath) {
  return stat(filePath).then((s) => s.isFile()).catch(() => false);
}

async function isDir(dirPath) {
  return stat(dirPath).then((s) => s.isDirectory()).catch(() => false);
}

async function loadIndex() {
  if (!(await isFile(INDEX_FILE))) {
    return { hdri: {}, textures: {}, models: {} };
  }
  const parsed = JSON.parse(await readFile(INDEX_FILE, 'utf8'));
  return {
    hdri: parsed.hdri && typeof parsed.hdri === 'object' ? parsed.hdri : {},
    textures: parsed.textures && typeof parsed.textures === 'object' ? parsed.textures : {},
    models: parsed.models && typeof parsed.models === 'object' ? parsed.models : {},
  };
}

async function saveIndex(idx) {
  await mkdir(ASSETS_DIR, { recursive: true });
  await writeFile(INDEX_FILE, JSON.stringify(idx, null, 2) + '\n', 'utf8');
}

async function fetchJson(url) {
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  return res.json();
}

async function downloadFile(url, destPath) {
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} downloading ${url}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  await mkdir(dirname(destPath), { recursive: true });
  await writeFile(destPath, buf);
  return buf.byteLength;
}

function runCommand(cmd, args) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(cmd, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    child.on('error', reject);
    child.on('close', (code) => resolvePromise({ code, stdout, stderr }));
  });
}

function normalizePosixRel(targetPath) {
  return relative(ASSETS_DIR, targetPath).split('\\').join('/');
}

function resFallbackOrder(res) {
  const r = String(res || '1k').toLowerCase();
  return [...new Set([r, '1k', '2k', '4k'])];
}

function sanitizeId(id) {
  return String(id || '').trim().replace(/[^a-zA-Z0-9._-]+/g, '_');
}

async function searchPolyHaven(query, types, limit) {
  const phTypeMap = { hdri: 'hdris', textures: 'textures', models: 'models' };
  const tokens = query
    .toLowerCase()
    .split(/\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const results = [];
  for (const t of types) {
    const phType = phTypeMap[t];
    if (!phType) continue;
    const data = await fetchJson(`https://api.polyhaven.com/assets?t=${phType}`);
    for (const [id, info] of Object.entries(data)) {
      const haystack = [
        id,
        info?.name ?? '',
        ...(Array.isArray(info?.categories) ? info.categories : []),
        ...(Array.isArray(info?.tags) ? info.tags : []),
      ]
        .join(' ')
        .toLowerCase();
      if (tokens.length === 0 || tokens.every((tok) => haystack.includes(tok))) {
        results.push({
          id,
          source: 'polyhaven',
          type: t,
          name: info?.name ?? id,
          license: 'CC0',
          downloads: Number(info?.download_count ?? 0),
          tags: Array.isArray(info?.tags) ? info.tags.slice(0, 8) : [],
        });
      }
    }
  }
  results.sort((a, b) => b.downloads - a.downloads);
  return results.slice(0, limit);
}

async function searchAmbientCG(query, limit) {
  const url = `https://ambientcg.com/api/v2/full_json?q=${encodeURIComponent(query)}&limit=${limit}&type=Material`;
  const data = await fetchJson(url);
  const found = Array.isArray(data?.foundAssets) ? data.foundAssets : [];
  return found.slice(0, limit).map((a) => ({
    id: a.assetId,
    source: 'ambientcg',
    type: 'textures',
    name: a.displayName || a.assetId,
    license: 'CC0',
    downloads: Number(a.downloadCount ?? 0),
    tags: Array.isArray(a.tags) ? a.tags.slice(0, 8) : [],
  }));
}

async function fetchPolyHavenHdri(id, res) {
  const files = await fetchJson(`https://api.polyhaven.com/files/${encodeURIComponent(id)}`);
  const hdriGroup = files?.hdri;
  if (!hdriGroup || typeof hdriGroup !== 'object') {
    throw new Error(`Poly Haven asset "${id}" has no hdri files`);
  }
  let pickedRes = null;
  let pickedFile = null;
  for (const r of resFallbackOrder(res)) {
    if (hdriGroup[r]?.hdr?.url) {
      pickedRes = r;
      pickedFile = hdriGroup[r].hdr;
      break;
    }
  }
  if (!pickedFile) {
    for (const [r, formats] of Object.entries(hdriGroup)) {
      if (formats?.hdr?.url) {
        pickedRes = r;
        pickedFile = formats.hdr;
        break;
      }
    }
  }
  if (!pickedFile?.url) {
    throw new Error(`No .hdr download URL found for Poly Haven HDRI "${id}"`);
  }
  const destPath = resolve(ASSETS_DIR, 'hdri', `${sanitizeId(id)}_${pickedRes}.hdr`);
  const bytes = await downloadFile(pickedFile.url, destPath);
  return {
    entry: {
      file: normalizePosixRel(destPath),
      source: 'polyhaven',
      license: 'CC0',
      res: pickedRes,
      bytes,
    },
  };
}

async function fetchPolyHavenModel(id, res) {
  const files = await fetchJson(`https://api.polyhaven.com/files/${encodeURIComponent(id)}`);
  const gltfGroup = files?.gltf;
  if (!gltfGroup || typeof gltfGroup !== 'object') {
    throw new Error(`Poly Haven asset "${id}" has no gltf files`);
  }
  let pickedRes = null;
  let gltfVariant = null;
  for (const r of resFallbackOrder(res)) {
    if (gltfGroup[r]?.gltf?.url) {
      pickedRes = r;
      gltfVariant = gltfGroup[r].gltf;
      break;
    }
  }
  if (!gltfVariant) {
    for (const [r, formats] of Object.entries(gltfGroup)) {
      if (formats?.gltf?.url) {
        pickedRes = r;
        gltfVariant = formats.gltf;
        break;
      }
    }
  }
  if (!gltfVariant?.url) {
    throw new Error(`No glTF download URL found for Poly Haven model "${id}"`);
  }

  const safeId = sanitizeId(id);
  const modelDir = resolve(ASSETS_DIR, 'models', safeId);
  await mkdir(modelDir, { recursive: true });

  const mainFilename = basename(new URL(gltfVariant.url).pathname) || `${safeId}.gltf`;
  const mainDest = resolve(modelDir, mainFilename);
  let totalBytes = await downloadFile(gltfVariant.url, mainDest);

  const includes = gltfVariant.include && typeof gltfVariant.include === 'object' ? gltfVariant.include : {};
  for (const [relPath, incInfo] of Object.entries(includes)) {
    if (!incInfo?.url) continue;
    const cleanRel = relPath.replace(/^\/+/, '');
    const incDest = resolve(modelDir, cleanRel);
    if (!incDest.startsWith(modelDir)) continue;
    totalBytes += await downloadFile(incInfo.url, incDest);
  }

  return {
    entry: {
      file: normalizePosixRel(mainDest),
      source: 'polyhaven',
      license: 'CC0',
      res: pickedRes,
      bytes: totalBytes,
    },
  };
}

async function fetchPolyHavenTexture(id, res) {
  const files = await fetchJson(`https://api.polyhaven.com/files/${encodeURIComponent(id)}`);
  const texDir = resolve(ASSETS_DIR, 'textures', sanitizeId(id));
  await mkdir(texDir, { recursive: true });

  const slotCandidates = {
    map: ['Diffuse', 'diff', 'Color', 'col'],
    normalMap: ['nor_gl', 'NormalGL', 'nor_dx'],
    roughnessMap: ['Rough', 'rough', 'Roughness', 'arm'],
    aoMap: ['AO', 'ao', 'AmbientOcclusion'],
  };

  const maps = {};
  let pickedRes = res;
  let totalBytes = 0;

  for (const [slotName, apiKeys] of Object.entries(slotCandidates)) {
    const apiKey = apiKeys.find((k) => files?.[k] && typeof files[k] === 'object');
    if (!apiKey) continue;
    const group = files[apiKey];
    let formatInfo = null;
    let ext = 'jpg';
    for (const r of resFallbackOrder(res)) {
      if (group[r]?.jpg?.url) {
        pickedRes = r;
        formatInfo = group[r].jpg;
        ext = 'jpg';
        break;
      }
      if (group[r]?.png?.url) {
        pickedRes = r;
        formatInfo = group[r].png;
        ext = 'png';
        break;
      }
    }
    if (!formatInfo?.url) continue;
    const destPath = resolve(texDir, `${slotName}.${ext}`);
    totalBytes += await downloadFile(formatInfo.url, destPath);
    maps[slotName] = normalizePosixRel(destPath);
  }

  if (Object.keys(maps).length === 0) {
    throw new Error(`No usable texture maps found for Poly Haven texture "${id}"`);
  }

  return {
    entry: {
      dir: normalizePosixRel(texDir),
      maps,
      source: 'polyhaven',
      license: 'CC0',
      res: pickedRes,
      bytes: totalBytes,
    },
  };
}

function classifyTextureMaps(relFiles) {
  const maps = {};
  for (const rel of relFiles) {
    const lower = rel.toLowerCase();
    if (!/\.(jpg|jpeg|png|webp)$/i.test(lower)) continue;
    if (/(^|[_\-.])(color|albedo|diffuse|diff|basecolor|map)\./i.test(lower)) {
      maps.map = maps.map ?? rel;
    } else if (/(^|[_\-.])(normalgl|nor_gl|normal|normalmap)\./i.test(lower)) {
      maps.normalMap = maps.normalMap ?? rel;
    } else if (/(^|[_\-.])(roughness|rough|roughnessmap)\./i.test(lower)) {
      maps.roughnessMap = maps.roughnessMap ?? rel;
    } else if (/(^|[_\-.])(ambientocclusion|ao|aomap)\./i.test(lower)) {
      maps.aoMap = maps.aoMap ?? rel;
    }
  }
  return maps;
}

async function fetchAmbientCGTexture(id, res) {
  const url = `https://ambientcg.com/api/v2/full_json?id=${encodeURIComponent(id)}&include=downloadData`;
  const data = await fetchJson(url);
  const asset = Array.isArray(data?.foundAssets) ? data.foundAssets[0] : null;
  const downloads = asset?.downloadFolders?.default?.downloadFiletypeCategories?.zip?.downloads;
  if (!Array.isArray(downloads) || downloads.length === 0) {
    throw new Error(`No zip download found for ambientCG material "${id}"`);
  }

  const desired = [`${String(res).toUpperCase()}-JPG`, '1K-JPG', '2K-JPG', '1K-PNG', '2K-PNG'];
  let chosen = null;
  for (const attr of desired) {
    chosen = downloads.find((d) => String(d.attribute).toUpperCase() === attr && d.downloadLink);
    if (chosen) break;
  }
  if (!chosen) chosen = downloads.find((d) => d.downloadLink);
  if (!chosen?.downloadLink) {
    throw new Error(`No usable download link for ambientCG material "${id}"`);
  }

  const safeId = sanitizeId(id);
  const texDir = resolve(ASSETS_DIR, 'textures', safeId);
  await mkdir(texDir, { recursive: true });
  const zipPath = resolve(texDir, `_tmp_${safeId}.zip`);

  let bytes = 0;
  try {
    bytes = await downloadFile(chosen.downloadLink, zipPath);
    const tarRes = await runCommand('tar', ['-xf', zipPath, '-C', texDir]);
    if (tarRes.code !== 0) {
      throw new Error(`Failed to extract ${zipPath}: ${tarRes.stderr}`);
    }
  } finally {
    await rm(zipPath, { force: true }).catch(() => {});
  }

  const entries = await readdir(texDir);
  const relFiles = entries.map((f) => normalizePosixRel(resolve(texDir, f)));
  const maps = classifyTextureMaps(relFiles);

  return {
    entry: {
      dir: normalizePosixRel(texDir),
      maps,
      source: 'ambientcg',
      license: 'CC0',
      res: String(chosen.attribute || res).toLowerCase(),
      bytes,
    },
  };
}

async function walkFiles(dir) {
  if (!(await isDir(dir))) return [];
  const out = [];
  const items = await readdir(dir, { withFileTypes: true });
  for (const item of items) {
    const full = resolve(dir, item.name);
    if (item.isDirectory()) {
      out.push(...(await walkFiles(full)));
    } else if (item.isFile()) {
      out.push(full);
    }
  }
  return out;
}

async function scanLocalAssets() {
  const idx = await loadIndex();
  let added = 0;

  // Scan HDRIs
  const hdriFiles = await walkFiles(resolve(ASSETS_DIR, 'hdri'));
  const registeredHdriFiles = new Set(Object.values(idx.hdri).map((e) => e?.file));
  for (const full of hdriFiles) {
    if (!/\.(hdr|exr)$/i.test(full)) continue;
    const rel = normalizePosixRel(full);
    if (registeredHdriFiles.has(rel)) continue;
    const baseKey = sanitizeId(basename(full, extname(full)).replace(/_(1k|2k|4k)$/i, ''));
    if (!idx.hdri[baseKey]) {
      idx.hdri[baseKey] = { file: rel, source: 'local', license: 'CC0-or-custom' };
      added += 1;
    }
  }

  // Scan Models (.glb / .gltf)
  const modelFiles = await walkFiles(resolve(ASSETS_DIR, 'models'));
  const registeredModelFiles = new Set(Object.values(idx.models).map((e) => e?.file));
  for (const full of modelFiles) {
    if (!/\.(glb|gltf)$/i.test(full)) continue;
    const rel = normalizePosixRel(full);
    if (registeredModelFiles.has(rel)) continue;
    const parentName = basename(dirname(full));
    const key = sanitizeId(parentName !== 'models' ? parentName : basename(full, extname(full)));
    const uniqueKey = idx.models[key] ? sanitizeId(`${key}_${basename(full, extname(full))}`) : key;
    if (!idx.models[uniqueKey]) {
      idx.models[uniqueKey] = { file: rel, source: 'local', license: 'CC0-or-custom' };
      added += 1;
    }
  }

  // Scan Texture subdirectories
  const texRoot = resolve(ASSETS_DIR, 'textures');
  if (await isDir(texRoot)) {
    const texDirs = await readdir(texRoot, { withFileTypes: true });
    for (const d of texDirs) {
      if (!d.isDirectory()) continue;
      const key = sanitizeId(d.name);
      if (idx.textures[key]) continue;
      const files = await walkFiles(resolve(texRoot, d.name));
      const maps = classifyTextureMaps(files.map(normalizePosixRel));
      if (Object.keys(maps).length > 0) {
        idx.textures[key] = {
          dir: normalizePosixRel(resolve(texRoot, d.name)),
          maps,
          source: 'local',
          license: 'CC0-or-custom',
        };
        added += 1;
      }
    }
  }

  await saveIndex(idx);
  console.log(
    JSON.stringify(
      {
        status: 'SCAN_OK',
        added,
        counts: {
          hdri: Object.keys(idx.hdri).length,
          textures: Object.keys(idx.textures).length,
          models: Object.keys(idx.models).length,
        },
      },
      null,
      2
    )
  );
}

async function checkEntryExistsOnDisk(type, entry) {
  if (!entry) return false;
  if (type === 'textures') {
    const mapFiles = Object.values(entry.maps || {});
    if (mapFiles.length === 0) return false;
    for (const rel of mapFiles) {
      if (!(await isFile(resolve(ASSETS_DIR, rel)))) return false;
    }
    return true;
  }
  return entry.file ? await isFile(resolve(ASSETS_DIR, entry.file)) : false;
}

function parseFlags(args) {
  const flags = {
    type: 'all',
    source: 'all',
    res: '1k',
    limit: 10,
    force: false,
  };
  const positional = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '-h' || arg === '--help') {
      flags.help = true;
      return { flags, positional };
    }
    if (arg === '--force') {
      flags.force = true;
      continue;
    }
    if (arg.startsWith('--')) {
      const val = args[i + 1];
      if (val === undefined) throw new Error(`Missing value for ${arg}`);
      i += 1;
      switch (arg) {
        case '--type':
          flags.type = String(val).toLowerCase();
          break;
        case '--source':
          flags.source = String(val).toLowerCase();
          break;
        case '--res':
          flags.res = String(val).toLowerCase();
          break;
        case '--limit':
          flags.limit = Math.max(1, Math.min(50, Number(val) || 10));
          break;
        default:
          throw new Error(`Unknown option: ${arg}`);
      }
    } else {
      positional.push(arg);
    }
  }
  return { flags, positional };
}

async function main() {
  const { flags, positional } = parseFlags(process.argv.slice(2));
  const cmd = positional[0];
  if (flags.help || !cmd) {
    printUsage();
    process.exit(0);
  }

  if (cmd === 'scan') {
    await scanLocalAssets();
    return;
  }

  if (cmd === 'list') {
    const idx = await loadIndex();
    const out = flags.type === 'all' ? idx : { [flags.type]: idx[flags.type] ?? {} };
    console.log(JSON.stringify(out, null, 2));
    return;
  }

  if (cmd === 'search') {
    const query = positional.slice(1).join(' ').trim();
    if (!query) throw new Error('search requires a query string');
    const types = flags.type === 'all' ? ['hdri', 'textures', 'models'] : [flags.type];
    const items = [];
    if (flags.source === 'all' || flags.source === 'polyhaven') {
      items.push(...(await searchPolyHaven(query, types, flags.limit)));
    }
    if ((flags.source === 'all' || flags.source === 'ambientcg') && types.includes('textures')) {
      items.push(...(await searchAmbientCG(query, flags.limit)));
    }
    items.sort((a, b) => (b.downloads || 0) - (a.downloads || 0));
    console.log(JSON.stringify({ query, results: items.slice(0, flags.limit) }, null, 2));
    return;
  }

  if (cmd === 'get') {
    const id = positional[1];
    if (!id) throw new Error('get requires an asset id');
    if (!['hdri', 'textures', 'models'].includes(flags.type)) {
      throw new Error('get requires --type hdri|textures|models');
    }
    const idx = await loadIndex();
    const existing = idx[flags.type]?.[id];
    if (!flags.force && (await checkEntryExistsOnDisk(flags.type, existing))) {
      console.log(JSON.stringify({ status: 'CACHE_HIT', type: flags.type, id, entry: existing }, null, 2));
      return;
    }

    const source = flags.source === 'all' ? 'polyhaven' : flags.source;
    let resObj;
    if (source === 'ambientcg') {
      if (flags.type !== 'textures') throw new Error('ambientCG only provides --type textures');
      resObj = await fetchAmbientCGTexture(id, flags.res);
    } else if (source === 'polyhaven') {
      if (flags.type === 'hdri') resObj = await fetchPolyHavenHdri(id, flags.res);
      else if (flags.type === 'models') resObj = await fetchPolyHavenModel(id, flags.res);
      else resObj = await fetchPolyHavenTexture(id, flags.res);
    } else {
      throw new Error(`Unknown --source "${source}"`);
    }

    idx[flags.type][id] = resObj.entry;
    await saveIndex(idx);
    console.log(JSON.stringify({ status: 'DOWNLOADED', type: flags.type, id, entry: resObj.entry }, null, 2));
    return;
  }

  throw new Error(`Unknown command: ${cmd}`);
}

main().catch((err) => {
  console.error(err?.stack ?? err?.message ?? String(err));
  process.exit(1);
});
