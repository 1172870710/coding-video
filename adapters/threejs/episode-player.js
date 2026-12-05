import * as THREE from 'three';
import {
  applyRendererTokens,
  bootThreeApp,
  createProceduralEnv,
  loadLookTokens,
} from './frame-shell.js';
import { createActorRig } from './actor-rig.js';
import { loadGLB, loadHDRI, loadPBRMaterial } from './asset-loader.js';
import { repeatInstanced } from './scene-primitives.js';
import { normalizeEpisodeTimeline } from './timeline-normalize.js';
import { buildOrbitKit, buildTownKit } from './world-kits/index.js';

export { normalizeEpisodeTimeline };

const WORLD_BUILDERS = {
  town: buildTownKit,
  orbit: buildOrbitKit,
};

function isPlainObject(val) {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function deepMerge(target, source) {
  const out = isPlainObject(target) ? { ...target } : {};
  if (!isPlainObject(source)) return out;
  for (const [key, val] of Object.entries(source)) {
    if (isPlainObject(val) && isPlainObject(out[key])) {
      out[key] = deepMerge(out[key], val);
    } else {
      out[key] = val;
    }
  }
  return out;
}

function easeProgress(u, easeName = 'smoothstep') {
  const t = Math.max(0, Math.min(1, u));
  switch (String(easeName).toLowerCase()) {
    case 'linear':
      return t;
    case 'cubic':
    case 'easeinout':
      return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    case 'smootherstep':
      return t * t * t * (t * (t * 6 - 15) + 10);
    case 'smoothstep':
    default:
      return t * t * (3 - 2 * t);
  }
}

export function evaluateShotTime(shot, localT) {
  const rawT = Math.max(0, Number(localT) || 0);
  const stops = (Array.isArray(shot?.hitStop) ? shot.hitStop : shot?.hitStop ? [shot.hitStop] : [])
    .map((h) => ({ at: Number(h?.at), duration: Math.max(0, Number(h?.duration) || 0) }))
    .filter((h) => Number.isFinite(h.at) && h.duration > 0)
    .sort((a, b) => a.at - b.at);

  let pausedBefore = 0;
  let isHitStop = false;
  let t = rawT;
  for (const h of stops) {
    if (rawT < h.at) break;
    if (rawT < h.at + h.duration) {
      t = Math.max(0, h.at - pausedBefore);
      isHitStop = true;
      break;
    }
    pausedBefore += h.duration;
  }
  if (!isHitStop) {
    t = Math.max(0, rawT - pausedBefore);
  }

  let actionLocalT = t;
  const ts = shot?.timeScale;
  if (typeof ts === 'number' && Number.isFinite(ts)) {
    actionLocalT = t * Math.max(0, ts);
  } else if (isPlainObject(ts)) {
    const from = Math.max(0, Number(ts.from ?? 0) || 0);
    const rawTo = ts.to === undefined ? Infinity : Number(ts.to);
    const to = Number.isFinite(rawTo) ? Math.max(from, rawTo) : Infinity;
    const scale = Math.max(0, Number(ts.scale ?? 1));
    if (t <= from) {
      actionLocalT = t;
    } else if (t <= to) {
      actionLocalT = from + (t - from) * scale;
    } else {
      actionLocalT = from + (to - from) * scale + (t - to);
    }
  }

  return {
    actionLocalT,
    actionGlobalT: (Number(shot?.start) || 0) + actionLocalT,
    isHitStop,
  };
}

export function aimAtScreenPoint(
  camera,
  worldPoint,
  anchor,
  weight = 1,
  viewportW = 1080,
  viewportH = 1920
) {
  if (!camera || !worldPoint || !Array.isArray(anchor) || anchor.length < 2) {
    return [0.5, 0.5];
  }
  if (!camera.view || !camera.view.enabled) {
    camera.setViewOffset(viewportW, viewportH, 0, 0, viewportW, viewportH);
  }
  camera.updateMatrixWorld(true);
  const p = worldPoint.clone().project(camera);
  const curX = 0.5 + 0.5 * p.x;
  const curY = 0.5 - 0.5 * p.y;
  const w = Number.isFinite(Number(weight)) ? Number(weight) : 1;
  const tx = curX + (Number(anchor[0]) - curX) * w;
  const ty = curY + (Number(anchor[1]) - curY) * w;
  const view = camera.view;
  camera.setViewOffset(
    view.fullWidth,
    view.fullHeight,
    view.offsetX + (curX - tx) * view.fullWidth,
    view.offsetY + (curY - ty) * view.fullHeight,
    view.width,
    view.height
  );
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  return [tx, ty];
}

function resolveObjectRef(ref, { anchors = {}, actors = {}, models = {}, scene = null } = {}) {
  if (!ref || typeof ref !== 'string') return null;
  if (ref.startsWith('actor:')) {
    return actors?.[ref.slice(6)]?.root ?? null;
  }
  if (ref.startsWith('model:')) {
    return models?.[ref.slice(6)]?.root ?? null;
  }
  if (ref.startsWith('object:')) {
    return scene?.getObjectByName(ref.slice(7)) ?? null;
  }
  const anchorHit = anchors?.[ref];
  if (anchorHit?.isObject3D) return anchorHit;
  if (actors?.[ref]?.root) return actors[ref].root;
  if (models?.[ref]?.root) return models[ref].root;
  return scene?.getObjectByName(ref) ?? null;
}

function resolveFollowObject(followSpec, context = {}) {
  if (!followSpec) return null;
  if (typeof followSpec === 'string') {
    const object = resolveObjectRef(followSpec, context);
    return object ? { object, space: 'world' } : null;
  }
  if (followSpec.isObject3D) {
    return { object: followSpec, space: 'world' };
  }
  if (isPlainObject(followSpec)) {
    const object = followSpec.object?.isObject3D
      ? followSpec.object
      : resolveObjectRef(followSpec.target, context);
    if (!object) return null;
    return { object, space: followSpec.space === 'local' ? 'local' : 'world' };
  }
  return null;
}

function resolvePoint(spec, anchors = {}, fallback = [0, 0, 0], context = {}) {
  const out = new THREE.Vector3(fallback[0] ?? 0, fallback[1] ?? 0, fallback[2] ?? 0);
  if (spec == null) return out;

  if (typeof spec === 'string') {
    if (spec.startsWith('actor:')) {
      const rig = context.actors?.[spec.slice(6)];
      if (rig?.root) {
        rig.root.updateWorldMatrix(true, false);
        return rig.root.getWorldPosition(out);
      }
      return out;
    }
    if (spec.startsWith('model:')) {
      const mdl = context.models?.[spec.slice(6)];
      if (mdl?.root) {
        mdl.root.updateWorldMatrix(true, false);
        return mdl.root.getWorldPosition(out);
      }
      return out;
    }
    if (spec.startsWith('object:')) {
      const obj = context.scene?.getObjectByName(spec.slice(7));
      if (obj) {
        obj.updateWorldMatrix(true, false);
        return obj.getWorldPosition(out);
      }
      return out;
    }
    const hit = anchors?.[spec];
    if (hit?.isVector3) return out.copy(hit);
    if (hit?.isObject3D) {
      hit.updateWorldMatrix(true, false);
      return hit.getWorldPosition(out);
    }
    if (Array.isArray(hit) && hit.length >= 3) {
      return out.set(Number(hit[0]) || 0, Number(hit[1]) || 0, Number(hit[2]) || 0);
    }
    return out;
  }

  if (Array.isArray(spec) && spec.length >= 3) {
    return out.set(Number(spec[0]) || 0, Number(spec[1]) || 0, Number(spec[2]) || 0);
  }

  if (spec.isVector3) return out.copy(spec);

  if (isPlainObject(spec)) {
    if (spec.anchor) {
      out.copy(resolvePoint(spec.anchor, anchors, fallback, context));
    } else if ('x' in spec || 'y' in spec || 'z' in spec) {
      out.set(Number(spec.x) || 0, Number(spec.y) || 0, Number(spec.z) || 0);
    }
    if (Array.isArray(spec.offset) && spec.offset.length >= 3) {
      out.x += Number(spec.offset[0]) || 0;
      out.y += Number(spec.offset[1]) || 0;
      out.z += Number(spec.offset[2]) || 0;
    }
  }
  return out;
}

const BACKDROP_PRESETS = {
  sky_day: { top: '#7EB0D8', bottom: '#DBE9F5', bg: '#A9CAE6', fogColor: '#C7DDEC', fogNear: 35, fogFar: 130 },
  sky_dusk: { top: '#2F4568', bottom: '#E4A373', bg: '#64657D', fogColor: '#9D7E79', fogNear: 30, fogFar: 125 },
  deep_space: { top: '#0D1828', bottom: '#1B304A', bg: '#101F33', fogColor: null },
  underwater: { top: '#15465D', bottom: '#092230', bg: '#0F3447', fogColor: '#113C52', fogNear: 14, fogFar: 70 },
  studio: { top: '#263240', bottom: '#19222D', bg: '#202B38', fogColor: '#202B38', fogNear: 28, fogFar: 100 },
};

function mulberry32(seed = 1) {
  let a = (seed >>> 0) || 1;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildLayeredWorld(layersCfg = {}, styleMaterials = {}) {
  const group = new THREE.Group();
  const anchors = {
    center: new THREE.Vector3(0, 0, 0),
    heroSpot: new THREE.Vector3(0, 0, 0),
  };
  const disposables = [];
  const townMats = styleMaterials?.town ?? {};

  // Layer 1: Backdrop dome + fog
  const backdropKey = String(layersCfg.backdrop ?? 'sky_day').toLowerCase();
  const bdPreset = BACKDROP_PRESETS[backdropKey] ?? BACKDROP_PRESETS.sky_day;
  const domeGeo = new THREE.SphereGeometry(120, 24, 16);
  const domeMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTop: { value: new THREE.Color(layersCfg.skyTop ?? bdPreset.top) },
      uBottom: { value: new THREE.Color(layersCfg.skyBottom ?? bdPreset.bottom) },
    },
    vertexShader: `
      varying vec3 vPos;
      void main() {
        vPos = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uTop;
      uniform vec3 uBottom;
      varying vec3 vPos;
      void main() {
        float h = clamp(vPos.y * 0.65 + 0.35, 0.0, 1.0);
        gl_FragColor = vec4(mix(uBottom, uTop, smoothstep(0.0, 1.0, h)), 1.0);
      }
    `,
  });
  const dome = new THREE.Mesh(domeGeo, domeMat);
  dome.renderOrder = -10;
  group.add(dome);
  disposables.push(domeGeo, domeMat);

  const fogColor = layersCfg.fogColor ?? bdPreset.fogColor;
  const fog = fogColor
    ? new THREE.Fog(fogColor, Number(layersCfg.fogNear ?? bdPreset.fogNear ?? 30), Number(layersCfg.fogFar ?? bdPreset.fogFar ?? 120))
    : null;

  // Layer 2: Terrain / surface
  const terrainKey = String(layersCfg.terrain ?? 'none').toLowerCase();
  if (terrainKey === 'plaza') {
    const gMat = new THREE.MeshStandardMaterial({ color: townMats.ground ?? '#2F3D4B', roughness: 0.94 });
    const gGeo = new THREE.CircleGeometry(90, 48);
    gGeo.rotateX(-Math.PI * 0.5);
    const ground = new THREE.Mesh(gGeo, gMat);
    ground.position.y = -0.04;
    ground.receiveShadow = true;

    const pMat = new THREE.MeshStandardMaterial({ color: townMats.plaza ?? '#3A4857', roughness: 0.85 });
    const pGeo = new THREE.CylinderGeometry(11.0, 11.4, 0.32, 48);
    const plaza = new THREE.Mesh(pGeo, pMat);
    plaza.position.y = -0.16;
    plaza.receiveShadow = true;

    const cMat = new THREE.MeshStandardMaterial({ color: townMats.curb ?? '#24303C', roughness: 0.88 });
    const cGeo = new THREE.TorusGeometry(11.05, 0.16, 8, 48);
    cGeo.rotateX(Math.PI * 0.5);
    const curb = new THREE.Mesh(cGeo, cMat);
    curb.position.y = -0.02;
    curb.receiveShadow = true;

    group.add(ground, plaza, curb);
    disposables.push(gGeo, gMat, pGeo, pMat, cGeo, cMat);
    anchors.plazaCenter = new THREE.Vector3(0, 0, 0);
  } else if (terrainKey === 'valley' || terrainKey === 'seabed') {
    const vGeo = new THREE.PlaneGeometry(140, 140, 44, 44);
    vGeo.rotateX(-Math.PI * 0.5);
    const pos = vGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const dist = Math.hypot(x, z);
      const flat = Math.max(0, Math.min(1, (dist - 7.5) / 14));
      const amp = terrainKey === 'seabed' ? 2.4 : 5.5;
      const hill = (Math.sin(x * 0.09) * Math.cos(z * 0.08) + Math.sin(x * 0.045 - z * 0.05) * 0.65) * amp * flat;
      pos.setY(i, hill - 0.02);
    }
    vGeo.computeVertexNormals();
    const col = terrainKey === 'seabed' ? '#183C4C' : townMats.ground ?? '#35483E';
    const vMat = new THREE.MeshStandardMaterial({ color: col, roughness: 0.92 });
    const terrainMesh = new THREE.Mesh(vGeo, vMat);
    terrainMesh.receiveShadow = true;
    group.add(terrainMesh);
    disposables.push(vGeo, vMat);
  } else if (terrainKey === 'planet_arc') {
    const orbMats = styleMaterials?.orbit ?? {};
    const pGeo = new THREE.SphereGeometry(28, 48, 32);
    const pMat = new THREE.MeshStandardMaterial({
      color: orbMats.earthOcean ?? '#2E567A',
      roughness: 0.78,
      metalness: 0.05,
    });
    const planet = new THREE.Mesh(pGeo, pMat);
    planet.position.set(0, -29.2, -5.0);
    planet.receiveShadow = true;
    group.add(planet);
    disposables.push(pGeo, pMat);
    anchors.earthTop = new THREE.Vector3(0, -1.2, -5.0);
  }

  // Layer 3: Instanced midground scatter
  const scatterList = Array.isArray(layersCfg.scatter) ? layersCfg.scatter : [];
  for (let sIdx = 0; sIdx < scatterList.length; sIdx++) {
    const item = scatterList[sIdx];
    if (!item || !item.type) continue;
    const type = String(item.type).toLowerCase();
    const count = Math.max(1, Math.min(400, Number(item.count ?? 24)));
    const radius = Math.max(2, Number(item.radius ?? 22));
    const innerClear = Math.max(0, Number(item.innerClear ?? (type === 'atoms' ? 1.5 : 7.5)));
    const seed = Number(item.seed ?? (sIdx + 1) * 131);
    const yRange = Array.isArray(item.yRange) ? item.yRange : null;

    let geo;
    let mat;
    let palette = null;
    if (type === 'buildings') {
      geo = new THREE.BoxGeometry(1, 1, 1);
      mat = new THREE.MeshStandardMaterial({ color: item.color ?? '#FFFFFF', roughness: 0.85 });
      palette = Array.isArray(townMats.walls) && townMats.walls.length > 0 ? townMats.walls : ['#EAE3D5', '#D6E0E8', '#E9D3BE'];
    } else if (type === 'trees') {
      geo = new THREE.DodecahedronGeometry(0.85, 0);
      mat = new THREE.MeshStandardMaterial({ color: item.color ?? townMats.foliage ?? '#5E8B63', roughness: 0.88 });
    } else if (type === 'rocks') {
      geo = new THREE.DodecahedronGeometry(0.65, 0);
      mat = new THREE.MeshStandardMaterial({ color: item.color ?? townMats.stone ?? '#546372', roughness: 0.92 });
    } else if (type === 'clouds') {
      geo = new THREE.IcosahedronGeometry(1.15, 1);
      mat = new THREE.MeshStandardMaterial({ color: item.color ?? '#F7F4EA', roughness: 0.95 });
    } else if (type === 'stars') {
      geo = new THREE.IcosahedronGeometry(0.11, 0);
      mat = new THREE.MeshBasicMaterial({ color: item.color ?? '#F7F4EA' });
    } else {
      // 'atoms' or generic spheres
      geo = new THREE.SphereGeometry(Number(item.size ?? 0.24), 16, 12);
      mat = new THREE.MeshStandardMaterial({
        color: item.color ?? '#92C2DC',
        roughness: 0.28,
        metalness: 0.35,
      });
    }

    const inst = repeatInstanced(
      geo,
      mat,
      count,
      (i, n, dummy, rng) => {
        const ang = (i / n) * Math.PI * 2 + (rng() - 0.5) * 0.45;
        const r =
          type === 'stars'
            ? innerClear + 32 + rng() * Math.max(12, radius)
            : innerClear + rng() * Math.max(1.5, radius - innerClear);
        const x = Math.cos(ang) * r;
        const z = Math.sin(ang) * r;
        if (type === 'buildings') {
          const w = 1.6 + rng() * 1.8;
          const d = 1.6 + rng() * 1.8;
          const h = 3.2 + rng() * 6.5;
          dummy.position.set(x, h * 0.5 - 0.05, z);
          dummy.scale.set(w, h, d);
          dummy.rotation.y = ang + rng() * 0.35;
        } else if (type === 'trees') {
          const s = 0.8 + rng() * 0.9;
          dummy.position.set(x, 1.15 * s, z);
          dummy.scale.set(s, s * 1.35, s);
        } else if (type === 'rocks') {
          const s = 0.55 + rng() * 0.9;
          dummy.position.set(x, 0.25 * s, z);
          dummy.scale.set(s * 1.3, s * 0.75, s);
          dummy.rotation.y = rng() * Math.PI * 2;
        } else if (type === 'clouds') {
          const y0 = yRange ? Number(yRange[0]) : 9;
          const y1 = yRange ? Number(yRange[1]) : 20;
          dummy.position.set(x, y0 + rng() * (y1 - y0), z);
          const s = 1.1 + rng() * 1.6;
          dummy.scale.set(s * 1.8, s * 0.65, s * 1.1);
        } else if (type === 'stars') {
          const theta = rng() * Math.PI * 2;
          const phi = Math.acos(2 * rng() - 1);
          const sr = 42 + rng() * 48;
          dummy.position.set(sr * Math.sin(phi) * Math.cos(theta), sr * Math.cos(phi), sr * Math.sin(phi) * Math.sin(theta));
          const s = 0.6 + rng() * 1.4;
          dummy.scale.setScalar(s);
        } else {
          const y0 = yRange ? Number(yRange[0]) : -1.5;
          const y1 = yRange ? Number(yRange[1]) : 5.0;
          dummy.position.set(x, y0 + rng() * (y1 - y0), z);
          const s = 0.75 + rng() * 0.55;
          dummy.scale.setScalar(s);
        }
      },
      {
        colorFn: palette ? (i) => palette[i % palette.length] : null,
        seed,
        castShadow: type !== 'stars' && type !== 'clouds',
        receiveShadow: type === 'buildings' || type === 'rocks',
      }
    );
    group.add(inst);
    disposables.push(geo, mat);
  }

  if (isPlainObject(layersCfg.anchors)) {
    for (const [k, pt] of Object.entries(layersCfg.anchors)) {
      if (Array.isArray(pt) && pt.length >= 3) {
        anchors[k] = new THREE.Vector3(Number(pt[0]) || 0, Number(pt[1]) || 0, Number(pt[2]) || 0);
      }
    }
  }

  return {
    group,
    anchors,
    background: layersCfg.background ?? bdPreset.bg,
    fog,
    dispose() {
      for (const d of disposables) d.dispose?.();
    },
  };
}

