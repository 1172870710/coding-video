import * as THREE from 'three';
import {
  createProceduralPBR,
  createStaircase,
  extrudeShape,
  latheProfile,
  repeatInstanced,
} from '../scene-primitives.js';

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

function resolveMaterial(input, fallbackHex, pbr = null, extra = {}) {
  if (input && input.isMaterial) return { mat: input, owned: false };
  const color = input?.color ?? (typeof input === 'string' || typeof input === 'number' ? input : fallbackHex);
  const mat = new THREE.MeshStandardMaterial({
    color,
    roughness: extra.roughness ?? 0.86,
    metalness: extra.metalness ?? 0.04,
    ...(pbr ? pbr.materialParams : {}),
    ...(typeof input === 'object' && input && !input.isColor ? input : {}),
  });
  return { mat, owned: true };
}

function resolveMaterialList(input, fallbackHexes, pbr = null, extra = {}) {
  const arr = Array.isArray(input) && input.length > 0 ? input : null;
  if (arr) {
    return arr.map((item, idx) =>
      resolveMaterial(item, fallbackHexes[idx % fallbackHexes.length], pbr, extra)
    );
  }
  if (input) {
    return [resolveMaterial(input, fallbackHexes[0], pbr, extra)];
  }
  return fallbackHexes.map((hex) => resolveMaterial(null, hex, pbr, extra));
}

function angleDiffRad(a, b) {
  let d = (a - b) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return Math.abs(d);
}

/**
 * Deterministic style-agnostic 3-layer town world kit:
 * foreground stone plaza/curbs/fountain/lamps + 3-ring varied town fabric & clocktower landmark
 * + rolling valley terrain, trees & boulders outside the hero sightline corridor.
 */
