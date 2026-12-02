import * as THREE from 'three';
import {
  createProceduralPBR,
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
    roughness: extra.roughness ?? 0.45,
    metalness: extra.metalness ?? 0.65,
    ...(pbr ? pbr.materialParams : {}),
    ...(typeof input === 'object' && input && !input.isColor ? input : {}),
  });
  return { mat, owned: true };
}

function makeEarthTexture(seed, oceanHex, landHex, shallowHex) {
  const w = 512;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = oceanHex;
  ctx.fillRect(0, 0, w, h);

  const rng = mulberry32(seed + 109);
  // Stylized organic continental masses & shallow coastal shelves
  for (let c = 0; c < 14; c++) {
    const cx = rng() * w;
    const cy = h * (0.14 + rng() * 0.72);
    const rx = 24 + rng() * 54;
    const ry = 16 + rng() * 32;
    const rot = rng() * Math.PI;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rot);
    ctx.fillStyle = shallowHex;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx + 7, ry + 5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = landHex;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Deterministic style-agnostic 3-layer orbital world kit:
 * foreground EVA deck + modular space station (habitat, airlock, truss, solar arrays)
 * + curved Earth with coastal landmasses, atmosphere glow, clouds & deep-space starfield.
 */
export function buildOrbitKit({
  materials = {},
  seed = 1,
  hasStation = true,
  hasEarth = true,
  cloudCount = 18,
  starCount = 240,
  stationOffset = [-2.4, 0.2, -1.2],
} = {}) {
  const rng = mulberry32(seed);
  const group = new THREE.Group();
  group.name = 'orbit_world_kit';

  const ownedGeos = [];
  const ownedMats = [];
  const ownedTexs = [];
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

  const hullPBR = createProceduralPBR({
    kind: 'brushed',
    size: 256,
    scale: 8,
    contrast: 0.42,
    seed: seed + 13,
    roughnessRange: [0.22, 0.46],
    bumpScale: 0.015,
    repeat: [2, 2],
  });
  const solarPBR = createProceduralPBR({
    kind: 'grid',
    size: 256,
    scale: 6,
    contrast: 0.52,
    seed: seed + 29,
    roughnessRange: [0.16, 0.34],
    bumpScale: 0.014,
    grid: [6, 12],
    repeat: [2, 3],
  });
  const deckPBR = createProceduralPBR({
    kind: 'grid',
    size: 256,
    scale: 6,
    contrast: 0.45,
    seed: seed + 47,
    roughnessRange: [0.35, 0.62],
    bumpScale: 0.02,
    grid: [8, 8],
    repeat: [2, 2],
  });
  ownedPBRs.push(hullPBR, solarPBR, deckPBR);

  const hullMat = trackMat(resolveMaterial(materials.hull, '#d9dee4', hullPBR, { roughness: 0.36, metalness: 0.68 }));
  const hullDarkMat = trackMat(resolveMaterial(materials.hullDark, '#4a5564', hullPBR, { roughness: 0.42, metalness: 0.78 }));
  const trussMat = trackMat(resolveMaterial(materials.truss, '#8a95a1', hullPBR, { roughness: 0.38, metalness: 0.82 }));
  const solarMat = trackMat(resolveMaterial(materials.solar, '#1f3b63', solarPBR, { roughness: 0.24, metalness: 0.72 }));
  const accentMat = trackMat(resolveMaterial(materials.accent, '#d97e48', null, { roughness: 0.48, metalness: 0.25 }));
  const glassMat = trackMat(resolveMaterial(materials.glass, '#7cc6eb', null, {
    roughness: 0.12,
    metalness: 0.2,
    emissive: '#3b82a6',
    emissiveIntensity: 0.35,
  }));
  const cloudMat = trackMat(resolveMaterial(materials.cloud, '#f2f4f8', null, { roughness: 0.92, metalness: 0.0 }));

  const deckMat = trackMat(resolveMaterial(materials.deck ?? materials.hullDark, '#606b78', deckPBR, { roughness: 0.48, metalness: 0.75 }));

  // 1. Foreground EVA deck + modular space station
  const evaCenter = new THREE.Vector3(0, 0, 0);
  const deckThickness = 0.18;
  const evaDeck = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(3.4, deckThickness, 2.2)),
    deckMat
  );
  evaDeck.name = 'orbit_eva_deck';
  evaDeck.position.set(evaCenter.x, -deckThickness * 0.5, evaCenter.z);
  evaDeck.castShadow = true;
  evaDeck.receiveShadow = true;
  group.add(evaDeck);

  // Caution edge bumper & side handrails (kept to outer corners so hero silhouette stays crisp)
  const trimBar = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(3.46, 0.06, 2.26)), accentMat);
  trimBar.position.set(0, -0.09, 0);
  group.add(trimBar);

  const railPostGeo = trackGeo(new THREE.CylinderGeometry(0.028, 0.028, 0.46, 8));
  const railBarGeo = trackGeo(new THREE.CylinderGeometry(0.024, 0.024, 1.35, 8));
  railBarGeo.rotateZ(Math.PI / 2);
  for (const sx of [-1.0, 1.0]) {
    const p1 = new THREE.Mesh(railPostGeo, trussMat);
    p1.position.set(sx * 1.55, 0.23, -0.95);
    const p2 = new THREE.Mesh(railPostGeo, trussMat);
    p2.position.set(sx * 0.35, 0.23, -0.95);
    const bar = new THREE.Mesh(railBarGeo, accentMat);
    bar.position.set(sx * 0.95, 0.46, -0.95);
    bar.castShadow = true;
    group.add(p1, p2, bar);
  }

  const heroSpot = new THREE.Vector3(0.35, 0.0, 0.25);
  const stPos = new THREE.Vector3(
    Number(stationOffset?.[0] ?? -2.4),
    Number(stationOffset?.[1] ?? 0.2),
    Number(stationOffset?.[2] ?? -1.2)
  );
  const airlockPos = new THREE.Vector3(stPos.x + 1.05, stPos.y + 0.15, stPos.z + 0.45);

  if (hasStation) {
    const station = new THREE.Group();
    station.name = 'orbit_space_station';
    station.position.copy(stPos);
    station.rotation.y = 0.26;

    // Connecting structural bridge strut tying station hull to EVA work deck cleanly
    const bridge = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.5, 0.14, 0.55)), trussMat);
    bridge.position.set(1.25, -0.25, 0.72);
    bridge.rotation.y = -0.35;
    bridge.castShadow = true;
    bridge.receiveShadow = true;
    station.add(bridge);

    // Main cylindrical habitat module via latheProfile (oriented along X)
    const habProfile = [
      [0.0, 0.0],
      [0.72, 0.0],
      [0.86, 0.16],
      [0.86, 2.35],
      [0.64, 2.55],
      [0.64, 3.10],
      [0.50, 3.25],
      [0.0, 3.25],
    ];
    const hab = latheProfile(habProfile, { segments: 28, ground: false, material: hullMat });
    hab.rotation.z = -Math.PI / 2;
    hab.position.set(-1.55, 0.35, 0);
    trackMeshResources(hab);
    station.add(hab);

    // Structural docking rings + dark thermal cuffs
    const ringGeo = trackGeo(new THREE.CylinderGeometry(0.92, 0.92, 0.14, 24));
    ringGeo.rotateZ(Math.PI / 2);
    for (const rx of [-1.25, -0.45, 0.35, 1.08]) {
      const ring = new THREE.Mesh(ringGeo, hullDarkMat);
      ring.position.set(rx, 0.35, 0);
      ring.castShadow = true;
      ring.receiveShadow = true;
      station.add(ring);
    }

    // Illuminated cupola / viewport portholes
    const portFrameGeo = trackGeo(new THREE.CylinderGeometry(0.20, 0.22, 0.10, 16));
    portFrameGeo.rotateX(Math.PI / 2);
    const portGlassGeo = trackGeo(new THREE.CylinderGeometry(0.15, 0.15, 0.12, 16));
    portGlassGeo.rotateX(Math.PI / 2);
    for (const px of [-0.85, -0.05, 0.72]) {
      const pf = new THREE.Mesh(portFrameGeo, hullDarkMat);
      pf.position.set(px, 0.42, 0.85);
      const pg = new THREE.Mesh(portGlassGeo, glassMat);
      pg.position.set(px, 0.42, 0.86);
      station.add(pf, pg);
    }

    // Overhead truss boom + comms dish
    const boom = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(6.8, 0.22, 0.22)), trussMat);
    boom.position.set(-0.2, 1.52, -0.35);
    boom.castShadow = true;
    station.add(boom);

    const mast = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.05, 0.08, 1.45, 10)), hullDarkMat);
    mast.position.set(-0.2, 1.15, -0.15);
    const dishProfile = [
      [0.0, 0.0],
      [0.36, 0.12],
      [0.42, 0.24],
      [0.38, 0.26],
      [0.0, 0.06],
    ];
    const dish = latheProfile(dishProfile, { segments: 20, ground: false, material: hullMat });
    dish.position.set(-0.2, 1.85, -0.15);
    dish.rotation.x = 0.55;
    trackMeshResources(dish);
    station.add(mast, dish);

    // Truss diagonal struts via repeatInstanced
    const strutGeo = trackGeo(new THREE.BoxGeometry(0.05, 0.36, 0.05));
    const struts = repeatInstanced(
      strutGeo,
      hullDarkMat,
      14,
      (i, count, dummy) => {
        const x = -3.3 + (i / (count - 1)) * 6.2;
        dummy.position.set(x, 1.52, -0.35);
        dummy.rotation.z = (i % 2 === 0 ? 1 : -1) * 0.58;
      }
    );
    station.add(struts);

    // Articulated paired solar array wings on both ends of the truss boom
    const panelGeo = trackGeo(new THREE.BoxGeometry(1.18, 0.04, 2.9));
    const spineGeo = trackGeo(new THREE.BoxGeometry(0.08, 0.08, 3.1));
    for (const sideX of [-2.85, 2.45]) {
      for (const sideZ of [-1.95, 1.25]) {
        const wing = new THREE.Mesh(panelGeo, solarMat);
        wing.position.set(sideX, 1.56, sideZ);
        wing.rotation.x = -0.22;
        wing.castShadow = true;
        wing.receiveShadow = true;
        const spine = new THREE.Mesh(spineGeo, trussMat);
        spine.position.set(sideX, 1.54, sideZ);
        spine.rotation.x = -0.22;
        station.add(wing, spine);
      }
    }

    group.add(station);
  }

  // 2. Curved Earth limb + atmospheric scattering shell + floating cloud patches
  const earthRadius = 38;
  const earthCenter = new THREE.Vector3(0, -6.5 - earthRadius, -2.5);
  const earthTop = new THREE.Vector3(0, -6.5, -2.5);

  if (hasEarth) {
    let earthMat;
    if (materials.earthOcean && materials.earthOcean.isMaterial) {
      earthMat = materials.earthOcean;
    } else {
      const oceanHex = materials.earthOcean?.color ?? (typeof materials.earthOcean === 'string' ? materials.earthOcean : '#1e4672');
      const landHex = materials.earthLand?.color ?? (typeof materials.earthLand === 'string' ? materials.earthLand : '#467452');
      const shallowHex = materials.earthShallow?.color ?? '#306187';
      const earthTex = makeEarthTexture(seed, oceanHex, landHex, shallowHex);
      ownedTexs.push(earthTex);
      earthMat = new THREE.MeshStandardMaterial({
        map: earthTex,
        roughness: 0.76,
        metalness: 0.04,
      });
      ownedMats.push(earthMat);
    }

    const earthGeo = trackGeo(new THREE.SphereGeometry(earthRadius, 56, 40));
    const earthMesh = new THREE.Mesh(earthGeo, earthMat);
    earthMesh.name = 'orbit_earth_sphere';
    earthMesh.position.copy(earthCenter);
    earthMesh.rotation.y = 0.7;
    earthMesh.rotation.z = -0.18;
    earthMesh.receiveShadow = true;
    group.add(earthMesh);

    // Soft atmospheric rim halo around planetary horizon
    const atmoColor =
      materials.atmosphere?.color ?? (typeof materials.atmosphere === 'string' ? materials.atmosphere : '#5a9ed6');
    const atmoMat = trackMat(
      resolveMaterial(materials.atmosphere, atmoColor, null, {
        color: atmoColor,
        transparent: true,
        opacity: 0.12,
        side: THREE.BackSide,
        depthWrite: false,
        roughness: 1.0,
        metalness: 0.0,
        emissive: atmoColor,
        emissiveIntensity: 0.25,
      })
    );
    const atmoGeo = trackGeo(new THREE.SphereGeometry(earthRadius + 0.95, 48, 32));
    const atmoMesh = new THREE.Mesh(atmoGeo, atmoMat);
    atmoMesh.name = 'orbit_earth_atmosphere';
    atmoMesh.position.copy(earthCenter);
    group.add(atmoMesh);

    if (cloudCount > 0) {
      const puffGeo = trackGeo(new THREE.IcosahedronGeometry(0.65, 1));
      const clouds = repeatInstanced(
        puffGeo,
        cloudMat,
        cloudCount * 3,
        (i, _c, dummy) => {
          const cluster = Math.floor(i / 3);
          const sub = i % 3;
          const phi = (cluster / cloudCount - 0.5) * 0.55;
          const theta = ((rng() - 0.5) * 0.42);
          const rCloud = earthRadius + 0.45 + (sub === 0 ? 0.12 : 0.0);
          const x = earthCenter.x + Math.sin(phi) * rCloud + (sub - 1) * 0.72;
          const z = earthCenter.z + Math.sin(theta) * rCloud * 0.65 + (sub === 1 ? 0.35 : -0.2);
          const y = earthCenter.y + Math.cos(phi) * Math.cos(theta) * rCloud;
          dummy.position.set(x, y, z);
          const sx = (1.25 - sub * 0.16) * (0.85 + rng() * 0.5);
          dummy.scale.set(sx * 1.45, sx * 0.42, sx);
          dummy.rotation.y = rng() * Math.PI;
        },
        { imperfection: 0.4, seed: seed + 61 }
      );
      clouds.name = 'orbit_earth_clouds';
      group.add(clouds);
    }
  }

  // 3. Deterministic deep-space starfield
  if (starCount > 0) {
    const positions = new Float32Array(starCount * 3);
    const colors = new Float32Array(starCount * 3);
    const palette = [
      new THREE.Color('#ffffff'),
      new THREE.Color('#cfe4ff'),
      new THREE.Color('#ffe8c4'),
    ];
    for (let i = 0; i < starCount; i++) {
      const u = rng();
      const v = rng();
      const theta = u * Math.PI * 2;
      const phi = Math.acos(2 * v - 1);
      const r = 75 + rng() * 32;
      positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = r * Math.cos(phi);
      positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
      const col = palette[i % palette.length];
      const bright = 0.55 + rng() * 0.45;
      colors[i * 3] = col.r * bright;
      colors[i * 3 + 1] = col.g * bright;
      colors[i * 3 + 2] = col.b * bright;
    }
    const starGeo = trackGeo(new THREE.BufferGeometry());
    starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    starGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const starMat = new THREE.PointsMaterial({
      size: 0.42,
      vertexColors: true,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
    });
    ownedMats.push(starMat);
    const stars = new THREE.Points(starGeo, starMat);
    stars.name = 'orbit_starfield';
    group.add(stars);
  }

  return {
    group,
    anchors: {
      evaDeck,
      heroSpot,
      airlock: airlockPos,
      stationCenter: stPos,
      earthTop,
    },
    dispose() {
      for (const p of ownedPBRs) p.dispose();
      for (const t of ownedTexs) t.dispose();
      for (const g of ownedGeos) g.dispose();
      for (const m of ownedMats) m.dispose();
    },
  };
}