function createWorldCallout(spec, calloutPalette = {}) {
  const variant = String(spec.variant ?? 'card').toLowerCase();
  const title = String(spec.text ?? spec.title ?? '');
  const subtext = spec.subtext ? String(spec.subtext) : '';

  const cw = 512;
  const ch = subtext ? 224 : 168;
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, cw, ch);

  const bgCol = spec.bg ?? (variant === 'badge' ? calloutPalette.accent ?? '#E4C57D' : calloutPalette.bg ?? '#F7F4EA');
  const borderCol = spec.border ?? calloutPalette.border ?? '#363E52';
  const textCol = spec.color ?? calloutPalette.text ?? '#1D2A38';
  const subCol = spec.subColor ?? calloutPalette.subtext ?? '#4C5E72';

  if (variant !== 'ink' && variant !== 'diegetic') {
    const pad = 14;
    const rad = variant === 'badge' ? (ch - pad * 2) * 0.5 : 22;
    ctx.fillStyle = bgCol;
    ctx.strokeStyle = borderCol;
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.roundRect(pad, pad, cw - pad * 2, ch - pad * 2, rad);
    ctx.fill();
    ctx.stroke();
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const fontSize = Math.max(30, Math.min(58, Math.round(420 / Math.max(5, title.length * 0.58))));
  ctx.font = `700 ${fontSize}px "Segoe UI", Arial, sans-serif`;
  if (variant === 'ink' || variant === 'diegetic') {
    ctx.lineJoin = 'round';
    ctx.lineWidth = variant === 'diegetic' ? 9 : 10;
    ctx.strokeStyle = spec.stroke ?? (variant === 'diegetic' ? 'rgba(12, 18, 28, 0.85)' : borderCol);
    ctx.strokeText(title, cw * 0.5, subtext ? ch * 0.38 : ch * 0.5);
    ctx.fillStyle = spec.color ?? '#F7F4EA';
  } else {
    ctx.fillStyle = textCol;
  }
  ctx.fillText(title, cw * 0.5, subtext ? ch * 0.38 : ch * 0.5);

  if (subtext) {
    ctx.font = '600 28px "Segoe UI", Arial, sans-serif';
    if (variant === 'diegetic') {
      ctx.lineJoin = 'round';
      ctx.lineWidth = 6;
      ctx.strokeStyle = spec.stroke ?? 'rgba(12, 18, 28, 0.82)';
      ctx.strokeText(subtext, cw * 0.5, ch * 0.72);
    }
    ctx.fillStyle = variant === 'ink' || variant === 'diegetic' ? spec.subColor ?? '#D4DFE8' : subCol;
    ctx.fillText(subtext, cw * 0.5, ch * 0.72);
  }

  if (variant === 'diegetic' && spec.rule !== false) {
    ctx.strokeStyle = spec.ruleColor ?? spec.color ?? 'rgba(247, 244, 234, 0.65)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cw * 0.16, ch - 12);
    ctx.lineTo(cw * 0.84, ch - 12);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;

  const worldWidth = Number(spec.width ?? 2.2);
  const worldHeight = worldWidth * (ch / cw);
  const geo = new THREE.PlaneGeometry(worldWidth, worldHeight);
  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    depthTest: spec.depthTest !== false,
    depthWrite: false,
    fog: variant === 'diegetic' ? spec.fog !== false : spec.fog === true,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = spec.id ? `callout_${spec.id}` : 'callout';
  mesh.userData.billboard = true;
  mesh.userData.lintRole = spec.lintRole ?? 'callout';
  mesh.userData.faceCamera = (cam) => {
    mesh.quaternion.copy(cam.quaternion);
  };
  mesh.visible = false;

  return {
    spec,
    mesh,
    baseScale: Number(spec.scale ?? 1),
    dispose() {
      geo.dispose();
      mat.dispose();
      tex.dispose();
    },
  };
}

function buildWalkthroughShotsForWorld(anchors, duration = 4, worldName = undefined, prefix = 'wt') {
  const focus = resolvePoint(
    anchors.heroSpot ? 'heroSpot' : anchors.plazaCenter ? 'plazaCenter' : anchors.stationCenter ? 'stationCenter' : 'center',
    anchors,
    [0, 1.0, 0]
  );
  const eyeY = focus.y + 0.95;
  const target = [focus.x, eyeY, focus.z];
  const d = Math.max(2, Number(duration) || 4);
  const seg = d / 4;
  return [
    {
      id: `${prefix}_overview`,
      ...(worldName ? { world: worldName } : {}),
      start: 0,
      end: seg,
      holdStart: 0.1,
      holdEnd: 0.1,
      camStart: [focus.x - 4.5, focus.y + 6.5, focus.z + 10.5],
      camEnd: [focus.x + 2.0, focus.y + 5.8, focus.z + 10.0],
      targetStart: target,
      targetEnd: target,
    },
    {
      id: `${prefix}_side`,
      ...(worldName ? { world: worldName } : {}),
      start: seg,
      end: seg * 2,
      holdStart: 0.1,
      holdEnd: 0.1,
      camStart: [focus.x + 7.5, focus.y + 2.8, focus.z + 5.0],
      camEnd: [focus.x + 5.5, focus.y + 2.4, focus.z + 6.5],
      targetStart: target,
      targetEnd: target,
    },
    {
      id: `${prefix}_low`,
      ...(worldName ? { world: worldName } : {}),
      start: seg * 2,
      end: seg * 3,
      holdStart: 0.1,
      holdEnd: 0.1,
      camStart: [focus.x - 2.6, focus.y + 1.0, focus.z + 6.8],
      camEnd: [focus.x + 0.8, focus.y + 1.2, focus.z + 6.2],
      targetStart: [focus.x, eyeY + 0.4, focus.z],
      targetEnd: [focus.x, eyeY + 0.4, focus.z],
    },
    {
      id: `${prefix}_closeup`,
      ...(worldName ? { world: worldName } : {}),
      start: seg * 3,
      end: d,
      holdStart: 0.1,
      holdEnd: 0.1,
      camStart: [focus.x - 0.6, eyeY + 0.35, focus.z + 4.4],
      camEnd: [focus.x + 0.5, eyeY + 0.3, focus.z + 3.8],
      targetStart: target,
      targetEnd: target,
    },
  ];
}

function buildWalkthroughShots(worldEntries, totalDuration = 4, targetWorld = null) {
  const entries = targetWorld && worldEntries[targetWorld]
    ? [[targetWorld, worldEntries[targetWorld]]]
    : Object.entries(worldEntries);
  if (entries.length === 0) {
    return buildWalkthroughShotsForWorld({}, totalDuration);
  }
  const perWorld = Math.max(2, (Number(totalDuration) || 4 * entries.length) / entries.length);
  const out = [];
  let offset = 0;
  for (const [wName, entry] of entries) {
    const shots = buildWalkthroughShotsForWorld(entry.anchors ?? {}, perWorld, wName, `wt_${wName}`);
    for (const s of shots) {
      out.push({
        ...s,
        start: s.start + offset,
        end: s.end + offset,
      });
    }
    offset += perWorld;
  }
  return out;
}

export async function bootEpisode({ episodeUrl, customUrl, canvas } = {}) {
  const params = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams();
  const rawEpisodeUrl = episodeUrl ?? params.get('episode');
  if (!rawEpisodeUrl) {
    throw new Error('bootEpisode requires episodeUrl or ?episode=<path> query parameter.');
  }

  const baseHref = typeof location !== 'undefined' ? location.href : 'http://127.0.0.1/';
  const resolvedEpisodeUrl = new URL(rawEpisodeUrl, baseHref).href;
  const epRes = await fetch(resolvedEpisodeUrl);
  if (!epRes.ok) {
    throw new Error(`Failed to load episode (${epRes.status}): ${resolvedEpisodeUrl}`);
  }
  const rawEpisode = await epRes.json();
  const episode = normalizeEpisodeTimeline(rawEpisode);

  // Optional preset style pack (legacy / custom JSON path only)
  let styleObj = {};
  if (typeof episode.style === 'string' && episode.style.trim()) {
    const rawStyle = episode.style.trim();
    const styleUrl =
      rawStyle.includes('/') || rawStyle.endsWith('.json')
        ? new URL(rawStyle, resolvedEpisodeUrl).href
        : new URL(`/style-library/${rawStyle}.json`, baseHref).href;
    const styleRes = await fetch(styleUrl);
    if (styleRes.ok) {
      styleObj = await styleRes.json();
    } else if (rawStyle.includes('/') || rawStyle.endsWith('.json')) {
      throw new Error(`Failed to load style "${rawStyle}" (${styleRes.status}): ${styleUrl}`);
    }
  }

  let tokensUrlArg;
  let inlineTokens = {};
  if (typeof episode.tokens === 'string' && episode.tokens.trim()) {
    tokensUrlArg = new URL(episode.tokens, resolvedEpisodeUrl).href;
  } else if (isPlainObject(episode.tokens)) {
    inlineTokens = episode.tokens;
  }

  const rawCustomUrl = customUrl ?? params.get('custom') ?? episode.custom ?? null;
  const resolvedCustomUrl = rawCustomUrl ? new URL(rawCustomUrl, resolvedEpisodeUrl).href : null;
  const walkthroughMode = params.get('mode') === 'walkthrough';
  const walkthroughWorld = params.get('world') || null;

  const app = await bootThreeApp({
    tokensUrl: tokensUrlArg,
    timelineUrl: resolvedEpisodeUrl,
    canvas,
    buildScene: async ({ THREE: _T, renderer, scene, camera, tokens, timeline, width, height }) => {
      timeline.duration = episode.duration;
      timeline.shots = episode.shots;
      const baseTokens = deepMerge(styleObj.tokens ?? {}, tokens);
      const mergedTokens = deepMerge(deepMerge(baseTokens, inlineTokens), episode.tokensOverride);
      Object.assign(tokens, mergedTokens);

      applyRendererTokens(renderer, scene, tokens);
      const envCfg = isPlainObject(episode.environment) ? episode.environment : {};
      if (envCfg.hdri && tokens?.postprocess?.tone_mapping === undefined && tokens?.postprocess?.toneMapping === undefined) {
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
      }
      if (envCfg.exposure !== undefined) {
        renderer.toneMappingExposure = Number(envCfg.exposure);
      }
      if (tokens?.camera?.fov && camera.isPerspectiveCamera) {
        camera.fov = Number(tokens.camera.fov);
        camera.updateProjectionMatrix();
      }
      const defaultFov = camera.isPerspectiveCamera ? camera.fov : 45;
      const rootBackground = episode.background ?? styleObj.background ?? null;
      const rootFog = scene.fog ?? null;
      if (!scene.background && rootBackground) {
        scene.background = new THREE.Color(rootBackground);
        renderer.setClearColor(rootBackground, 1);
      }

      // 1. Lighting & HDRI / procedural IBL
      const lightCfg = deepMerge(styleObj.lighting ?? {}, episode.lighting ?? {});
      const hemi = new THREE.HemisphereLight(
        lightCfg.sky ?? '#e8f1fb',
        lightCfg.ground ?? '#8a7f72',
        Number(lightCfg.hemiIntensity ?? (envCfg.hdri ? 0.35 : 0.95))
      );
      scene.add(hemi);

      const sun = new THREE.DirectionalLight(
        lightCfg.sunColor ?? '#fff7e8',
        Number(lightCfg.sunIntensity ?? 1.85)
      );
      const sunPos = Array.isArray(lightCfg.sunPosition) ? lightCfg.sunPosition : [9, 15, 11];
      sun.position.set(Number(sunPos[0]) || 9, Number(sunPos[1]) || 15, Number(sunPos[2]) || 11);
      if (lightCfg.shadows !== false) {
        renderer.shadowMap.enabled = true;
        sun.castShadow = true;
        sun.shadow.mapSize.set(2048, 2048);
        const span = Number(lightCfg.shadowSpan ?? 18);
        sun.shadow.camera.left = -span;
        sun.shadow.camera.right = span;
        sun.shadow.camera.top = span;
        sun.shadow.camera.bottom = -span;
        sun.shadow.camera.near = 0.5;
        sun.shadow.camera.far = 65;
        sun.shadow.bias = -0.0006;
      }
      scene.add(sun);

      let envHandle = null;
      if (envCfg.hdri) {
        envHandle = await loadHDRI(envCfg.hdri, renderer, {
          scene,
          baseUrl: resolvedEpisodeUrl,
          asBackground: envCfg.asBackground === true,
          backgroundBlurriness: Number(envCfg.backgroundBlurriness ?? 0),
          backgroundIntensity: Number(envCfg.backgroundIntensity ?? 1),
          environmentIntensity: Number(envCfg.environmentIntensity ?? 1),
        });
      } else if (lightCfg.ibl !== false) {
        const iblOpts = isPlainObject(lightCfg.ibl) ? lightCfg.ibl : {};
        envHandle = createProceduralEnv(renderer, iblOpts);
        scene.environment = envHandle.envMap;
      }

      // 2. Worlds (supports multi-world `episode.worlds` or single `episode.world`)
      const styleWorldMats = deepMerge(styleObj.worldMaterials ?? {}, episode.worldMaterials ?? {});
      const rawWorlds =
        isPlainObject(episode.worlds) && Object.keys(episode.worlds).length > 0
          ? episode.worlds
          : { default: episode.world ?? {} };

      const worldEntries = {};
      const anchors = {};
      let firstWorldName = null;

      for (const [wName, wCfgRaw] of Object.entries(rawWorlds)) {
        if (!firstWorldName) firstWorldName = wName;
        const wCfg = wCfgRaw ?? {};
        let built = null;
        if (isPlainObject(wCfg.layers)) {
          built = buildLayeredWorld(wCfg.layers, styleWorldMats);
        } else {
          const kitKey = String(wCfg.kit ?? 'none').toLowerCase();
          const worldBuilder = WORLD_BUILDERS[kitKey] ?? null;
          if (worldBuilder) {
            const kitOptions = deepMerge(
              { materials: styleWorldMats[kitKey] ?? {} },
              wCfg.options ?? {}
            );
            built = worldBuilder(kitOptions);
          }
        }
        const group = built?.group ?? new THREE.Group();
        group.name = `world_${wName}`;
        group.visible = false;
        scene.add(group);

        const wAnchors = { ...(built?.anchors ?? {}) };
        for (const [aKey, aVal] of Object.entries(wAnchors)) {
          anchors[`${wName}.${aKey}`] = aVal;
          if (!(aKey in anchors)) {
            anchors[aKey] = aVal;
          }
        }

        let wFog = built?.fog ?? null;
        if (isPlainObject(wCfg.fog)) {
          wFog = new THREE.Fog(
            wCfg.fog.color ?? rootBackground ?? '#88a5b8',
            Number(wCfg.fog.near ?? 25),
            Number(wCfg.fog.far ?? 120)
          );
        }

        worldEntries[wName] = {
          name: wName,
          built,
          group,
          anchors: wAnchors,
          background: wCfg.background ?? built?.background ?? rootBackground,
          fog: wFog,
        };
      }

      const firstEntry = firstWorldName ? worldEntries[firstWorldName] : null;
      const world = firstEntry?.built ?? null;
      let activeWorldName = null;
      const activeAnchors = { ...anchors };

      function setActiveWorld(nextName) {
        const targetName = worldEntries[nextName] ? nextName : firstWorldName;
        if (!targetName || activeWorldName === targetName) return;
        activeWorldName = targetName;
        const entry = worldEntries[targetName];
        for (const [name, item] of Object.entries(worldEntries)) {
          item.group.visible = name === targetName;
        }
        for (const key of Object.keys(activeAnchors)) delete activeAnchors[key];
        Object.assign(activeAnchors, anchors, entry.anchors ?? {});

        if (entry.background) {
          scene.background = new THREE.Color(entry.background);
          renderer.setClearColor(entry.background, 1);
        } else if (envCfg.asBackground === true && envHandle?.envMap) {
          scene.background = envHandle.envMap;
        } else {
          scene.background = null;
        }
        scene.fog = entry.fog ?? rootFog ?? null;
        renderer.shadowMap.needsUpdate = true;
      }

      const initialShotWorld = Array.isArray(episode.shots) ? episode.shots[0]?.world : null;
      setActiveWorld(initialShotWorld || firstWorldName);

      // 3. Actors
      const actors = {};
      const actorSpecs = Array.isArray(episode.actors) ? episode.actors : [];
      for (const spec of actorSpecs) {
        if (!spec || !spec.id) continue;
        const isHero = spec.role === 'hero' || spec.isHero === true || spec.lintRole === 'hero';
        const rig = createActorRig({
          lintRole: spec.lintRole ?? (isHero ? 'hero' : 'prop'),
          ...(spec.options ?? {}),
        });
        if (isHero) {
          rig.root.userData.isHero = true;
          rig.root.userData.lintRole = 'hero';
        }
        const actorAnchors = spec.world && worldEntries[spec.world]?.anchors
          ? { ...anchors, ...worldEntries[spec.world].anchors }
          : anchors;
        const pos = resolvePoint(
          { anchor: spec.anchor, offset: spec.offset },
          actorAnchors,
          Array.isArray(spec.position) ? spec.position : [0, 0, 0]
        );
        if (Array.isArray(spec.position) && !spec.anchor) {
          pos.set(Number(spec.position[0]) || 0, Number(spec.position[1]) || 0, Number(spec.position[2]) || 0);
        }
        rig.root.position.copy(pos);
        if (spec.scale !== undefined) {
          const sc = Number(spec.scale) || 1;
          rig.root.scale.setScalar(sc);
        }
        if (spec.facing === 1 || spec.facing === -1) {
          rig.setFacing(spec.facing);
        }
        if (spec.rotationY !== undefined) {
          rig.root.rotation.y = Number(spec.rotationY) || 0;
        }
        if (spec.outfit) {
          rig.setOutfit(spec.outfit);
        }
        if (spec.expression) {
          rig.setExpression(spec.expression);
        }
        if (spec.world && spec.world !== activeWorldName) {
          rig.root.visible = false;
        }
        scene.add(rig.root);
        actors[spec.id] = rig;
      }

      // 3.2 External GLB / glTF Models
      const models = {};
      const modelSpecs = Array.isArray(episode.models) ? episode.models : [];
      for (const spec of modelSpecs) {
        if (!spec || !spec.id || !spec.src) continue;
        const loaded = await loadGLB(spec.src, {
          baseUrl: resolvedEpisodeUrl,
          targetHeight: spec.targetHeight ?? null,
          targetWidth: spec.targetWidth ?? null,
          scale: spec.scale ?? 1,
          groundY: spec.groundY === undefined ? 0 : spec.groundY,
          centerXZ: spec.centerXZ !== false,
          rotateY: spec.rotateY ?? 0,
          castShadow: spec.castShadow !== false,
          receiveShadow: spec.receiveShadow !== false,
          materialOverrides: spec.materialOverrides ?? null,
          name: spec.id,
        });
        const isHeroModel = spec.role === 'hero' || spec.isHero === true || spec.lintRole === 'hero';
        loaded.root.userData.lintRole = spec.lintRole ?? (isHeroModel ? 'hero' : 'prop');
        if (isHeroModel) {
          loaded.root.userData.isHero = true;
        }
        const modelAnchors = spec.world && worldEntries[spec.world]?.anchors
          ? { ...anchors, ...worldEntries[spec.world].anchors }
          : anchors;
        const mPos = resolvePoint(
          { anchor: spec.anchor, offset: spec.offset },
          modelAnchors,
          Array.isArray(spec.position) ? spec.position : [0, 0, 0]
        );
        if (Array.isArray(spec.position) && !spec.anchor) {
          mPos.set(Number(spec.position[0]) || 0, Number(spec.position[1]) || 0, Number(spec.position[2]) || 0);
        }
        loaded.root.position.copy(mPos);
        if (Array.isArray(spec.rotation) && spec.rotation.length >= 3) {
          loaded.root.rotation.set(
            Number(spec.rotation[0]) || 0,
            Number(spec.rotation[1]) || 0,
            Number(spec.rotation[2]) || 0
          );
        } else if (spec.rotationY !== undefined) {
          loaded.root.rotation.y = Number(spec.rotationY) || 0;
        }
        if (spec.visible === false) {
          loaded.root.visible = false;
        }
        const targetParent = spec.world && worldEntries[spec.world]?.group ? worldEntries[spec.world].group : scene;
        targetParent.add(loaded.root);
        models[spec.id] = loaded;
      }

      // 3.5 Declarative 3D World-Space Callouts
      const calloutItems = [];
      const calloutSpecs = Array.isArray(episode.callouts) ? episode.callouts : [];
      for (const cSpec of calloutSpecs) {
        if (!cSpec || !(cSpec.text ?? cSpec.title)) continue;
        const cItem = createWorldCallout(cSpec, styleWorldMats.callout ?? {});
        scene.add(cItem.mesh);
        calloutItems.push(cItem);
      }

      // 4. Optional custom.js escape hatch
      let customCtrl = null;
      if (resolvedCustomUrl) {
        const customMod = await import(resolvedCustomUrl);
        if (typeof customMod.setup === 'function') {
          customCtrl = await customMod.setup({
            THREE,
            renderer,
            scene,
            camera,
            tokens,
            episode,
            world,
            worlds: worldEntries,
            anchors: activeAnchors,
            actors,
            models,
            width,
            height,
            assetLoader: { loadHDRI, loadGLB, loadPBRMaterial },
            cameraUtils: { aimAtScreenPoint, evaluateShotTime },
          });
        }
      }

      // 5. Shot list (film or walkthrough)
      const activeShots = walkthroughMode
        ? buildWalkthroughShots(worldEntries, episode.duration ?? timeline.duration ?? 4, walkthroughWorld)
        : Array.isArray(episode.shots)
          ? episode.shots
          : [];
      if (walkthroughMode) {
        timeline.shots = activeShots;
      }

      const pointCtx = { actors, models, scene };
      const camPos = new THREE.Vector3();
      const camTarget = new THREE.Vector3();
      const endPos = new THREE.Vector3();
      const endTarget = new THREE.Vector3();
      const followPos = new THREE.Vector3();
      const lookVec = new THREE.Vector3();
      const anchorWorldPt = new THREE.Vector3();
      const calloutPos = new THREE.Vector3();

      function samplePathOrPair(pathSpecs, startSpec, endSpec, fallback, u, out) {
        if (Array.isArray(pathSpecs) && pathSpecs.length >= 2) {
          const pts = pathSpecs.map((p) => resolvePoint(p, activeAnchors, fallback, pointCtx));
          if (pts.length >= 3) {
            return new THREE.CatmullRomCurve3(pts, false, 'centripetal', 0.4).getPoint(u, out);
          }
          return out.copy(pts[0]).lerp(pts[1], u);
        }
        out.copy(resolvePoint(startSpec, activeAnchors, fallback, pointCtx));
        endPos.copy(resolvePoint(endSpec ?? startSpec, activeAnchors, [out.x, out.y, out.z], pointCtx));
        return out.lerp(endPos, u);
      }

      function applyShotCamera(shot, u) {
        if (!shot) return;

        samplePathOrPair(shot.camPath, shot.camStart, shot.camEnd, [0, 2.2, 8], u, camPos);
        if (Array.isArray(shot.targetPath) && shot.targetPath.length >= 2) {
          const tPts = shot.targetPath.map((p) => resolvePoint(p, activeAnchors, [0, 1.0, 0], pointCtx));
          if (tPts.length >= 3) {
            new THREE.CatmullRomCurve3(tPts, false, 'centripetal', 0.4).getPoint(u, camTarget);
          } else {
            camTarget.copy(tPts[0]).lerp(tPts[1], u);
          }
        } else {
          camTarget.copy(resolvePoint(shot.targetStart, activeAnchors, [0, 1.0, 0], pointCtx));
          endTarget.copy(
            resolvePoint(shot.targetEnd ?? shot.targetStart, activeAnchors, [camTarget.x, camTarget.y, camTarget.z], pointCtx)
          );
          camTarget.lerp(endTarget, u);
        }

        const follow = resolveFollowObject(shot.follow, { anchors: activeAnchors, actors, models, scene });
        if (follow?.object) {
          follow.object.updateWorldMatrix(true, false);
          if (follow.space === 'local') {
            follow.object.localToWorld(camPos);
            follow.object.localToWorld(camTarget);
          } else {
            follow.object.getWorldPosition(followPos);
            camPos.add(followPos);
            camTarget.add(followPos);
          }
        }

        if (camera.isPerspectiveCamera) {
          const f0 = Number(shot.fovStart ?? shot.fov ?? defaultFov);
          const f1 = Number(shot.fovEnd ?? shot.fov ?? f0);
          const fov = f0 + (f1 - f0) * u;
          if (Number.isFinite(fov) && Math.abs(camera.fov - fov) > 1e-4) {
            camera.fov = fov;
            camera.updateProjectionMatrix();
          }
        }

        const r0 = Number(shot.riseStart ?? shot.rise ?? 0);
        const r1 = Number(shot.riseEnd ?? shot.rise ?? r0);
        const rise = r0 + (r1 - r0) * u;
        if (Math.abs(rise) > 1e-5 || Array.isArray(shot.screenAnchor)) {
          camera.setViewOffset(width, height, 0, height * rise, width, height);
        } else if (camera.view?.enabled) {
          camera.clearViewOffset();
        }

        camera.up.set(0, 1, 0);
        camera.position.copy(camPos);
        camera.lookAt(camTarget);
        if (Number.isFinite(shot.roll) && shot.roll !== 0) {
          camera.rotateZ(Number(shot.roll));
        }
        camera.updateProjectionMatrix();
        camera.updateMatrixWorld(true);

        if (Array.isArray(shot.screenAnchor) && shot.screenAnchor.length >= 2) {
          if (shot.screenAnchorTarget !== undefined && shot.screenAnchorTarget !== null) {
            anchorWorldPt.copy(resolvePoint(shot.screenAnchorTarget, activeAnchors, [camTarget.x, camTarget.y, camTarget.z], pointCtx));
          } else {
            anchorWorldPt.copy(camTarget);
          }
          let weight = 1;
          if (typeof shot.screenAnchorWeight === 'number' && Number.isFinite(shot.screenAnchorWeight)) {
            weight = shot.screenAnchorWeight;
          } else if (isPlainObject(shot.screenAnchorWeight)) {
            const w0 = Number(shot.screenAnchorWeight.start ?? 1);
            const w1 = Number(shot.screenAnchorWeight.end ?? w0);
            weight = w0 + (w1 - w0) * u;
          }
          aimAtScreenPoint(camera, anchorWorldPt, shot.screenAnchor, weight, width, height);
        }
      }

      const shakeTarget = new THREE.Vector3();
      function applyCameraShake(shot, localT) {
        const cfg = shot?.shake;
        if (!cfg) return;
        const opts = typeof cfg === 'number' ? { intensity: cfg } : cfg;
        const intensity = Number(opts?.intensity ?? 0);
        const at = Number(opts?.at ?? 0) || 0;
        if (!Number.isFinite(intensity) || intensity <= 0 || localT < at) return;
        const freq = Number(opts?.freq ?? 28) || 28;
        const decay = Number(opts?.decay ?? 3.5);
        const dt = Math.max(0, localT - at);
        const env = intensity * Math.exp(-Math.max(0, decay) * dt);
        if (env < 1e-5) return;
        const phase = dt * freq;
        const ox = Math.sin(phase * 1.0) * env;
        const oy = Math.cos(phase * 1.37) * env * 0.75;
        const oz = Math.sin(phase * 0.73) * env * 0.45;
        camera.position.x += ox;
        camera.position.y += oy;
        camera.position.z += oz;
        shakeTarget.copy(camTarget);
        shakeTarget.x += ox * 0.45;
        shakeTarget.y += oy * 0.45;
        shakeTarget.z += oz * 0.25;
        camera.lookAt(shakeTarget);
        if (Number.isFinite(shot.roll) && shot.roll !== 0) {
          camera.rotateZ(Number(shot.roll));
        }
        camera.updateMatrixWorld(true);
      }

      let lastCustomMeta = null;

      return {
        update(qt, meta) {
          const shot =
            activeShots.find((s) => qt < Number(s.end ?? 0)) ??
            activeShots[activeShots.length - 1] ??
            null;

          if (shot?.world && worldEntries[shot.world]) {
            setActiveWorld(shot.world);
          } else if (!shot?.world && activeWorldName !== firstWorldName) {
            setActiveWorld(firstWorldName);
          }

          let u = 0;
          if (shot) {
            const sStart = Number(shot.start ?? 0);
            const sEnd = Math.max(sStart + 0.001, Number(shot.end ?? sStart + 1));
            const holdStart = Math.max(0, Number(shot.holdStart ?? 0));
            const holdEnd = Math.max(0, Number(shot.holdEnd ?? 0));
            const moveSpan = Math.max(0.001, sEnd - sStart - holdStart - holdEnd);
            const rawU = Math.max(0, Math.min(1, (qt - (sStart + holdStart)) / moveSpan));
            u = easeProgress(rawU, shot.ease);
          }

          const localT = shot ? Math.max(0, qt - Number(shot.start ?? 0)) : qt;
          const timeEval = shot
            ? evaluateShotTime(shot, localT)
            : { actionLocalT: localT, actionGlobalT: qt, isHitStop: false };

          applyShotCamera(shot, u);
          applyCameraShake(shot, localT);
          if (typeof window !== 'undefined' && window.__codeVideo) {
            window.__codeVideo.camTarget = [
              Number(camTarget.x.toFixed(3)),
              Number(camTarget.y.toFixed(3)),
              Number(camTarget.z.toFixed(3)),
            ];
          }

          // Update actors (scoped to active world when `spec.world` is set)
          for (const spec of actorSpecs) {
            const rig = actors[spec.id];
            if (!rig) continue;
            const inWorld = !spec.world || spec.world === activeWorldName;
            const explicitVis = shot?.actorVisible?.[spec.id];
            rig.root.visible = inWorld && explicitVis !== false;
            if (!rig.root.visible) continue;

            const shotPose = shot?.actorPoses?.[spec.id];
            if (shotPose !== false) {
              const poseCfg = isPlainObject(shotPose)
                ? shotPose
                : typeof shotPose === 'string'
                  ? { pose: shotPose }
                  : typeof spec.defaultPose === 'string'
                    ? { pose: spec.defaultPose }
                    : isPlainObject(spec.defaultPose)
                      ? spec.defaultPose
                      : { pose: 'idle' };
              rig.setPose(
                poseCfg.pose ?? 'idle',
                poseCfg.globalTime ? timeEval.actionGlobalT : timeEval.actionLocalT,
                poseCfg.opts ?? {}
              );
              if (poseCfg.expression) {
                rig.setExpression(poseCfg.expression);
              }
            }
            const lookSpec = shot?.actorLookAt?.[spec.id];
            if (lookSpec === 'camera') {
              rig.setGaze(0, 0);
            } else if (lookSpec) {
              lookVec.copy(resolvePoint(lookSpec, activeAnchors, [0, 1, 0], pointCtx));
              rig.lookAtWorld(lookVec, camera);
            }
          }

          // Update external GLB/glTF models (visibility + deterministic skeletal animation)
          for (const spec of modelSpecs) {
            const loaded = models[spec.id];
            if (!loaded) continue;
            const inWorld = !spec.world || spec.world === activeWorldName;
            const explicitVis = shot?.modelVisible?.[spec.id];
            loaded.root.visible = inWorld && explicitVis !== false && spec.visible !== false;
            if (!loaded.root.visible) continue;

            const animCfg = shot?.modelAnim?.[spec.id] ?? spec.animation;
            if (animCfg && loaded.mixer) {
              const animObj = isPlainObject(animCfg) ? animCfg : { clip: animCfg };
              const tBase = animObj.globalTime ? timeEval.actionGlobalT : timeEval.actionLocalT;
              loaded.setAnimationTime(animObj.clip ?? 0, tBase + (Number(animObj.offset) || 0), {
                loop: animObj.loop !== false,
                timeScale: Number(animObj.speed ?? 1),
              });
            }
          }

          let customRan = false;
          const customMeta = {
            ...meta,
            shot,
            activeWorld: activeWorldName,
            localT,
            actionLocalT: timeEval.actionLocalT,
            actionGlobalT: timeEval.actionGlobalT,
            isHitStop: timeEval.isHitStop,
          };
          lastCustomMeta = customMeta;
          if (typeof customCtrl === 'function') {
            customCtrl(timeEval.actionGlobalT, customMeta);
            customRan = true;
          } else if (customCtrl && typeof customCtrl.update === 'function') {
            customCtrl.update(timeEval.actionGlobalT, customMeta);
            customRan = true;
          }

          if (customRan && shot && (shot.follow || shot.screenAnchor)) {
            applyShotCamera(shot, u);
            applyCameraShake(shot, localT);
            if (typeof window !== 'undefined' && window.__codeVideo) {
              window.__codeVideo.camTarget = [
                Number(camTarget.x.toFixed(3)),
                Number(camTarget.y.toFixed(3)),
                Number(camTarget.z.toFixed(3)),
              ];
            }
          }

          // Update declarative 3D callouts
          for (const item of calloutItems) {
            const cSpec = item.spec;
            const wMatch = !cSpec.world || cSpec.world === activeWorldName;
            const sMatch =
              (!cSpec.shot || cSpec.shot === shot?.id) &&
              (!Array.isArray(cSpec.shots) || (shot && cSpec.shots.includes(shot.id)));
            const cStart = Number(cSpec.start ?? 0);
            const cEnd = cSpec.end === undefined ? Infinity : Number(cSpec.end);
            const tMatch = qt >= cStart && qt <= cEnd;
            if (!wMatch || !sMatch || !tMatch) {
              item.mesh.visible = false;
              continue;
            }
            item.mesh.visible = true;
            const transDur = Number(cSpec.fadeDuration ?? 0.22);
            const fadeIn = transDur > 0 ? Math.max(0, Math.min(1, (qt - cStart) / transDur)) : 1;
            const fadeOut =
              Number.isFinite(cEnd) && transDur > 0 ? Math.max(0, Math.min(1, (cEnd - qt) / transDur)) : 1;
            const eIn = 1 - Math.pow(1 - fadeIn, 3);
            const eOut = 1 - Math.pow(1 - fadeOut, 3);
            const animScale = Math.max(0.001, eIn * eOut);
            item.mesh.scale.setScalar(item.baseScale * animScale);

            const posSpec = cSpec.attach
              ? { anchor: cSpec.attach, offset: cSpec.offset }
              : cSpec.position ?? { anchor: cSpec.anchor, offset: cSpec.offset };
            calloutPos.copy(resolvePoint(posSpec, activeAnchors, [0, 2.0, 0], pointCtx));
            item.mesh.position.copy(calloutPos);
          }
        },
        ...(customCtrl && typeof customCtrl.render === 'function'
          ? {
              render(qt, meta) {
                customCtrl.render(lastCustomMeta?.actionGlobalT ?? qt, lastCustomMeta ?? meta);
              },
            }
          : {}),
        dispose() {
          customCtrl?.dispose?.();
          for (const rig of Object.values(actors)) rig.dispose();
          for (const mdl of Object.values(models)) mdl.dispose();
          for (const item of calloutItems) item.dispose();
          for (const entry of Object.values(worldEntries)) entry.built?.dispose?.();
          envHandle?.dispose?.();
        },
      };
    },
  });
  if (typeof window !== 'undefined' && window.__codeVideo) {
    window.__codeVideo.episode = episode;
  }
  return app;
}