export function buildTownKit({
  materials = {},
  seed = 1,
  plazaRadius = 6.0,
  innerCount = 8,
  outerCount = 18,
  treeCount = 44,
  rockCount = 22,
  hasLandmark = true,
  hasFountain = true,
  lampCount = 6,
  clearAxisDeg = 180,
} = {}) {
  const rng = mulberry32(seed);
  const group = new THREE.Group();
  group.name = 'town_world_kit';

  const ownedGeos = [];
  const ownedMats = [];
  const ownedPBRs = [];
  const trackGeo = (g) => {
    ownedGeos.push(g);
    return g;
  };
  const trackMat = ({ mat, owned }) => {
    if (owned) ownedMats.push(mat);
    return mat;
  };
  const trackMeshResources = (obj) => {
    obj.traverse((node) => {
      if (node.geometry) ownedGeos.push(node.geometry);
    });
    return obj;
  };

  // Procedural PBR textures (neutral albedo modulation, overridden/tinted by injected materials)
  const plazaPBR = createProceduralPBR({
    kind: 'grid',
    size: 256,
    scale: 6,
    contrast: 0.45,
    seed: seed + 11,
    roughnessRange: [0.74, 0.92],
    bumpScale: 0.025,
    grid: [10, 10],
    repeat: [4, 4],
  });
  const stonePBR = createProceduralPBR({
    kind: 'fbm',
    size: 256,
    scale: 5,
    contrast: 0.48,
    seed: seed + 23,
    roughnessRange: [0.76, 0.94],
    bumpScale: 0.032,
    repeat: [3, 3],
  });
  const terrainPBR = createProceduralPBR({
    kind: 'fbm',
    size: 256,
    scale: 4,
    contrast: 0.36,
    seed: seed + 37,
    roughnessRange: [0.82, 0.96],
    bumpScale: 0.028,
    repeat: [8, 8],
  });
  const wallPBR = createProceduralPBR({
    kind: 'paper',
    size: 256,
    scale: 6,
    contrast: 0.32,
    seed: seed + 51,
    roughnessRange: [0.78, 0.92],
    bumpScale: 0.016,
    repeat: [2, 2],
  });
  ownedPBRs.push(plazaPBR, stonePBR, terrainPBR, wallPBR);

  const groundMat = trackMat(resolveMaterial(materials.ground, '#93a67c', terrainPBR));
  const plazaMat = trackMat(resolveMaterial(materials.plaza, '#c8c0b0', plazaPBR));
  const curbMat = trackMat(resolveMaterial(materials.curb ?? materials.stone, '#9a958b', stonePBR));
  const roadMat = trackMat(resolveMaterial(materials.road ?? materials.plaza, '#b7afa0', plazaPBR));
  const trimMat = trackMat(resolveMaterial(materials.trim, '#6d6258', stonePBR));
  const windowMat = trackMat(resolveMaterial(materials.window, '#415568', null, { roughness: 0.32, metalness: 0.12 }));
  const accentMat = trackMat(resolveMaterial(materials.accent, '#c7694b', wallPBR));
  const foliageMat = trackMat(resolveMaterial(materials.foliage, '#6a8d5a', wallPBR));
  const trunkMat = trackMat(resolveMaterial(materials.trunk, '#6e523e', stonePBR));
  const stoneMat = trackMat(resolveMaterial(materials.stone, '#8a867e', stonePBR));
  const waterMat = trackMat(resolveMaterial(materials.water, '#6fa5b5', null, { roughness: 0.18, metalness: 0.08 }));

  const wallMats = resolveMaterialList(
    materials.walls,
    ['#e8dfd0', '#dfd3be', '#d8cab8', '#cdd5cc'],
    wallPBR
  ).map(trackMat);

  const roofMats = resolveMaterialList(
    materials.roofs,
    ['#b8634a', '#5d6d7e', '#8c6b53', '#6e7b68'],
    wallPBR
  ).map(trackMat);

  const clearRad = THREE.MathUtils.degToRad(clearAxisDeg);
  const sightlineVector = new THREE.Vector2(Math.sin(clearRad), Math.cos(clearRad));

  // Smooth continuous rolling valley terrain height (flat apron under plaza & inner ring, gentle hills beyond)
  const terrainHeight = (x, z) => {
    const r = Math.hypot(x, z);
    const flatR = plazaRadius + 11.5;
    if (r < plazaRadius + 0.4) return -0.06;
    if (r <= flatR) return 0.0;
    const t = Math.min(1, (r - flatR) / 28.0);
    const smoothT = t * t * (3 - 2 * t);
    const undulate =
      Math.sin(x * 0.085 + seed) * Math.cos(z * 0.08 + seed * 0.7) * 2.2 +
      Math.sin(x * 0.17 - z * 0.13) * 0.9;
    const basinLift = Math.pow(smoothT, 1.35) * 4.4;
    // Keep sightline valley low for distant view
    const angle = Math.atan2(x, z);
    const corridorMask = angleDiffRad(angle, clearRad) < 0.42 ? 0.35 : 1.0;
    return Math.max(0, (basinLift + Math.max(0, undulate) * smoothT * 1.4) * corridorMask);
  };

  // 1. Continuous valley ground mesh
  const terrainSize = 110;
  const terrainSegs = 64;
  const terrainGeo = trackGeo(new THREE.PlaneGeometry(terrainSize, terrainSize, terrainSegs, terrainSegs));
  terrainGeo.rotateX(-Math.PI / 2);
  const posAttr = terrainGeo.attributes.position;
  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const z = posAttr.getZ(i);
    posAttr.setY(i, terrainHeight(x, z));
  }
  terrainGeo.computeVertexNormals();
  const terrainMesh = new THREE.Mesh(terrainGeo, groundMat);
  terrainMesh.name = 'town_valley_terrain';
  terrainMesh.receiveShadow = true;
  group.add(terrainMesh);

  // 2. Foreground raised stone plaza surface (top flush at y = 0.16)
  const plazaTopY = 0.16;
  const plazaH = 0.24;
  const plazaGeo = trackGeo(new THREE.CylinderGeometry(plazaRadius, plazaRadius + 0.12, plazaH, 48));
  const plazaSurface = new THREE.Mesh(plazaGeo, plazaMat);
  plazaSurface.name = 'town_plaza_surface';
  plazaSurface.position.set(0, plazaTopY - plazaH * 0.5, 0);
  plazaSurface.receiveShadow = true;
  plazaSurface.castShadow = true;
  group.add(plazaSurface);

  // Segmented raised perimeter stone curb (leaving entrance openings cleanly spaced)
  const curbSegments = 20;
  const curbArcGeo = trackGeo(new THREE.BoxGeometry(1.52, 0.14, 0.28));
  const curbTransforms = [];
  for (let i = 0; i < curbSegments; i++) {
    const a = (i / curbSegments) * Math.PI * 2;
    // Leave main avenue entrance open at clearAxisDeg and front entrance at opposite side
    if (angleDiffRad(a, clearRad) < 0.32 || angleDiffRad(a, clearRad + Math.PI) < 0.32) continue;
    curbTransforms.push({ a });
  }
  const curbMesh = repeatInstanced(
    curbArcGeo,
    curbMat,
    curbTransforms.length,
    (i, _c, dummy) => {
      const a = curbTransforms[i].a;
      const r = plazaRadius - 0.08;
      dummy.position.set(Math.sin(a) * r, plazaTopY + 0.04, Math.cos(a) * r);
      dummy.rotation.y = a;
    },
    { imperfection: 0.25, seed: seed + 17 }
  );
  curbMesh.name = 'town_plaza_curbs';
  group.add(curbMesh);

  // Entrance steps at road junction + opposite promenade
  for (const dirAngle of [clearRad, clearRad + Math.PI]) {
    const stairs = createStaircase({
      steps: 2,
      width: 2.6,
      rise: 0.08,
      run: 0.32,
      solid: true,
      imperfection: 0.2,
      seed: seed + 41,
      material: curbMat,
    });
    const rStep = plazaRadius + 0.62;
    stairs.position.set(Math.sin(dirAngle) * rStep, 0, Math.cos(dirAngle) * rStep);
    stairs.rotation.y = dirAngle + Math.PI;
    trackMeshResources(stairs);
    group.add(stairs);
  }

  // Stone road ribbon extending along clearAxisDeg into the distant valley
  const roadLen = 52;
  const roadGeo = trackGeo(new THREE.BoxGeometry(2.8, 0.06, roadLen));
  const roadMesh = new THREE.Mesh(roadGeo, roadMat);
  roadMesh.name = 'town_valley_road';
  const roadMidDist = plazaRadius + 0.6 + roadLen * 0.5;
  roadMesh.position.set(
    sightlineVector.x * roadMidDist,
    0.03,
    sightlineVector.y * roadMidDist
  );
  roadMesh.rotation.y = clearRad;
  roadMesh.receiveShadow = true;
  group.add(roadMesh);

  // Off-center tiered stone fountain inside plaza (keeps heroSpot clear)
  if (hasFountain) {
    const fountainGroup = new THREE.Group();
    fountainGroup.name = 'town_fountain';
    const fProfile = [
      [0.0, 0.0],
      [1.08, 0.0],
      [1.12, 0.22],
      [0.92, 0.26],
      [0.90, 0.14],
      [0.24, 0.14],
      [0.20, 0.72],
      [0.56, 0.76],
      [0.58, 0.86],
      [0.14, 0.86],
      [0.10, 1.15],
      [0.0, 1.22],
    ];
    const stoneBasin = latheProfile(fProfile, { segments: 24, ground: true, material: curbMat });
    trackMeshResources(stoneBasin);
    const poolGeo = trackGeo(new THREE.CylinderGeometry(0.92, 0.92, 0.06, 24));
    const pool = new THREE.Mesh(poolGeo, waterMat);
    pool.position.y = 0.16;
    pool.receiveShadow = true;
    fountainGroup.add(stoneBasin, pool);

    // Place Fountain offset diagonally left-back from plaza center
    const fAng = clearRad + 0.92;
    fountainGroup.position.set(Math.sin(fAng) * (plazaRadius * 0.52), plazaTopY, Math.cos(fAng) * (plazaRadius * 0.52));
    group.add(fountainGroup);
  }

  // Perimeter lampposts
  if (lampCount > 0) {
    const postGeo = trackGeo(new THREE.CylinderGeometry(0.055, 0.08, 2.25, 10));
    postGeo.translate(0, 1.125, 0);
    const lanternGeo = trackGeo(new THREE.BoxGeometry(0.24, 0.30, 0.24));
    const lanternMat = trackMat(
      resolveMaterial(materials.lantern, '#f6dfb0', null, {
        roughness: 0.3,
        emissive: '#f5d48c',
        emissiveIntensity: 0.45,
      })
    );
    const lampAngles = [];
    for (let i = 0; i < lampCount; i++) {
      const a = clearRad + 0.52 + (i / lampCount) * (Math.PI * 2 - 1.04);
      if (angleDiffRad(a, clearRad) < 0.38 || angleDiffRad(a, clearRad + Math.PI) < 0.48) continue;
      lampAngles.push(a);
    }
    const posts = repeatInstanced(postGeo, trimMat, lampAngles.length, (i, _c, dummy) => {
      const a = lampAngles[i];
      const r = plazaRadius - 0.36;
      dummy.position.set(Math.sin(a) * r, plazaTopY, Math.cos(a) * r);
    });
    const lanterns = repeatInstanced(lanternGeo, lanternMat, lampAngles.length, (i, _c, dummy) => {
      const a = lampAngles[i];
      const r = plazaRadius - 0.36;
      dummy.position.set(Math.sin(a) * r, plazaTopY + 2.38, Math.cos(a) * r);
    });
    posts.name = 'town_lampposts';
    lanterns.name = 'town_lanterns';
    group.add(posts, lanterns);
  }

  // Helper to build a varied architectural townhouse with overhanging gable roof, windows, door, chimney
  function buildHouse({ w, h, d, wallMat, roofMat, hasAwning = false, stories = 2 }) {
    const bGroup = new THREE.Group();
    const plinthH = 0.16;
    const plinth = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w + 0.16, plinthH, d + 0.16)), curbMat);
    plinth.position.y = plinthH * 0.5;
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    bGroup.add(plinth);

    const body = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w, h, d)), wallMat);
    body.position.y = plinthH + h * 0.5;
    body.castShadow = true;
    body.receiveShadow = true;
    bGroup.add(body);

    // Pitched gable roof with crisp overhang via extrudeShape
    const roofH = Math.max(0.85, Math.min(w, d) * 0.46);
    const halfW = w * 0.5 + 0.22;
    const roofMesh = extrudeShape(
      [
        [-halfW, 0],
        [halfW, 0],
        [0, roofH],
      ],
      d + 0.36,
      { bevel: true, bevelThickness: 0.02, bevelSize: 0.02, bevelSegments: 1, centerZ: true, ground: true, material: roofMat }
    );
    roofMesh.position.y = plinthH + h - 0.02;
    trackMeshResources(roofMesh);
    bGroup.add(roofMesh);

    // Chimney
    if (rng() > 0.25) {
      const chimH = roofH * 0.85;
      const chim = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.32, chimH, 0.32)), trimMat);
      chim.position.set(w * 0.24, plinthH + h + roofH * 0.52, -d * 0.18);
      chim.castShadow = true;
      chim.receiveShadow = true;
      bGroup.add(chim);
    }

    // Front windows (framed dark glass + sill)
    const cols = w >= 3.2 ? 3 : 2;
    const winW = 0.44;
    const winH = 0.56;
    for (let row = 0; row < stories; row++) {
      const wy = plinthH + 0.72 + row * (h / stories) * 0.86;
      if (wy + winH * 0.5 > plinthH + h - 0.22) continue;
      for (let col = 0; col < cols; col++) {
        if (row === 0 && col === Math.floor(cols / 2)) continue; // reserve door bay
        const wx = ((col + 0.5) / cols - 0.5) * (w * 0.78);
        const frame = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(winW + 0.10, winH + 0.10, 0.06)), trimMat);
        frame.position.set(wx, wy, d * 0.5 + 0.02);
        const pane = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(winW, winH, 0.08)), windowMat);
        pane.position.set(wx, wy, d * 0.5 + 0.025);
        bGroup.add(frame, pane);
      }
    }

    // Front doorway
    const door = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.58, 1.05, 0.08)), trimMat);
    door.position.set(0, plinthH + 0.525, d * 0.5 + 0.025);
    bGroup.add(door);

    // Shopfront awning on ground level for inner ring shops
    if (hasAwning) {
      const awGeo = trackGeo(new THREE.BoxGeometry(w * 0.78, 0.14, 0.68));
      const aw = new THREE.Mesh(awGeo, accentMat);
      aw.position.set(0, plinthH + 1.32, d * 0.5 + 0.30);
      aw.rotation.x = 0.26;
      aw.castShadow = true;
      aw.receiveShadow = true;
      bGroup.add(aw);
    }

    return bGroup;
  }

  // 3. Inner Ring (shopfronts surrounding plaza, leaving main sightline & camera-side promenade open)
  const placedBoxes = [];
  const innerGroup = new THREE.Group();
  innerGroup.name = 'town_inner_ring';
  const innerR = plazaRadius + 3.4;
  for (let i = 0; i < innerCount; i++) {
    const a = clearRad + 0.42 + (i / Math.max(1, innerCount - 1)) * (Math.PI * 2 - 0.84);
    if (angleDiffRad(a, clearRad) < 0.36 || angleDiffRad(a, clearRad + Math.PI) < 0.50) continue;
    const w = 2.5 + rng() * 1.1;
    const d = 2.4 + rng() * 0.8;
    const h = 2.6 + rng() * 1.4;
    const rPos = innerR + (rng() - 0.5) * 0.7;
    const x = Math.sin(a) * rPos;
    const z = Math.cos(a) * rPos;

    const house = buildHouse({
      w,
      h,
      d,
      wallMat: wallMats[i % wallMats.length],
      roofMat: roofMats[(i + 1) % roofMats.length],
      hasAwning: i % 2 === 0,
      stories: h > 3.2 ? 2 : 1,
    });
    house.position.set(x, terrainHeight(x, z), z);
    house.lookAt(0, house.position.y, 0);
    innerGroup.add(house);
    placedBoxes.push({ x, z, r: Math.max(w, d) * 0.65 });
  }
  group.add(innerGroup);

  // 4. Mid / Outer Ring (dense staggered town fabric)
  const outerGroup = new THREE.Group();
  outerGroup.name = 'town_outer_ring';
  let builtOuter = 0;
  let attempts = 0;
  while (builtOuter < outerCount && attempts < outerCount * 6) {
    attempts += 1;
    const a = rng() * Math.PI * 2;
    if (angleDiffRad(a, clearRad) < 0.28) continue; // keep sightline highway & hero axis clean
    const rPos = plazaRadius + 7.2 + rng() * 9.5;
    const w = 2.4 + rng() * 1.6;
    const d = 2.2 + rng() * 1.4;
    const h = 2.3 + rng() * 2.2;
    const x = Math.sin(a) * rPos;
    const z = Math.cos(a) * rPos;
    const footprint = Math.max(w, d) * 0.72;
    if (placedBoxes.some((b) => Math.hypot(b.x - x, b.z - z) < b.r + footprint + 0.5)) continue;

    const house = buildHouse({
      w,
      h,
      d,
      wallMat: wallMats[(builtOuter + 2) % wallMats.length],
      roofMat: roofMats[(builtOuter + 3) % roofMats.length],
      hasAwning: false,
      stories: h > 3.3 ? 2 : 1,
    });
    house.position.set(x, terrainHeight(x, z), z);
    house.rotation.y = a + Math.PI + (rng() - 0.5) * 0.35;
    outerGroup.add(house);
    placedBoxes.push({ x, z, r: footprint });
    builtOuter += 1;
  }
  group.add(outerGroup);

  // 5. Landmark Clocktower (skyline anchor offset clear of hero dead-center axis)
  let landmarkGroup = null;
  if (hasLandmark) {
    landmarkGroup = new THREE.Group();
    landmarkGroup.name = 'town_clocktower_landmark';
    const tAngle = clearRad - 0.34;
    const tDist = plazaRadius + 6.0;
    const tx = Math.sin(tAngle) * tDist;
    const tz = Math.cos(tAngle) * tDist;

    const base = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.2, 0.8, 2.2)), curbMat);
    base.position.y = 0.4;
    const shaft = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.75, 5.4, 1.75)), wallMats[0]);
    shaft.position.y = 0.8 + 2.7;
    const cornice = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.05, 0.25, 2.05)), trimMat);
    cornice.position.y = 6.32;
    const belfry = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.5, 1.4, 1.5)), wallMats[1 % wallMats.length]);
    belfry.position.y = 7.15;
    const spire = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(1.25, 2.4, 4)), roofMats[0]);
    spire.rotation.y = Math.PI * 0.25;
    spire.position.y = 9.05;

    // 4 clock dials on shaft faces
    const dialGeo = trackGeo(new THREE.CylinderGeometry(0.46, 0.46, 0.08, 20));
    dialGeo.rotateX(Math.PI / 2);
    const dialMat = trackMat(resolveMaterial(materials.clockDial, '#f7f3ea'));
    for (let f = 0; f < 4; f++) {
      const dial = new THREE.Mesh(dialGeo, dialMat);
      const fa = (f * Math.PI) / 2;
      dial.position.set(Math.sin(fa) * 0.88, 5.2, Math.cos(fa) * 0.88);
      dial.rotation.y = fa;
      landmarkGroup.add(dial);
    }

    for (const m of [base, shaft, cornice, belfry, spire]) {
      m.castShadow = true;
      m.receiveShadow = true;
      landmarkGroup.add(m);
    }
    landmarkGroup.position.set(tx, terrainHeight(tx, tz), tz);
    landmarkGroup.lookAt(0, landmarkGroup.position.y, 0);
    group.add(landmarkGroup);
    placedBoxes.push({ x: tx, z: tz, r: 2.2 });
  }

  // 6. Outer Foliage & Boulders (strictly outside plaza + clear of sightline corridor)
  const treeCoords = [];
  let treeTries = 0;
  while (treeCoords.length < treeCount && treeTries < treeCount * 8) {
    treeTries += 1;
    const a = rng() * Math.PI * 2;
    if (angleDiffRad(a, clearRad) < 0.36) continue;
    const rPos = plazaRadius + 6.8 + rng() * 24.0;
    const x = Math.sin(a) * rPos;
    const z = Math.cos(a) * rPos;
    if (placedBoxes.some((b) => Math.hypot(b.x - x, b.z - z) < b.r + 1.15)) continue;
    const s = 0.85 + rng() * 0.75;
    treeCoords.push({ x, y: terrainHeight(x, z), z, s, ry: rng() * Math.PI * 2 });
  }

  if (treeCoords.length > 0) {
    const trunkGeo = trackGeo(new THREE.CylinderGeometry(0.11, 0.18, 1.35, 8));
    trunkGeo.translate(0, 0.675, 0);
    const trunks = repeatInstanced(
      trunkGeo,
      trunkMat,
      treeCoords.length,
      (i, _c, dummy) => {
        const t = treeCoords[i];
        dummy.position.set(t.x, t.y - 0.05, t.z);
        dummy.scale.setScalar(t.s);
      }
    );
    trunks.name = 'town_tree_trunks';

    const lobeGeo = trackGeo(new THREE.IcosahedronGeometry(0.75, 1));
    const canopies = repeatInstanced(
      lobeGeo,
      foliageMat,
      treeCoords.length * 3,
      (i, _c, dummy) => {
        const t = treeCoords[Math.floor(i / 3)];
        const sub = i % 3;
        const offA = t.ry + sub * 2.1;
        const offR = sub === 0 ? 0 : 0.34 * t.s;
        const offY = (sub === 0 ? 1.85 : 1.52) * t.s;
        dummy.position.set(t.x + Math.cos(offA) * offR, t.y + offY, t.z + Math.sin(offA) * offR);
        const lobeScale = (sub === 0 ? 1.05 : 0.78) * t.s;
        dummy.scale.set(lobeScale, lobeScale * 0.9, lobeScale);
        dummy.rotation.y = offA;
      },
      { imperfection: 0.4, seed: seed + 73 }
    );
    canopies.name = 'town_tree_canopies';
    group.add(trunks, canopies);
  }

  if (rockCount > 0) {
    const rockGeo = trackGeo(new THREE.DodecahedronGeometry(0.55, 0));
    const rockCoords = [];
    for (let i = 0; i < rockCount * 3 && rockCoords.length < rockCount; i++) {
      const a = rng() * Math.PI * 2;
      if (angleDiffRad(a, clearRad) < 0.25) continue;
      const rPos = plazaRadius + 3.2 + rng() * 24.0;
      const x = Math.sin(a) * rPos;
      const z = Math.cos(a) * rPos;
      if (placedBoxes.some((b) => Math.hypot(b.x - x, b.z - z) < b.r + 0.7)) continue;
      rockCoords.push({ x, y: terrainHeight(x, z), z, s: 0.55 + rng() * 0.95, ry: rng() * Math.PI * 2 });
    }
    if (rockCoords.length > 0) {
      const rocks = repeatInstanced(
        rockGeo,
        stoneMat,
        rockCoords.length,
        (i, _c, dummy) => {
          const rk = rockCoords[i];
          dummy.position.set(rk.x, rk.y + rk.s * 0.2, rk.z);
          dummy.scale.set(rk.s * 1.25, rk.s * 0.72, rk.s);
          dummy.rotation.y = rk.ry;
        },
        { imperfection: 0.6, seed: seed + 89 }
      );
      rocks.name = 'town_boulders';
      group.add(rocks);
    }
  }

  return {
    group,
    anchors: {
      plazaCenter: new THREE.Vector3(0, plazaTopY, 0),
      heroSpot: new THREE.Vector3(0, plazaTopY, 1.85),
      plazaSurface,
      landmark: landmarkGroup,
    },
    dispose() {
      for (const p of ownedPBRs) p.dispose();
      for (const g of ownedGeos) g.dispose();
      for (const m of ownedMats) m.dispose();
    },
  };
}
