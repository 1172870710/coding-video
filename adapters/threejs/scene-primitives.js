import * as THREE from 'three';

function mulberry32(seed) {
  let a = (seed >>> 0) || 1;
  return function next() {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2D(ix, iy, seed) {
  let h = (ix * 374761393 + iy * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function smoothstep01(t) {
  return t * t * (3 - 2 * t);
}

function periodicNoise2D(u, v, periodX, periodY, seed) {
  const px = Math.max(1, Math.round(periodX));
  const py = Math.max(1, Math.round(periodY));
  const x = ((u * px) % px + px) % px;
  const y = ((v * py) % py + py) % py;
  const x0 = Math.floor(x) % px;
  const y0 = Math.floor(y) % py;
  const x1 = (x0 + 1) % px;
  const y1 = (y0 + 1) % py;
  const fx = smoothstep01(x - Math.floor(x));
  const fy = smoothstep01(y - Math.floor(y));
  const v00 = hash2D(x0, y0, seed);
  const v10 = hash2D(x1, y0, seed);
  const v01 = hash2D(x0, y1, seed);
  const v11 = hash2D(x1, y1, seed);
  const vx0 = v00 + (v10 - v00) * fx;
  const vx1 = v01 + (v11 - v01) * fx;
  return vx0 + (vx1 - vx0) * fy;
}

function periodicFBM(u, v, baseScale, octaves, seed) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let freq = Math.max(1, Math.round(baseScale));
  for (let o = 0; o < octaves; o++) {
    sum += amp * periodicNoise2D(u, v, freq, freq, seed + o * 101);
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return norm > 0 ? sum / norm : 0.5;
}

function toVec2Array(points) {
  return points.map((p) => {
    if (p instanceof THREE.Vector2) return p.clone();
    if (Array.isArray(p)) return new THREE.Vector2(p[0], p[1]);
    return new THREE.Vector2(p.x, p.y);
  });
}

function defaultMaterial() {
  return new THREE.MeshStandardMaterial({ color: 0xd9d4ca, roughness: 0.78, metalness: 0.04 });
}

function clamp01(v) {
  return v < 0 ? 0 : (v > 1 ? 1 : v);
}

/**
 * Extrude a 2D polygon / contour (with optional holes & bevel) into a Three.js Mesh.
 */
export function extrudeShape(points2D, depth = 0.5, {
  bevel = true,
  bevelThickness = 0.02,
  bevelSize = 0.02,
  bevelSegments = 2,
  curveSegments = 12,
  holes = [],
  centerZ = true,
  ground = false,
  material = null,
  castShadow = true,
  receiveShadow = true,
} = {}) {
  const outer = toVec2Array(points2D);
  const shape = new THREE.Shape(outer);
  for (const holePts of holes) {
    if (Array.isArray(holePts) && holePts.length >= 3) {
      shape.holes.push(new THREE.Path(toVec2Array(holePts)));
    }
  }

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: Boolean(bevel),
    bevelThickness: bevel ? bevelThickness : 0,
    bevelSize: bevel ? bevelSize : 0,
    bevelSegments: bevel ? bevelSegments : 1,
    curveSegments,
  });

  geo.computeBoundingBox();
  const box = geo.boundingBox;
  const dz = centerZ ? -(box.min.z + box.max.z) * 0.5 : 0;
  const dy = ground ? -box.min.y : 0;
  if (dz !== 0 || dy !== 0) {
    geo.translate(0, dy, dz);
  }
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();

  const mesh = new THREE.Mesh(geo, material || defaultMaterial());
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
  return mesh;
}

/**
 * Build a multi-step staircase Group ascending along +Y and +Z from local origin (min y = 0).
 */
export function createStaircase({
  steps = 6,
  width = 1.6,
  rise = 0.16,
  run = 0.28,
  solid = true,
  imperfection = 0,
  seed = 1,
  material = null,
  castShadow = true,
  receiveShadow = true,
} = {}) {
  const group = new THREE.Group();
  const mat = material || defaultMaterial();
  const rng = mulberry32(seed);
  const imp = Math.max(0, imperfection);
  const treadThickness = Math.min(rise * 0.5, 0.08);

  for (let i = 0; i < steps; i++) {
    const jHeight = (rng() - 0.5) * rise * 0.12 * imp;
    const jWidth = (rng() - 0.5) * 0.015 * imp;
    const jYaw = (rng() - 0.5) * 0.025 * imp;
    const jPitch = (rng() - 0.5) * 0.02 * imp;
    const jX = (rng() - 0.5) * 0.012 * imp;

    const topY = Math.max(0.02, (i + 1) * rise + jHeight);
    const stepH = solid ? topY : treadThickness;
    const geo = new THREE.BoxGeometry(Math.max(0.05, width + jWidth), stepH, run);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(
      jX,
      solid ? stepH * 0.5 : topY - treadThickness * 0.5,
      i * run + run * 0.5
    );
    mesh.rotation.set(jPitch, jYaw, 0);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    group.add(mesh);
  }

  group.userData.stepCount = steps;
  group.userData.totalHeight = steps * rise;
  group.userData.totalRun = steps * run;
  return group;
}

/**
 * Revolve a 2D [radius, y] profile around the Y axis to create a LatheGeometry Mesh.
 */
export function latheProfile(points2D, {
  segments = 24,
  phiStart = 0,
  phiLength = Math.PI * 2,
  ground = true,
  material = null,
  castShadow = true,
  receiveShadow = true,
} = {}) {
  const profile = points2D.map((p) => {
    const x = Array.isArray(p) ? p[0] : p.x;
    const y = Array.isArray(p) ? p[1] : p.y;
    return new THREE.Vector2(Math.max(0, x), y);
  });

  const geo = new THREE.LatheGeometry(profile, segments, phiStart, phiLength);
  geo.computeBoundingBox();
  if (ground && geo.boundingBox) {
    geo.translate(0, -geo.boundingBox.min.y, 0);
  }
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();

  const mesh = new THREE.Mesh(geo, material || defaultMaterial());
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
  return mesh;
}

/**
 * Populate an InstancedMesh deterministically with optional micro-imperfection and per-instance colors.
 */
export function repeatInstanced(geometry, material, count, matrixFn, {
  colorFn = null,
  imperfection = 0,
  seed = 1,
  castShadow = true,
  receiveShadow = true,
} = {}) {
  const mat = material || defaultMaterial();
  const instanced = new THREE.InstancedMesh(geometry, mat, count);
  const dummy = new THREE.Object3D();
  const rng = mulberry32(seed);
  const imp = Math.max(0, imperfection);

  for (let i = 0; i < count; i++) {
    dummy.position.set(0, 0, 0);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);

    const ret = matrixFn ? matrixFn(i, count, dummy, rng) : null;
    if (ret instanceof THREE.Matrix4) {
      dummy.matrix.copy(ret);
      dummy.matrix.decompose(dummy.position, dummy.quaternion, dummy.scale);
    }

    if (imp > 0) {
      dummy.rotation.y += (rng() - 0.5) * 0.06 * imp;
      dummy.rotation.x += (rng() - 0.5) * 0.025 * imp;
      dummy.rotation.z += (rng() - 0.5) * 0.025 * imp;
      const s = 1 + (rng() - 0.5) * 0.04 * imp;
      dummy.scale.multiplyScalar(s);
    }

    dummy.updateMatrix();
    instanced.setMatrixAt(i, dummy.matrix);

    if (colorFn) {
      const col = colorFn(i, count, rng);
      if (col !== undefined && col !== null) {
        instanced.setColorAt(i, col instanceof THREE.Color ? col : new THREE.Color(col));
      }
    }
  }

  instanced.instanceMatrix.needsUpdate = true;
  if (instanced.instanceColor) instanced.instanceColor.needsUpdate = true;
  instanced.castShadow = castShadow;
  instanced.receiveShadow = receiveShadow;
  instanced.computeBoundingSphere();
  return instanced;
}

function configureTexture(data, size, repeat, isSRGB) {
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat[0] ?? 1, repeat[1] ?? 1);
  tex.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generate seamless periodic procedural PBR maps (albedo modulation, roughness, bump) without external assets.
 */
export function createProceduralPBR({
  kind = 'paper',
  size = 256,
  scale = 8,
  contrast = 0.5,
  seed = 1,
  roughnessRange = [0.68, 0.92],
  bumpScale = 0.025,
  grid = [6, 6],
  repeat = [1, 1],
} = {}) {
  const dim = Math.max(16, Math.round(size));
  const total = dim * dim * 4;
  const albedoData = new Uint8Array(total);
  const roughData = new Uint8Array(total);
  const bumpData = new Uint8Array(total);

  const rMin = clamp01(roughnessRange[0] ?? 0.68);
  const rMax = clamp01(roughnessRange[1] ?? 0.92);
  const cAmp = clamp01(contrast);
  const cols = Math.max(1, grid[0] ?? 6);
  const rows = Math.max(1, grid[1] ?? 6);

  for (let y = 0; y < dim; y++) {
    const v = y / dim;
    for (let x = 0; x < dim; x++) {
      const u = x / dim;
      const idx = (y * dim + x) * 4;

      let height = 0.5;
      let albedoMod = 1.0;

      if (kind === 'paper') {
        const broad = periodicFBM(u, v, Math.max(2, scale), 3, seed);
        const fiber = periodicNoise2D(u, v, Math.max(8, scale * 6), Math.max(8, scale * 6), seed + 37);
        height = 0.35 * broad + 0.65 * fiber;
        albedoMod = 1.0 - (0.04 + 0.08 * cAmp) * (1.0 - height);
      } else if (kind === 'fbm') {
        const macro = periodicFBM(u, v, Math.max(2, scale), 4, seed);
        const micro = periodicFBM(u, v, Math.max(4, scale * 3), 2, seed + 71);
        height = clamp01(0.7 * macro + 0.3 * micro);
        const shaped = clamp01(0.5 + (height - 0.5) * (0.8 + cAmp * 1.1));
        height = shaped;
        albedoMod = 1.0 - (0.12 + 0.24 * cAmp) * (1.0 - height);
      } else if (kind === 'brushed') {
        const streak = periodicFBM(u * 0.25, v, Math.max(4, scale * 4), 3, seed);
        const fine = periodicNoise2D(u, v, Math.max(2, scale), Math.max(16, scale * 10), seed + 53);
        height = clamp01(0.55 * streak + 0.45 * fine);
        height = clamp01(0.5 + (height - 0.5) * (0.7 + cAmp * 0.9));
        albedoMod = 1.0 - (0.08 + 0.16 * cAmp) * (1.0 - height);
      } else if (kind === 'grid') {
        const gx = (u * cols) % 1;
        const gy = (v * rows) % 1;
        const tx = Math.floor(u * cols) % cols;
        const ty = Math.floor(v * rows) % rows;
        const seam = 0.045;
        const edgeDist = Math.min(gx, 1 - gx, gy, 1 - gy);
        const groove = edgeDist < seam ? smoothstep01(edgeDist / seam) : 1.0;
        const tileTone = hash2D(tx, ty, seed + 13) * 0.14;
        const micro = periodicFBM(u, v, Math.max(4, scale), 2, seed + 29) * 0.25;
        height = clamp01((0.75 + micro - tileTone) * groove);
        albedoMod = clamp01((1.0 - tileTone * (0.5 + cAmp)) * (0.62 + 0.38 * groove));
      } else {
        height = periodicFBM(u, v, Math.max(2, scale), 3, seed);
        albedoMod = 1.0 - 0.15 * cAmp * (1.0 - height);
      }

      const roughVal = rMin + (rMax - rMin) * (1.0 - height);
      const aByte = Math.round(clamp01(albedoMod) * 255);
      const rByte = Math.round(clamp01(roughVal) * 255);
      const bByte = Math.round(clamp01(height) * 255);

      albedoData[idx] = aByte;
      albedoData[idx + 1] = aByte;
      albedoData[idx + 2] = aByte;
      albedoData[idx + 3] = 255;

      roughData[idx] = rByte;
      roughData[idx + 1] = rByte;
      roughData[idx + 2] = rByte;
      roughData[idx + 3] = 255;

      bumpData[idx] = bByte;
      bumpData[idx + 1] = bByte;
      bumpData[idx + 2] = bByte;
      bumpData[idx + 3] = 255;
    }
  }

  const map = configureTexture(albedoData, dim, repeat, true);
  const roughnessMap = configureTexture(roughData, dim, repeat, false);
  const bumpMap = configureTexture(bumpData, dim, repeat, false);

  return {
    map,
    roughnessMap,
    bumpMap,
    roughness: 1,
    bumpScale,
    materialParams: {
      map,
      roughnessMap,
      bumpMap,
      roughness: 1,
      bumpScale,
    },
    dispose() {
      map.dispose();
      roughnessMap.dispose();
      bumpMap.dispose();
    },
  };
}

/**
 * Create a lightweight procedural PMREM environment map for PBR reflections without external HDRI files.
 */
export function createProceduralEnv(renderer, {
  sky = '#dce8f5',
  horizon = '#f4efe6',
  ground = '#8c8376',
  sunColor = '#fff7e8',
  sunIntensity = 2.4,
  studioPanels = true,
} = {}) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const disposables = [];

  const domeGeo = new THREE.SphereGeometry(20, 32, 24);
  const pos = domeGeo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const cSky = new THREE.Color(sky);
  const cHorizon = new THREE.Color(horizon);
  const cGround = new THREE.Color(ground);
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const ny = pos.getY(i) / 20;
    if (ny >= 0) {
      tmp.copy(cHorizon).lerp(cSky, Math.pow(ny, 0.65));
    } else {
      tmp.copy(cHorizon).lerp(cGround, Math.pow(-ny, 0.55));
    }
    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }
  domeGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const domeMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide });
  envScene.add(new THREE.Mesh(domeGeo, domeMat));
  disposables.push(domeGeo, domeMat);

  const sunCol = new THREE.Color(sunColor).multiplyScalar(sunIntensity);
  const sunGeo = new THREE.CircleGeometry(2.8, 24);
  const sunMat = new THREE.MeshBasicMaterial({ color: sunCol, side: THREE.DoubleSide });
  const sunMesh = new THREE.Mesh(sunGeo, sunMat);
  sunMesh.position.set(10, 12, 8);
  sunMesh.lookAt(0, 0, 0);
  envScene.add(sunMesh);
  disposables.push(sunGeo, sunMat);

  if (studioPanels) {
    const keyGeo = new THREE.PlaneGeometry(8, 5);
    const keyMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#ffffff').multiplyScalar(1.6),
      side: THREE.DoubleSide,
    });
    const keyPanel = new THREE.Mesh(keyGeo, keyMat);
    keyPanel.position.set(-11, 7, 7);
    keyPanel.lookAt(0, 0, 0);
    envScene.add(keyPanel);
    disposables.push(keyGeo, keyMat);

    const rimGeo = new THREE.PlaneGeometry(10, 4);
    const rimMat = new THREE.MeshBasicMaterial({
      color: cSky.clone().multiplyScalar(1.35),
      side: THREE.DoubleSide,
    });
    const rimPanel = new THREE.Mesh(rimGeo, rimMat);
    rimPanel.position.set(0, 6, -13);
    rimPanel.lookAt(0, 0, 0);
    envScene.add(rimPanel);
    disposables.push(rimGeo, rimMat);
  }

  const rt = pmrem.fromScene(envScene, 0.04);
  for (const item of disposables) item.dispose();
  pmrem.dispose();

  return {
    envMap: rt.texture,
    renderTarget: rt,
    dispose() {
      rt.dispose();
    },
  };
}
