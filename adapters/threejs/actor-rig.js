import * as THREE from 'three';

const DEFAULT_PROPORTIONS = {
  height: 1.42,
  headRadius: 0.30,
  headScaleX: 1.02,
  headScaleY: 1.0,
  torsoHeight: 0.46,
  torsoWidth: 0.38,
  legLength: 0.38,
  armLength: 0.36,
  limbWidth: 12,
  outlineWidth: 0,
  handRadius: 0,
  footRx: 0,
  footRy: 0,
};

const DEFAULT_INK = '#1d2432';

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function lerp(a, b, w) {
  return a + (b - a) * w;
}

function easeOutCubic(u) {
  const c = clamp(u, 0, 1);
  return 1 - (1 - c) * (1 - c) * (1 - c);
}

function smoothstep01(u) {
  const c = clamp(u, 0, 1);
  return c * c * (3 - 2 * c);
}

function smootherstep01(u) {
  const c = clamp(u, 0, 1);
  return c * c * c * (c * (c * 6 - 15) + 10);
}

/**
 * Weighted S-curve: smooth ease-in (prevents 2-frame snap) with grounded settle.
 */
function weightedSCurve(u) {
  const c = clamp(u, 0, 1);
  return smootherstep01(Math.pow(c, 0.86));
}

function makeStaggeredBlend(rawU) {
  const u = clamp(rawU, 0, 1);
  return {
    rawU: u,
    root: weightedSCurve(u / 0.72),
    body: weightedSCurve((u - 0.14) / 0.72),
    follow: weightedSCurve((u - 0.26) / 0.74),
  };
}

/**
 * Explosive asymmetric easing for inner impulse phases (jump launch / landing impact).
 */
function asymmetricEase(u) {
  const c = clamp(u, 0, 1);
  return 1 - Math.pow(1 - c, 3.6);
}

/**
 * Analytic damped harmonic spring e^(-zeta * omega * dt) * cos(omega_d * dt) (stateless & deterministic).
 */
export function dampedSpring(dt, omega = 16, zeta = 0.42) {
  if (dt <= 0) return 0;
  const wd = omega * Math.sqrt(Math.max(0.01, 1 - zeta * zeta));
  return Math.exp(-zeta * omega * dt) * Math.cos(wd * dt);
}

function dampedImpulse(dt, omega = 16, zeta = 0.42) {
  if (dt <= 0) return 0;
  const wd = omega * Math.sqrt(Math.max(0.01, 1 - zeta * zeta));
  return Math.exp(-zeta * omega * dt) * Math.sin(wd * dt);
}

function extractStyleSlot(input, fallbackHex, fallbackFlat = false) {
  if (!input) return { color: fallbackHex, flat: fallbackFlat };
  if (input.isMaterial) {
    const hex = input.color ? `#${input.color.getHexString()}` : fallbackHex;
    return {
      color: hex,
      flat: Boolean(input.isMeshBasicMaterial || fallbackFlat),
      roughness: typeof input.roughness === 'number' ? input.roughness : undefined,
      emissiveIntensity: typeof input.emissiveIntensity === 'number' ? input.emissiveIntensity : undefined,
    };
  }
  if (input.isColor) {
    return { color: `#${input.getHexString()}`, flat: fallbackFlat };
  }
  if (typeof input === 'string') {
    return { color: input, flat: fallbackFlat };
  }
  if (typeof input === 'number') {
    return { color: `#${new THREE.Color(input).getHexString()}`, flat: fallbackFlat };
  }
  if (typeof input === 'object') {
    const rawColor = input.color ?? fallbackHex;
    const color =
      typeof rawColor === 'number'
        ? `#${new THREE.Color(rawColor).getHexString()}`
        : rawColor?.isColor
          ? `#${rawColor.getHexString()}`
          : String(rawColor);
    return {
      color,
      flat: input.flat !== undefined ? Boolean(input.flat) : fallbackFlat,
      roughness: typeof input.roughness === 'number' ? input.roughness : undefined,
      emissiveIntensity: typeof input.emissiveIntensity === 'number' ? input.emissiveIntensity : undefined,
    };
  }
  return { color: fallbackHex, flat: fallbackFlat };
}

function normalizeStyleSet(materials = {}, defaultShading = 'lit') {
  const baseFlat = defaultShading === 'flat';
  if (materials && (materials.isMaterial || typeof materials === 'string' || typeof materials === 'number' || materials.isColor)) {
    const s = extractStyleSlot(materials, '#ffffff', baseFlat);
    return {
      head: { ...s, emissiveIntensity: s.emissiveIntensity ?? 0.34 },
      torso: s,
      pelvis: s,
      limb: s,
      extremity: s,
      accent: s,
    };
  }
  const torsoSrc = materials.torso ?? materials.body;
  const torso = extractStyleSlot(torsoSrc, '#5b7c99', baseFlat);
  const headSlot = extractStyleSlot(materials.head ?? materials.body, '#ffffff', baseFlat);
  const head = { ...headSlot, emissiveIntensity: headSlot.emissiveIntensity ?? 0.34 };
  const pelvis = materials.pelvis ? extractStyleSlot(materials.pelvis, torso.color, baseFlat) : torso;
  const limb = extractStyleSlot(materials.limb ?? materials.accent, DEFAULT_INK, baseFlat);
  const extremity = materials.extremity ? extractStyleSlot(materials.extremity, DEFAULT_INK, baseFlat) : limb;
  const accent = extractStyleSlot(materials.accent, DEFAULT_INK, baseFlat);

  return { head, torso, pelvis, limb, extremity, accent };
}

function makeCutoutMaterial(tex, isFlat, { roughness = 0.88, emissiveIntensity = 0 } = {}) {
  if (isFlat) {
    return new THREE.MeshBasicMaterial({
      map: tex,
      alphaTest: 0.45,
      side: THREE.DoubleSide,
    });
  }
  const opts = {
    map: tex,
    alphaTest: 0.45,
    side: THREE.DoubleSide,
    roughness,
    metalness: 0.0,
  };
  if (emissiveIntensity > 0) {
    opts.emissive = new THREE.Color('#ffffff');
    opts.emissiveMap = tex;
    opts.emissiveIntensity = emissiveIntensity;
  }
  return new THREE.MeshStandardMaterial(opts);
}

function makeDepthMaterial(tex) {
  return new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    map: tex,
    alphaTest: 0.45,
    side: THREE.DoubleSide,
  });
}

/**
 * Create a 2.5D alpha-cutout accessory plane with shadow-casting customDepthMaterial for sockets.
 */
export function createCutoutProp(drawFn, {
  width = 0.6,
  height = 0.6,
  canvasSize = 256,
  anchor = [0.5, 0.5],
  offset = [0, 0, 0],
  shading = 'lit',
  roughness = 0.88,
  emissiveIntensity = 0,
  castShadow = true,
  receiveShadow = false,
  name = 'cutout_prop',
} = {}) {
  const size = Math.max(32, Math.round(canvasSize));
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (typeof drawFn === 'function') {
    drawFn(ctx, size, size);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;

  const geo = new THREE.PlaneGeometry(width, height);
  const anchorAliases = {
    center: [0.5, 0.5],
    bottom: [0.5, 0.0],
    top: [0.5, 1.0],
    left: [0.0, 0.5],
    right: [1.0, 0.5],
  };
  const resolvedAnchor =
    typeof anchor === 'string' ? (anchorAliases[anchor.toLowerCase()] ?? [0.5, 0.5]) : anchor;
  const rawAx = Array.isArray(resolvedAnchor) ? Number(resolvedAnchor[0]) : Number(resolvedAnchor?.x);
  const rawAy = Array.isArray(resolvedAnchor) ? Number(resolvedAnchor[1]) : Number(resolvedAnchor?.y);
  const ax = Number.isFinite(rawAx) ? rawAx : 0.5;
  const ay = Number.isFinite(rawAy) ? rawAy : 0.5;
  geo.translate((0.5 - ax) * width, (0.5 - ay) * height, 0);

  const mat = makeCutoutMaterial(tex, shading === 'flat', { roughness, emissiveIntensity });
  const depthMat = makeDepthMaterial(tex);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = name;
  mesh.position.set(Number(offset?.[0] ?? 0), Number(offset?.[1] ?? 0), Number(offset?.[2] ?? 0));
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
  mesh.customDepthMaterial = depthMat;
  mesh.userData.disposeProp = () => {
    geo.dispose();
    mat.dispose();
    depthMat.dispose();
    tex.dispose();
  };
  return mesh;
}

function smoothPulse(x, start, end, edge = 0.25) {
  if (x <= start || x >= end) return 0;
  const inU = Math.min(1, (x - start) / edge);
  const outU = Math.min(1, (end - x) / edge);
  return Math.min(smoothstep01(inU), smoothstep01(outU));
}

/**
 * Project a spherical point (lon, lat) in radians onto a 2D flat disc
 * after applying camera-relative spherical gaze rotation (yaw, pitch).
 */
function projectSpherePoint(lon, lat, yaw, pitch, cx, cy, rx, ry) {
  const cosLat = Math.cos(lat);
  const x0 = cosLat * Math.sin(lon);
  const y0 = Math.sin(lat);
  const z0 = cosLat * Math.cos(lon);

  const cosP = Math.cos(pitch);
  const sinP = Math.sin(pitch);
  const y1 = y0 * cosP - z0 * sinP;
  const z1 = y0 * sinP + z0 * cosP;

  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const x2 = x0 * cosY + z1 * sinY;
  const z2 = -x0 * sinY + z1 * cosY;

  return {
    x: cx + x2 * rx,
    y: cy - y1 * ry,
    z: z2,
    scaleX: Math.max(0.22, z2),
    scaleY: Math.max(0.45, 0.72 + 0.28 * z2),
    visible: z2 > 0.08,
  };
}

function traceCloakTorsoPath(ctx, tw, th, cloakLag = 0) {
  const topHalf = tw * 0.22;
  const botHalf = tw * 0.53;
  const lagPx = clamp(cloakLag, -0.18, 0.18) * tw;
  const rTop = tw * 0.13;
  const rBot = tw * 0.11;
  ctx.beginPath();
  ctx.moveTo(-topHalf + rTop, -th);
  ctx.lineTo(topHalf - rTop, -th);
  ctx.quadraticCurveTo(topHalf, -th, topHalf + rTop * 0.35, -th + rTop);
  ctx.lineTo(botHalf + lagPx - rBot * 0.15, -rBot);
  ctx.quadraticCurveTo(botHalf + lagPx, 0, botHalf + lagPx - rBot, 0);
  ctx.lineTo(-botHalf + lagPx + rBot, 0);
  ctx.quadraticCurveTo(-botHalf + lagPx, 0, -botHalf + lagPx + rBot * 0.15, -rBot);
  ctx.lineTo(-topHalf - rTop * 0.35, -th + rTop);
  ctx.quadraticCurveTo(-topHalf, -th, -topHalf + rTop, -th);
  ctx.closePath();
}

function drawDefaultHead25D(ctx, w, h, state, projectSphere) {
  ctx.clearRect(0, 0, w, h);

  const {
    name,
    blink,
    lookX,
    lookY,
    headColor,
    outlineColor,
    outlineWidth,
    ink,
    rxPx,
    ryPx,
  } = state;

  const cx = w * 0.5;
  const cy = h * 0.5;
  const yaw = lookX * 0.62;
  const pitch = -lookY * 0.42;

  const proj = (lon, lat) => projectSphere(lon, lat, yaw, pitch, cx, cy, rxPx, ryPx);

  // 1. Luminous snow-white minimalist disc (outline-free by default)
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(cx, cy, rxPx, ryPx, 0, 0, Math.PI * 2);
  ctx.fillStyle = headColor;
  ctx.fill();

  // Clip floating 3D-projected geometric icons strictly inside disc
  ctx.save();
  ctx.clip();

  const blinkAmt = typeof blink === 'boolean' ? (blink ? 1 : 0) : clamp(Number(blink ?? 0), 0, 1);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.fillStyle = ink;
  ctx.strokeStyle = ink;

  const drawDashEye = (pt, halfW = 16, thickness = 10) => {
    const hw = halfW * pt.scaleX;
    ctx.lineWidth = Math.max(5, thickness * pt.scaleY);
    ctx.beginPath();
    ctx.moveTo(pt.x - hw, pt.y);
    ctx.lineTo(pt.x + hw, pt.y);
    ctx.stroke();
  };

  const drawCapsuleEye = (pt, halfW = 9.5, halfH = 14) => {
    const hw = Math.max(3.5, halfW * pt.scaleX);
    const hh = Math.max(4, halfH * pt.scaleY);
    ctx.lineWidth = hw * 2;
    ctx.beginPath();
    ctx.moveTo(pt.x, pt.y - hh);
    ctx.lineTo(pt.x, pt.y + hh);
    ctx.stroke();
  };

  const drawFlatBrow = (pt, halfW = 16, tilt = 0, thickness = 8) => {
    const hw = halfW * pt.scaleX;
    const dy = Math.sin(tilt) * hw;
    ctx.lineWidth = Math.max(4, thickness * pt.scaleY);
    ctx.beginPath();
    ctx.moveTo(pt.x - hw, pt.y - dy);
    ctx.lineTo(pt.x + hw, pt.y + dy);
    ctx.stroke();
  };

  const eyeL = proj(-0.27, 0.05);
  const eyeR = proj(0.27, 0.05);
  const mouth = proj(0, -0.23);

  if (name === 'happy') {
    for (const pt of [eyeL, eyeR]) {
      if (!pt.visible) continue;
      if (blinkAmt > 0.6) {
        drawDashEye(pt);
      } else {
        ctx.lineWidth = 10 * pt.scaleY;
        ctx.beginPath();
        ctx.ellipse(pt.x, pt.y + 7 * pt.scaleY, 19 * pt.scaleX, 17 * pt.scaleY, 0, Math.PI * 1.15, Math.PI * 1.85);
        ctx.stroke();
      }
    }
    if (mouth.visible) {
      ctx.lineWidth = 7.5 * mouth.scaleY;
      ctx.beginPath();
      ctx.ellipse(mouth.x, mouth.y - 3 * mouth.scaleY, 22 * mouth.scaleX, 17 * mouth.scaleY, 0, 0.14 * Math.PI, 0.86 * Math.PI);
      ctx.stroke();
    }
  } else if (name === 'amazed') {
    for (const [idx, pt] of [eyeL, eyeR].entries()) {
      if (!pt.visible) continue;
      const s = idx === 0 ? -1 : 1;
      if (blinkAmt > 0.6) {
        drawDashEye(pt);
      } else {
        drawCapsuleEye(pt, 11.5, 16);
      }
      const brow = proj(s * 0.27, 0.28);
      if (brow.visible) drawFlatBrow(brow, 15, 0, 7.5);
    }
    if (mouth.visible) {
      ctx.lineWidth = 7.5 * mouth.scaleY;
      ctx.beginPath();
      ctx.ellipse(mouth.x, mouth.y + 6 * mouth.scaleY, 14 * mouth.scaleX, 19 * mouth.scaleY, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  } else if (name === 'effort') {
    for (const [idx, pt] of [eyeL, eyeR].entries()) {
      if (!pt.visible) continue;
      const s = idx === 0 ? -1 : 1;
      ctx.lineWidth = 10 * pt.scaleY;
      ctx.beginPath();
      ctx.moveTo(pt.x - 16 * s * pt.scaleX, pt.y - 12 * pt.scaleY);
      ctx.lineTo(pt.x + 13 * s * pt.scaleX, pt.y);
      ctx.lineTo(pt.x - 16 * s * pt.scaleX, pt.y + 12 * pt.scaleY);
      ctx.stroke();
    }
    if (mouth.visible) {
      ctx.lineWidth = 7.5 * mouth.scaleY;
      const mw = 21 * mouth.scaleX;
      ctx.beginPath();
      ctx.moveTo(mouth.x - mw, mouth.y);
      ctx.quadraticCurveTo(mouth.x - mw * 0.4, mouth.y - 9 * mouth.scaleY, mouth.x, mouth.y);
      ctx.quadraticCurveTo(mouth.x + mw * 0.4, mouth.y + 9 * mouth.scaleY, mouth.x + mw, mouth.y);
      ctx.stroke();
    }
  } else if (name === 'thinking') {
    if (eyeL.visible) drawDashEye(eyeL, 16, 10);
    if (eyeR.visible) {
      if (blinkAmt > 0.6) {
        drawDashEye(eyeR);
      } else {
        drawCapsuleEye(eyeR, 9.5, 13.5);
      }
    }
    const browL = proj(-0.27, 0.22);
    const browR = proj(0.27, 0.28);
    if (browL.visible) drawFlatBrow(browL, 16, 0, 7.5);
    if (browR.visible) drawFlatBrow(browR, 16, -0.08, 7.5);
    if (mouth.visible) {
      ctx.lineWidth = 7.5 * mouth.scaleY;
      ctx.beginPath();
      ctx.moveTo(mouth.x - 13 * mouth.scaleX, mouth.y + 3);
      ctx.lineTo(mouth.x + 17 * mouth.scaleX, mouth.y - 2 * mouth.scaleY);
      ctx.stroke();
    }
  } else if (name === 'sad') {
    for (const [idx, pt] of [eyeL, eyeR].entries()) {
      if (!pt.visible) continue;
      const s = idx === 0 ? -1 : 1;
      if (blinkAmt > 0.6) {
        drawDashEye(pt);
      } else {
        drawCapsuleEye(pt, 9, 9);
      }
      const brow = proj(s * 0.27, 0.23);
      if (brow.visible) drawFlatBrow(brow, 16, -0.28 * s, 7.5);
    }
    if (mouth.visible) {
      ctx.lineWidth = 7.5 * mouth.scaleY;
      ctx.beginPath();
      ctx.ellipse(mouth.x, mouth.y + 15 * mouth.scaleY, 19 * mouth.scaleX, 15 * mouth.scaleY, 0, Math.PI * 1.2, Math.PI * 1.8);
      ctx.stroke();
    }
  } else {
    // neutral
    for (const pt of [eyeL, eyeR]) {
      if (!pt.visible) continue;
      if (blinkAmt > 0.6) {
        drawDashEye(pt);
      } else {
        drawCapsuleEye(pt, 9.5, 13.5);
      }
    }
    if (mouth.visible) {
      ctx.lineWidth = 7.5 * mouth.scaleY;
      ctx.beginPath();
      ctx.ellipse(mouth.x, mouth.y - 2 * mouth.scaleY, 17 * mouth.scaleX, 13 * mouth.scaleY, 0, 0.18 * Math.PI, 0.82 * Math.PI);
      ctx.stroke();
    }
  }

  ctx.restore(); // unclip

  if (outlineWidth > 0) {
    ctx.beginPath();
    ctx.ellipse(cx, cy, rxPx, ryPx, 0, 0, Math.PI * 2);
    ctx.strokeStyle = outlineColor;
    ctx.lineWidth = outlineWidth;
    ctx.stroke();
  }

  ctx.restore();
}

export function createActorRig({
  materials = {},
  proportions = {},
  shading = 'lit',
  billboard = true,
  facing = 1,
  idleQuirks = true,
  outlineColor = null,
  outlineFn = null,
  faceRenderer = null,
  faceTheme = {},
  faceDecor = null,
  bodyDecor = null,
  lintRole = 'hero',
  castShadow = true,
  receiveShadow = false,
} = {}) {
  const p = { ...DEFAULT_PROPORTIONS, ...proportions };
  let styles = normalizeStyleSet(materials, shading);
  let customOutline = outlineColor;
  let currentFaceDecor = typeof faceDecor === 'function' ? faceDecor : null;
  let currentBodyDecor = typeof bodyDecor === 'function' ? bodyDecor : null;
  let decorVersion = 0;

  const themeState = {
    ink: faceTheme.ink ?? styles.accent.color ?? DEFAULT_INK,
    blush: faceTheme.blush ?? 'rgba(224, 122, 95, 0.45)',
    highlight: faceTheme.highlight ?? '#ffffff',
  };

  // World dimensions for layered 2.5D standee (1:1 square aspect matches 512x512 canvas)
  const bodyPlaneW = 1.32;
  const bodyPlaneH = 1.32;
  const pxPerUnit = 512 / bodyPlaneW;
  const bodyCanvasH = 512;
  const groundPxY = bodyCanvasH - 3;
  let currentAirLift = 0;

  const toCanvasX = (worldX) => 256 + worldX * pxPerUnit;
  const toCanvasY = (worldY) => groundPxY - (worldY - currentAirLift) * pxPerUnit;

  const root = new THREE.Group();
  root.name = 'actor_root';
  root.userData.lintRole = lintRole;
  root.userData.billboard = Boolean(billboard);

  const billboardGroup = new THREE.Group();
  billboardGroup.name = 'billboard_group';
  root.add(billboardGroup);

  const facingGroup = new THREE.Group();
  facingGroup.name = 'facing_group';
  facingGroup.scale.x = facing < 0 ? -1 : 1;
  billboardGroup.add(facingGroup);

  // Body 2.5D cutout layer
  const bodyCanvas = document.createElement('canvas');
  bodyCanvas.width = 512;
  bodyCanvas.height = bodyCanvasH;
  const bodyCtx = bodyCanvas.getContext('2d');
  const bodyTexture = new THREE.CanvasTexture(bodyCanvas);
  bodyTexture.colorSpace = THREE.SRGBColorSpace;
  bodyTexture.anisotropy = 4;

  const bodyGeo = new THREE.PlaneGeometry(bodyPlaneW, bodyPlaneH);
  let bodyMat = makeCutoutMaterial(bodyTexture, styles.torso.flat, {
    roughness: styles.torso.roughness ?? 0.88,
  });
  const bodyDepthMat = makeDepthMaterial(bodyTexture);
  const bodyPlane = new THREE.Mesh(bodyGeo, bodyMat);
  bodyPlane.name = 'body_plane';
  bodyPlane.position.set(0, bodyPlaneH * 0.5, 0);
  bodyPlane.castShadow = castShadow;
  bodyPlane.receiveShadow = receiveShadow;
  bodyPlane.customDepthMaterial = bodyDepthMat;
  facingGroup.add(bodyPlane);

  // Head 2.5D cutout layer
  const headRadiusX = p.headRadius * p.headScaleX;
  const headRadiusY = p.headRadius * p.headScaleY;
  const headMargin = 0.04;
  const headPlaneW = headRadiusX * 2 + headMargin * 2;
  const headPlaneH = headRadiusY * 2 + headMargin * 2;

  const headCanvas = document.createElement('canvas');
  headCanvas.width = 512;
  headCanvas.height = 512;
  const headCtx = headCanvas.getContext('2d');
  const headTexture = new THREE.CanvasTexture(headCanvas);
  headTexture.colorSpace = THREE.SRGBColorSpace;
  headTexture.anisotropy = 4;

  const headPivot = new THREE.Group();
  headPivot.name = 'head';
  const restNeckY = p.legLength + p.torsoHeight - 0.04;
  headPivot.position.set(0, restNeckY, 0.025);
  facingGroup.add(headPivot);

  const headGeo = new THREE.PlaneGeometry(headPlaneW, headPlaneH);
  let headMat = makeCutoutMaterial(headTexture, styles.head.flat, {
    emissiveIntensity: styles.head.emissiveIntensity ?? 0.34,
  });
  const headDepthMat = makeDepthMaterial(headTexture);
  const headPlane = new THREE.Mesh(headGeo, headMat);
  headPlane.name = 'head_plane';
  headPlane.position.set(0, headRadiusY, 0);
  headPlane.castShadow = castShadow;
  headPlane.receiveShadow = receiveShadow;
  headPlane.customDepthMaterial = headDepthMat;
  headPivot.add(headPlane);

  // 6 Stage Sockets
  const socketHeadTop = new THREE.Group();
  socketHeadTop.name = 'socket_head_top';
  socketHeadTop.position.set(0, headRadiusY * 2, 0.032);
  headPivot.add(socketHeadTop);

  const socketFace = new THREE.Group();
  socketFace.name = 'socket_face';
  socketFace.position.set(0, headRadiusY, 0.025);
  headPivot.add(socketFace);

  const socketChest = new THREE.Group();
  socketChest.name = 'socket_chest';
  socketChest.position.set(0, p.legLength + p.torsoHeight * 0.56, 0.025);
  facingGroup.add(socketChest);

  const socketBack = new THREE.Group();
  socketBack.name = 'socket_back';
  socketBack.position.set(0, p.legLength + p.torsoHeight * 0.54, -0.028);
  facingGroup.add(socketBack);

  const socketHandL = new THREE.Group();
  socketHandL.name = 'socket_hand_l';
  socketHandL.position.set(-p.torsoWidth * 0.65, p.legLength, 0.018);
  facingGroup.add(socketHandL);

  const socketHandR = new THREE.Group();
  socketHandR.name = 'socket_hand_r';
  socketHandR.position.set(p.torsoWidth * 0.65, p.legLength, 0.018);
  facingGroup.add(socketHandR);

  if (typeof outlineFn === 'function') {
    outlineFn(bodyPlane, 'torso');
    outlineFn(headPlane, 'head');
  }

  const shoulderX = p.torsoWidth * 0.24;
  const shoulderYRel = p.torsoHeight * 0.80;
  const hipX = p.torsoWidth * 0.20;

  function makeNeutralPoseState() {
    return {
      pelvisY: p.legLength,
      torsoTilt: 0,
      torsoSquashX: 1,
      torsoSquashY: 1,
      cloakLag: 0,
      headTilt: 0,
      headOffsetX: 0,
      headOffsetY: 0,
      footTiltL: 0,
      footTiltR: 0,
      limbs: {
        armL: { ctrl: [-0.09, -p.armLength * 0.5], end: [-0.10, -p.armLength] },
        armR: { ctrl: [0.09, -p.armLength * 0.5], end: [0.10, -p.armLength] },
        legL: { ctrl: [-0.02, -p.legLength * 0.5], end: [-0.01, -p.legLength] },
        legR: { ctrl: [0.02, -p.legLength * 0.5], end: [0.01, -p.legLength] },
      },
      idleFX: { blink: 0, lookX: 0, lookY: 0 },
    };
  }

  let poseState = makeNeutralPoseState();
  let exprState = {
    name: 'neutral',
    blink: 0,
    lookX: 0,
    lookY: 0,
    ink: themeState.ink,
    blush: themeState.blush,
    highlight: themeState.highlight,
  };
  let idleFX = { blink: 0, lookX: 0, lookY: 0 };

  let lastBodyKey = '';
  let lastHeadKey = '';

  function getOutlineHex() {
    return customOutline ?? styles.accent.color ?? DEFAULT_INK;
  }

  function redrawBody(force = false) {
    const ls = poseState.limbs;
    const key = [
      poseState.pelvisY.toFixed(3),
      poseState.torsoTilt.toFixed(3),
      poseState.torsoSquashX.toFixed(3),
      poseState.torsoSquashY.toFixed(3),
      poseState.cloakLag.toFixed(3),
      poseState.footTiltL.toFixed(3),
      poseState.footTiltR.toFixed(3),
      ls.armL.ctrl[0].toFixed(3), ls.armL.ctrl[1].toFixed(3), ls.armL.end[0].toFixed(3), ls.armL.end[1].toFixed(3),
      ls.armR.ctrl[0].toFixed(3), ls.armR.ctrl[1].toFixed(3), ls.armR.end[0].toFixed(3), ls.armR.end[1].toFixed(3),
      ls.legL.ctrl[0].toFixed(3), ls.legL.ctrl[1].toFixed(3), ls.legL.end[0].toFixed(3), ls.legL.end[1].toFixed(3),
      ls.legR.ctrl[0].toFixed(3), ls.legR.ctrl[1].toFixed(3), ls.legR.end[0].toFixed(3), ls.legR.end[1].toFixed(3),
      styles.torso.color, styles.pelvis.color, styles.limb.color, styles.extremity.color, styles.accent.color, getOutlineHex(),
      decorVersion,
    ].join('|');

    currentAirLift = Math.max(0, poseState.pelvisY - p.legLength);
    bodyPlane.position.y = bodyPlaneH * 0.5 + currentAirLift;

    const sinT = Math.sin(poseState.torsoTilt);
    const cosT = Math.cos(poseState.torsoTilt);
    const neckLocalY = (p.torsoHeight - 0.04) * poseState.torsoSquashY;
    const neckX = sinT * neckLocalY + poseState.headOffsetX;
    const neckY = poseState.pelvisY + cosT * neckLocalY + poseState.headOffsetY;
    headPivot.position.set(neckX, neckY, 0.025);
    headPivot.rotation.z = -poseState.torsoTilt + poseState.headTilt;

    const chestLocalY = p.torsoHeight * 0.56 * poseState.torsoSquashY;
    socketChest.position.set(sinT * chestLocalY, poseState.pelvisY + cosT * chestLocalY, 0.025);
    socketChest.rotation.z = -poseState.torsoTilt;
    socketBack.position.set(sinT * chestLocalY * 0.96, poseState.pelvisY + cosT * chestLocalY * 0.96, -0.028);
    socketBack.rotation.z = -poseState.torsoTilt;

    const sLeftX = -shoulderX * poseState.torsoSquashX * cosT + shoulderYRel * poseState.torsoSquashY * sinT;
    const sLeftY = poseState.pelvisY + shoulderYRel * poseState.torsoSquashY * cosT + shoulderX * poseState.torsoSquashX * sinT;
    const sRightX = shoulderX * poseState.torsoSquashX * cosT + shoulderYRel * poseState.torsoSquashY * sinT;
    const sRightY = poseState.pelvisY + shoulderYRel * poseState.torsoSquashY * cosT - shoulderX * poseState.torsoSquashX * sinT;

    socketHandL.position.set(sLeftX + ls.armL.end[0], sLeftY + ls.armL.end[1], 0.018);
    const tlx = ls.armL.end[0] - ls.armL.ctrl[0];
    const tly = ls.armL.end[1] - ls.armL.ctrl[1];
    if (tlx * tlx + tly * tly > 1e-8) {
      socketHandL.rotation.z = Math.atan2(tly, tlx);
    }

    socketHandR.position.set(sRightX + ls.armR.end[0], sRightY + ls.armR.end[1], 0.018);
    const trx = ls.armR.end[0] - ls.armR.ctrl[0];
    const try_ = ls.armR.end[1] - ls.armR.ctrl[1];
    if (trx * trx + try_ * try_ > 1e-8) {
      socketHandR.rotation.z = Math.atan2(try_, trx);
    }

    if (!force && key === lastBodyKey) return;
    lastBodyKey = key;

    const ctx = bodyCtx;
    ctx.clearRect(0, 0, bodyCanvas.width, bodyCanvas.height);
    const outline = getOutlineHex();
    const lw = p.outlineWidth;
    const footClearance = p.footRy > 0 ? p.footRy / pxPerUnit : (p.limbWidth * 0.5) / pxPerUnit;

    const drawCurvedLimb2D = (sx, sy, cxCtrl, cyCtrl, ex, ey, isLeg, footTilt = 0) => {
      const p0x = toCanvasX(sx);
      const p0y = toCanvasY(sy);
      const p1x = toCanvasX(cxCtrl);
      const p1y = toCanvasY(cyCtrl);
      const p2x = toCanvasX(ex);
      const p2y = toCanvasY(isLeg ? Math.max(footClearance, ey) : ey);

      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = styles.limb.color;
      ctx.lineWidth = p.limbWidth;
      ctx.beginPath();
      ctx.moveTo(p0x, p0y);
      ctx.quadraticCurveTo(p1x, p1y, p2x, p2y);
      ctx.stroke();

      if (isLeg && p.footRx > 0 && p.footRy > 0) {
        ctx.save();
        ctx.translate(p2x + p.footRx * 0.25, p2y);
        if (footTilt !== 0) ctx.rotate(footTilt);
        ctx.fillStyle = styles.extremity.color;
        ctx.strokeStyle = outline;
        ctx.lineWidth = lw * 0.7;
        ctx.beginPath();
        ctx.ellipse(0, 0, p.footRx, p.footRy, 0, 0, Math.PI * 2);
        ctx.fill();
        if (lw > 0) ctx.stroke();
        ctx.restore();
      } else if (!isLeg && p.handRadius > 0) {
        ctx.fillStyle = styles.extremity.color;
        ctx.strokeStyle = outline;
        ctx.lineWidth = lw * 0.7;
        ctx.beginPath();
        ctx.arc(p2x, p2y, p.handRadius, 0, Math.PI * 2);
        ctx.fill();
        if (lw > 0) ctx.stroke();
      }
      ctx.restore();
    };

    const hipY = poseState.pelvisY;
    drawCurvedLimb2D(
      -hipX, hipY,
      -hipX + ls.legL.ctrl[0], hipY + ls.legL.ctrl[1],
      -hipX + ls.legL.end[0], hipY + ls.legL.end[1],
      true, poseState.footTiltL,
    );
    drawCurvedLimb2D(
      hipX, hipY,
      hipX + ls.legR.ctrl[0], hipY + ls.legR.ctrl[1],
      hipX + ls.legR.end[0], hipY + ls.legR.end[1],
      true, poseState.footTiltR,
    );

    // Back-layer left arm
    drawCurvedLimb2D(
      sLeftX, sLeftY,
      sLeftX + ls.armL.ctrl[0], sLeftY + ls.armL.ctrl[1],
      sLeftX + ls.armL.end[0], sLeftY + ls.armL.end[1],
      false,
    );

    // Monument Valley geometric trapezoid cloak with restrained hem inertia drag
    ctx.save();
    ctx.translate(toCanvasX(0), toCanvasY(poseState.pelvisY));
    ctx.rotate(poseState.torsoTilt);
    ctx.scale(poseState.torsoSquashX, poseState.torsoSquashY);

    const tw = p.torsoWidth * pxPerUnit;
    const th = p.torsoHeight * pxPerUnit;

    traceCloakTorsoPath(ctx, tw, th, poseState.cloakLag);
    ctx.fillStyle = styles.torso.color;
    ctx.fill();

    if (styles.pelvis.color !== styles.torso.color) {
      ctx.save();
      ctx.clip();
      ctx.fillStyle = styles.pelvis.color;
      ctx.fillRect(-tw * 0.9, -th * 0.24, tw * 1.8, th * 0.30);
      ctx.restore();
    }

    if (typeof currentBodyDecor === 'function') {
      ctx.save();
      traceCloakTorsoPath(ctx, tw, th, poseState.cloakLag);
      ctx.clip();
      currentBodyDecor(ctx, tw, th, {
        pose: poseState,
        styles,
        pxPerUnit,
        cloakLag: poseState.cloakLag,
      });
      ctx.restore();
    }

    if (lw > 0) {
      traceCloakTorsoPath(ctx, tw, th, poseState.cloakLag);
      ctx.strokeStyle = outline;
      ctx.lineWidth = lw;
      ctx.stroke();
    }

    ctx.restore();

    // Front-layer right arm
    drawCurvedLimb2D(
      sRightX, sRightY,
      sRightX + ls.armR.ctrl[0], sRightY + ls.armR.ctrl[1],
      sRightX + ls.armR.end[0], sRightY + ls.armR.end[1],
      false,
    );

    bodyTexture.needsUpdate = true;
  }

  function redrawHead(force = false) {
    const rxPx = (headRadiusX / headPlaneW) * 512;
    const ryPx = (headRadiusY / headPlaneH) * 512;
    const outline = getOutlineHex();

    const effectiveBlink = Math.max(
      typeof exprState.blink === 'boolean' ? (exprState.blink ? 1 : 0) : Number(exprState.blink ?? 0),
      idleFX.blink,
    );
    const effectiveLookX = clamp(exprState.lookX + idleFX.lookX, -1, 1);
    const effectiveLookY = clamp(exprState.lookY + idleFX.lookY, -1, 1);

    const state = {
      ...exprState,
      blink: effectiveBlink,
      lookX: effectiveLookX,
      lookY: effectiveLookY,
      headColor: styles.head.color,
      outlineColor: outline,
      outlineWidth: p.outlineWidth,
      rxPx,
      ryPx,
    };

    const key = [
      state.name,
      effectiveBlink.toFixed(2),
      effectiveLookX.toFixed(3),
      effectiveLookY.toFixed(3),
      state.headColor,
      state.outlineColor,
      state.ink,
      state.blush,
      state.highlight,
      decorVersion,
    ].join('|');

    if (!force && key === lastHeadKey) return;
    lastHeadKey = key;

    const drawFn = typeof faceRenderer === 'function' ? faceRenderer : drawDefaultHead25D;
    drawFn(headCtx, headCanvas.width, headCanvas.height, state, projectSpherePoint);

    if (typeof currentFaceDecor === 'function') {
      const cx = headCanvas.width * 0.5;
      const cy = headCanvas.height * 0.5;
      const yaw = effectiveLookX * 0.62;
      const pitch = -effectiveLookY * 0.42;
      const proj = (lon, lat) => projectSpherePoint(lon, lat, yaw, pitch, cx, cy, rxPx, ryPx);
      headCtx.save();
      currentFaceDecor(headCtx, state, proj, headCanvas.width, headCanvas.height);
      headCtx.restore();
    }

    headTexture.needsUpdate = true;
  }

  /**
   * Pure deterministic pose evaluator: computes full skeletal/cloak state without side effects.
   */
  function computePoseState(name = 'idle', t = 0, opts = {}) {
    const amp = Number(opts.amplitude ?? 1);
    const speed = Number(opts.speed ?? 1);
    const phase = Number(t) * speed;
    const seed = Number(opts.seed ?? 0);
    const poseKey = String(name).toLowerCase();
    const s = makeNeutralPoseState();

    switch (poseKey) {
      case 'walk': {
        // Displacement-driven zero-slide gait: stance foot locks to ground, swing foot lifts light -> drops heavy with contact dip
        const strideLength = Math.max(0.12, Number(opts.strideLength ?? 0.44));
        const dir = Number(opts.direction ?? 1) < 0 ? -1 : 1;
        const dist = opts.distance !== undefined ? Math.abs(Number(opts.distance)) : Math.abs(phase) * strideLength * 0.9;
        const rawU = (dist / strideLength) % 1;
        const u = rawU < 0 ? rawU + 1 : rawU;
        const halfStep = strideLength * 0.25 * amp;

        const isFirstHalf = u < 0.5;
        const pStep = isFirstHalf ? u * 2 : (u - 0.5) * 2;
        const swingX = -halfStep + smoothstep01(pStep) * (halfStep * 2);
        const stanceX = halfStep - pStep * (halfStep * 2);
        const swingLift = Math.sin(Math.pow(pStep, 0.72) * Math.PI) * 0.095 * amp;

        // Contact dip right at foot strike (pStep near 0), gentle rise to mid-stance
        const contactDip = dampedImpulse(pStep * 0.34, 18, 0.54) * 0.032 * amp;
        const midRise = Math.sin(pStep * Math.PI) * 0.014 * amp;
        const py = p.legLength - contactDip + midRise;
        const squashY = 1 - contactDip * 0.9;
        const squashX = 1 / Math.sqrt(Math.max(0.85, squashY));

        const legLX = dir * (isFirstHalf ? stanceX : swingX);
        const legLY = -py + (isFirstHalf ? 0 : swingLift);
        const legRX = dir * (isFirstHalf ? swingX : stanceX);
        const legRY = -py + (isFirstHalf ? swingLift : 0);

        const swingArmRatio = (swingX / Math.max(0.01, halfStep)) * 0.14 * amp;
        const armSwingL = (isFirstHalf ? swingArmRatio : -swingArmRatio) * dir;
        const armSwingR = -armSwingL;

        s.pelvisY = py;
        s.torsoTilt = 0.075 * dir * amp;
        s.torsoSquashX = squashX;
        s.torsoSquashY = squashY;
        s.cloakLag = -0.055 * dir * amp;
        s.headTilt = -0.025 * dir * amp;
        s.limbs = {
          legL: {
            ctrl: [-0.025 + legLX * 0.48, -py * 0.48 + (isFirstHalf ? 0 : swingLift * 0.35)],
            end: [-0.02 + legLX, legLY],
          },
          legR: {
            ctrl: [0.025 + legRX * 0.48, -py * 0.48 + (isFirstHalf ? swingLift * 0.35 : 0)],
            end: [0.02 + legRX, legRY],
          },
          armL: { ctrl: [-0.09 + armSwingL * 0.65, -p.armLength * 0.48], end: [-0.08 + armSwingL, -p.armLength * 0.88] },
          armR: { ctrl: [0.09 + armSwingR * 0.65, -p.armLength * 0.48], end: [0.08 + armSwingR, -p.armLength * 0.88] },
        };
        break;
      }
      case 'run': {
        const w = phase * Math.PI * 2;
        const swing = Math.sin(w) * 0.24 * amp;
        const liftL = Math.max(0, -Math.cos(w)) * 0.14 * amp;
        const liftR = Math.max(0, Math.cos(w)) * 0.14 * amp;
        const bob = Math.abs(Math.sin(w)) * 0.048 * amp;
        const py = p.legLength + bob;
        s.pelvisY = py;
        s.torsoTilt = 0.18 * amp;
        s.cloakLag = -0.09 * amp;
        s.limbs = {
          legL: { ctrl: [-0.025 + swing * 0.55, -py * 0.4], end: [-0.02 + swing * 0.7, -py + liftL] },
          legR: { ctrl: [0.025 - swing * 0.55, -py * 0.4], end: [0.02 - swing * 0.7, -py + liftR] },
          armL: { ctrl: [-0.13 - swing * 0.85, -p.armLength * 0.35], end: [-0.1 - swing * 1.25, -p.armLength * 0.52] },
          armR: { ctrl: [0.13 + swing * 0.85, -p.armLength * 0.35], end: [0.1 + swing * 1.25, -p.armLength * 0.52] },
        };
        break;
      }
      case 'jump': {
        // 5-beat physics jump: crouch anticipation -> explosive launch -> hang time -> heavy squash landing -> spring settle
        const rawU = opts.progress !== undefined ? Number(opts.progress) : (((phase * 0.85) % 1 + 1) % 1);
        const u = clamp(rawU, 0, 1);

        let py = p.legLength;
        let sy = 1;
        let sx = 1;
        let tilt = 0;
        let cloak = 0;
        let armY = -p.armLength;
        let armCtrlY = -p.armLength * 0.5;
        let armX = 0.10;
        let legEndY = -p.legLength;
        let legOutX = 0.01;

        if (u < 0.20) {
          // 1. Crouch anticipation
          const c = smoothstep01(u / 0.20);
          py = p.legLength * lerp(1, 0.72, c * amp);
          sy = lerp(1, 0.84, c * amp);
          sx = lerp(1, 1.12, c * amp);
          tilt = 0.15 * c * amp;
          cloak = 0.03 * c * amp;
          armX = lerp(0.10, 0.17, c);
          armY = lerp(-p.armLength, -0.14, c);
          armCtrlY = lerp(-p.armLength * 0.5, -0.06, c);
          legEndY = -py;
          legOutX = lerp(0.01, 0.07, c);
        } else if (u < 0.32) {
          // 2. Explosive stretch launch
          const e = asymmetricEase((u - 0.20) / 0.12);
          py = p.legLength * lerp(0.72, 1.10, e);
          sy = lerp(0.84, 1.14, e);
          sx = lerp(1.12, 0.90, e);
          tilt = lerp(0.15, -0.06, e) * amp;
          cloak = lerp(0.03, -0.05, e) * amp;
          armX = lerp(0.17, 0.28, e);
          armY = lerp(-0.14, p.armLength * 0.72, e);
          armCtrlY = lerp(-0.06, p.armLength * 0.32, e);
          legEndY = -py * lerp(1, 0.86, e);
          legOutX = lerp(0.07, 0.08, e);
        } else if (u < 0.72) {
          // 3. Parabolic hang time
          const a = (u - 0.32) / 0.40;
          const arc = Math.sin(a * Math.PI);
          py = p.legLength * 1.06 + arc * 0.38 * amp;
          sy = lerp(1.06, 0.98, arc);
          sx = 1 / Math.sqrt(sy);
          tilt = -0.05 * (1 - a * 2) * amp;
          cloak = lerp(-0.05, 0.05, a) * amp;
          armX = 0.28 + arc * 0.04;
          armY = p.armLength * (0.68 + 0.22 * arc);
          armCtrlY = p.armLength * (0.28 + 0.15 * arc);
          legEndY = -p.legLength * (0.82 - 0.16 * arc);
          legOutX = 0.09 + 0.05 * arc;
        } else if (u < 0.86) {
          // 4. Heavy landing impact squash
          const sLand = asymmetricEase((u - 0.72) / 0.14);
          py = p.legLength * lerp(1.02, 0.70, sLand * amp);
          sy = lerp(1.02, 0.80, sLand * amp);
          sx = lerp(0.98, 1.15, sLand * amp);
          tilt = 0.13 * sLand * amp;
          cloak = 0.06 * sLand * amp;
          armX = lerp(0.28, 0.21, sLand);
          armY = lerp(p.armLength * 0.65, -0.18, sLand);
          armCtrlY = lerp(p.armLength * 0.28, -0.06, sLand);
          legEndY = -py;
          legOutX = lerp(0.09, 0.08, sLand);
        } else {
          // 5. Damped-spring settle recovery
          const r = (u - 0.86) / 0.14;
          const sp = dampedSpring(r * 0.42, 16, 0.45);
          py = p.legLength * (1 - 0.30 * sp * amp);
          sy = 1 - 0.20 * sp * amp;
          sx = 1 + 0.15 * sp * amp;
          tilt = 0.13 * sp * amp;
          cloak = 0.06 * sp * amp;
          armX = lerp(0.10, 0.21, clamp(Math.abs(sp), 0, 1));
          armY = lerp(-p.armLength, -0.18, clamp(sp, 0, 1));
          armCtrlY = lerp(-p.armLength * 0.5, -0.06, clamp(sp, 0, 1));
          legEndY = -py;
          legOutX = 0.01 + 0.07 * clamp(sp, 0, 1);
        }

        s.pelvisY = py;
        s.torsoTilt = tilt;
        s.torsoSquashX = sx;
        s.torsoSquashY = sy;
        s.cloakLag = cloak;
        s.headOffsetY = (sy - 1) * 0.08;
        s.limbs = {
          armL: { ctrl: [-armX * 0.82, armCtrlY], end: [-armX, armY] },
          armR: { ctrl: [armX * 0.82, armCtrlY], end: [armX, armY] },
          legL: { ctrl: [-legOutX * 1.1, legEndY * 0.48], end: [-legOutX, legEndY] },
          legR: { ctrl: [legOutX * 1.1, legEndY * 0.48], end: [legOutX, legEndY] },
        };
        break;
      }
      case 'push': {
        // 4-phase weighted heave: brace feet -> drop COG -> strain tremor & pulses -> release damped recoil
        const rawU = opts.progress !== undefined ? Number(opts.progress) : (((phase * 0.55) % 1 + 1) % 1);
        const u = clamp(rawU, 0, 1);

        let py = p.legLength;
        let tilt = 0;
        let headTilt = 0;
        let sy = 1;
        let sx = 1;
        let cloak = 0;
        let reachL = 0.30;
        let reachR = 0.34;
        let stanceSpread = 1;

        if (u < 0.18) {
          // 1. Plant & brace feet
          const b = smoothstep01(u / 0.18);
          py = p.legLength * lerp(1, 0.90, b);
          tilt = 0.14 * b * amp;
          headTilt = -0.06 * b * amp;
          reachL = lerp(0.10, 0.24, b);
          reachR = lerp(0.10, 0.28, b);
          stanceSpread = b;
        } else if (u < 0.35) {
          // 2. Drop COG & drive cloak weight forward
          const d = asymmetricEase((u - 0.18) / 0.17);
          py = p.legLength * lerp(0.90, 0.78, d);
          sy = lerp(1, 0.93, d);
          sx = lerp(1, 1.05, d);
          tilt = lerp(0.14, 0.37, d) * amp;
          headTilt = lerp(-0.06, -0.18, d) * amp;
          cloak = -0.055 * d * amp;
          reachL = lerp(0.24, 0.31, d);
          reachR = lerp(0.28, 0.35, d);
        } else if (u < 0.82) {
          // 3. Sustained heave with high-frequency strain tremor + heave surges
          const h = (u - 0.35) / 0.47;
          const pulse = Math.sin(h * Math.PI * 2) * 0.03 * amp;
          const tremor = Math.sin(phase * 28) * 0.014 * amp;
          py = p.legLength * (0.78 - 0.02 * Math.abs(pulse));
          sy = 0.93;
          sx = 1.05;
          tilt = 0.37 * amp + pulse + tremor;
          headTilt = -0.18 * amp - tremor * 0.6;
          cloak = -0.06 * amp + tremor;
          reachL = 0.31 + tremor * 0.5;
          reachR = 0.35 + tremor * 0.5;
        } else {
          // 4. Release with damped backward recoil
          const r = (u - 0.82) / 0.18;
          const sp = dampedSpring(r * 0.45, 15, 0.42);
          const rec = dampedImpulse(r * 0.45, 15, 0.42);
          py = p.legLength * lerp(0.78, 1.0, smoothstep01(r));
          sy = lerp(0.93, 1.0, smoothstep01(r));
          sx = lerp(1.05, 1.0, smoothstep01(r));
          tilt = (0.37 * sp - 0.12 * rec) * amp;
          headTilt = -0.18 * sp * amp;
          cloak = (-0.06 * sp + 0.07 * rec) * amp;
          reachL = lerp(0.10, 0.31, clamp(sp, 0, 1));
          reachR = lerp(0.10, 0.35, clamp(sp, 0, 1));
          stanceSpread = clamp(1 - smoothstep01(r), 0.15, 1);
        }

        s.pelvisY = py;
        s.torsoTilt = tilt;
        s.torsoSquashX = sx;
        s.torsoSquashY = sy;
        s.cloakLag = cloak;
        s.headTilt = headTilt;
        s.limbs = {
          legL: { ctrl: [-0.08 * stanceSpread, -py * 0.46], end: [-0.24 * stanceSpread, -py] },
          legR: { ctrl: [0.11 * stanceSpread, -py * 0.44], end: [0.15 * stanceSpread, -py] },
          armL: { ctrl: [reachL * 0.48, -0.06], end: [reachL, 0.02] },
          armR: { ctrl: [reachR * 0.48, -0.02], end: [reachR, 0.08] },
        };
        break;
      }
      case 'sit': {
        const py = p.legLength * 0.54;
        s.pelvisY = py;
        s.torsoTilt = -0.06 * amp;
        s.limbs = {
          legL: { ctrl: [0.06, -py * 0.2], end: [0.18, -py] },
          legR: { ctrl: [0.16, -py * 0.2], end: [0.28, -py] },
          armL: { ctrl: [-0.14, -p.armLength * 0.55], end: [-0.06, -p.armLength * 0.78] },
          armR: { ctrl: [0.14, -p.armLength * 0.55], end: [0.10, -p.armLength * 0.78] },
        };
        break;
      }
      case 'point': {
        const side = opts.hand === 'left' ? -1 : 1;
        s.torsoTilt = 0.08 * side * amp;
        s.cloakLag = -0.03 * side * amp;
        s.limbs = {
          legL: { ctrl: [-0.04, -p.legLength * 0.5], end: [-0.06, -p.legLength] },
          legR: { ctrl: [0.04, -p.legLength * 0.5], end: [0.06, -p.legLength] },
          armL: side < 0
            ? { ctrl: [-0.18, 0.04], end: [-0.36, 0.14] }
            : { ctrl: [-0.10, -p.armLength * 0.52], end: [-0.11, -p.armLength] },
          armR: side > 0
            ? { ctrl: [0.18, 0.04], end: [0.36, 0.14] }
            : { ctrl: [0.10, -p.armLength * 0.52], end: [0.11, -p.armLength] },
        };
        break;
      }
      case 'nod': {
        s.headOffsetY = Math.sin(phase * Math.PI * 2) * 0.025 * amp;
        s.headTilt = Math.sin(phase * Math.PI * 2) * 0.12 * amp;
        break;
      }
      case 'think': {
        const side = opts.hand === 'left' ? -1 : 1;
        s.headTilt = -0.10 * side * amp;
        s.limbs = {
          legL: { ctrl: [-0.02, -p.legLength * 0.5], end: [-0.03, -p.legLength] },
          legR: { ctrl: [0.02, -p.legLength * 0.5], end: [0.03, -p.legLength] },
          armL: side < 0
            ? { ctrl: [-0.22, -0.05], end: [-0.02, 0.12] }
            : { ctrl: [-0.10, -p.armLength * 0.52], end: [-0.09, -p.armLength] },
          armR: side > 0
            ? { ctrl: [0.22, -0.05], end: [0.02, 0.12] }
            : { ctrl: [0.10, -p.armLength * 0.52], end: [0.09, -p.armLength] },
        };
        break;
      }
      case 'squash': {
        const amount = Number(opts.amount ?? 0.22) * amp;
        const sy = Math.max(0.58, 1 - amount);
        const sx = 1 / Math.sqrt(sy);
        const py = p.legLength * sy;
        s.pelvisY = py;
        s.torsoSquashX = sx;
        s.torsoSquashY = sy;
        s.limbs = {
          legL: { ctrl: [-0.10, -py * 0.45], end: [-0.08, -py] },
          legR: { ctrl: [0.10, -py * 0.45], end: [0.08, -py] },
          armL: { ctrl: [-0.16, -p.armLength * 0.42], end: [-0.22, -p.armLength * 0.82] },
          armR: { ctrl: [0.16, -p.armLength * 0.42], end: [0.22, -p.armLength * 0.82] },
        };
        break;
      }
      case 'idle':
      default: {
        const quirksActive = idleQuirks && opts.quirks !== false;
        const breath = Math.sin(phase * 2.4);
        const bob = breath * 0.012 * amp;
        const py = p.legLength + bob;
        s.pelvisY = py;
        s.headTilt = Math.sin(phase * 1.1) * 0.04 * amp;

        let liftR = 0;
        let tiltR = 0;
        if (quirksActive) {
          const bMod = (((phase + seed * 1.37) % 4.8) + 4.8) % 4.8;
          const isBlink = (bMod >= 1.10 && bMod <= 1.24) || (bMod >= 1.34 && bMod <= 1.48);

          const gMod = (((phase + seed * 2.11) % 5.6) + 5.6) % 5.6;
          const glanceMain = smoothPulse(gMod, 1.8, 3.1, 0.30);
          const glancePeek = smoothPulse(gMod, 4.2, 5.1, 0.25);
          const qLookX = (glanceMain * 0.55 - glancePeek * 0.38) * amp;
          const qLookY = (glanceMain * 0.14 + glancePeek * 0.08) * amp;

          const fMod = (((phase + seed * 0.91) % 4.2) + 4.2) % 4.2;
          const tapEnv = smoothPulse(fMod, 2.2, 3.6, 0.25);
          if (tapEnv > 0) {
            const tapWave = Math.sin((fMod - 2.2) * Math.PI * 3.0);
            liftR = (0.014 + Math.max(0, tapWave) * 0.018) * tapEnv * amp;
            tiltR = tapWave * 0.24 * tapEnv * amp;
          }

          s.idleFX = {
            blink: isBlink ? 1 : 0,
            lookX: qLookX,
            lookY: qLookY,
          };
        }

        s.footTiltR = tiltR;
        const sway = breath * 0.02 * amp;
        s.limbs = {
          legL: { ctrl: [-0.02, -py * 0.5], end: [-0.01, -py] },
          legR: { ctrl: [0.02, -py * 0.5], end: [0.01 + liftR * 0.25, -py + liftR] },
          armL: { ctrl: [-0.10 - sway, -p.armLength * 0.5], end: [-0.11 - sway, -p.armLength] },
          armR: { ctrl: [0.10 + sway, -p.armLength * 0.5], end: [0.11 + sway, -p.armLength] },
        };
        break;
      }
    }
    return s;
  }

  function lerpPoseState(a, b, blend) {
    const isScalar = typeof blend === 'number';
    const rawU = clamp(isScalar ? blend : Number(blend?.rawU ?? 0), 0, 1);
    const wRoot = isScalar ? blend : Number(blend?.root ?? 0);
    const wBody = isScalar ? blend : Number(blend?.body ?? 0);
    const wFollow = isScalar ? blend : Number(blend?.follow ?? 0);

    const midArc = Math.sin(rawU * Math.PI);
    const armLDelta = Math.hypot(b.limbs.armL.end[0] - a.limbs.armL.end[0], b.limbs.armL.end[1] - a.limbs.armL.end[1]);
    const armRDelta = Math.hypot(b.limbs.armR.end[0] - a.limbs.armR.end[0], b.limbs.armR.end[1] - a.limbs.armR.end[1]);
    const delta = clamp(
      Math.abs(b.torsoTilt - a.torsoTilt) * 2.5 +
        Math.abs(b.pelvisY - a.pelvisY) * 4 +
        (armLDelta + armRDelta) * 1.4,
      0,
      1,
    );
    const dip = isScalar ? 0 : 0.022 * midArc * delta;

    const out = {
      pelvisY: lerp(a.pelvisY, b.pelvisY, wRoot) - dip,
      torsoTilt: lerp(a.torsoTilt, b.torsoTilt, wBody),
      torsoSquashX: lerp(a.torsoSquashX, b.torsoSquashX, wBody),
      torsoSquashY: lerp(a.torsoSquashY, b.torsoSquashY, wBody),
      cloakLag: lerp(a.cloakLag, b.cloakLag, wFollow),
      headTilt: lerp(a.headTilt, b.headTilt, wFollow),
      headOffsetX: lerp(a.headOffsetX, b.headOffsetX, wFollow),
      headOffsetY: lerp(a.headOffsetY, b.headOffsetY, wFollow),
      footTiltL: lerp(a.footTiltL, b.footTiltL, wRoot),
      footTiltR: lerp(a.footTiltR, b.footTiltR, wRoot),
      limbs: {},
      idleFX: {
        blink: Math.max(wFollow < 0.5 ? a.idleFX.blink : b.idleFX.blink, lerp(a.idleFX.blink, b.idleFX.blink, wFollow)),
        lookX: lerp(a.idleFX.lookX, b.idleFX.lookX, wFollow),
        lookY: lerp(a.idleFX.lookY, b.idleFX.lookY, wFollow),
      },
    };
    for (const k of ['armL', 'armR', 'legL', 'legR']) {
      const wLimb = k.startsWith('leg') ? wRoot : wBody;
      let cx = lerp(a.limbs[k].ctrl[0], b.limbs[k].ctrl[0], wLimb);
      let cy = lerp(a.limbs[k].ctrl[1], b.limbs[k].ctrl[1], wLimb);
      if (!isScalar && k === 'armL') {
        cx -= 0.04 * midArc * clamp(armLDelta * 2.5, 0, 1);
        cy -= 0.02 * midArc * delta;
      } else if (!isScalar && k === 'armR') {
        cx += 0.04 * midArc * clamp(armRDelta * 2.5, 0, 1);
        cy -= 0.02 * midArc * delta;
      }
      out.limbs[k] = {
        ctrl: [cx, cy],
        end: [
          lerp(a.limbs[k].end[0], b.limbs[k].end[0], wLimb),
          lerp(a.limbs[k].end[1], b.limbs[k].end[1], wLimb),
        ],
      };
    }
    return out;
  }

  function resolvePoseSpec(spec) {
    if (spec && spec.limbs) return spec;
    if (typeof spec === 'string') return computePoseState(spec, 0, {});
    return computePoseState(spec?.name ?? spec?.pose ?? 'idle', spec?.t ?? 0, spec?.opts ?? {});
  }

  function applyPoseState(nextState) {
    poseState = nextState;
    idleFX = nextState.idleFX ?? { blink: 0, lookX: 0, lookY: 0 };
    redrawBody();
    redrawHead();
  }

  function setPose(name = 'idle', t = 0, opts = {}) {
    applyPoseState(computePoseState(name, t, opts));
  }

  /**
   * Smoothly blend between two pose specs using 3-channel staggered S-curve + weight-shift dip by default.
   */
  function blendPose(fromSpec, toSpec, alpha = 0.5, { ease = 'staggered' } = {}) {
    const raw = clamp(Number(alpha ?? 0), 0, 1);
    const stateA = resolvePoseSpec(fromSpec);
    const stateB = resolvePoseSpec(toSpec);
    if (ease === 'linear') {
      applyPoseState(lerpPoseState(stateA, stateB, raw));
    } else if (ease === 'smooth') {
      applyPoseState(lerpPoseState(stateA, stateB, weightedSCurve(raw)));
    } else {
      applyPoseState(lerpPoseState(stateA, stateB, makeStaggeredBlend(raw)));
    }
  }

  /**
   * Deterministic multi-segment motion track: cross-blends adjacent segments cleanly via staggered S-curve + dip.
   * Each segment: { start, end, pose, opts?, transition = 0.42 } where opts can be an object or `(t, localT) => opts`.
   */
  function setMotionTrack(t, segments = []) {
    if (!Array.isArray(segments) || segments.length === 0) {
      setPose('idle', t);
      return null;
    }
    const time = Number(t ?? 0);
    let idx = segments.findIndex((seg) => time >= seg.start && time < seg.end);
    if (idx === -1) {
      idx = time < segments[0].start ? 0 : segments.length - 1;
    }
    const cur = segments[idx];
    const evalOpts = (seg) => (typeof seg.opts === 'function' ? seg.opts(time, time - seg.start) : (seg.opts ?? {}));
    const curState = computePoseState(cur.pose, time, evalOpts(cur));

    const tr = Number(cur.transition ?? 0.42);
    if (idx > 0 && tr > 0 && time - cur.start < tr) {
      const prev = segments[idx - 1];
      const prevState = computePoseState(prev.pose, time, evalOpts(prev));
      const blend = makeStaggeredBlend((time - cur.start) / tr);
      applyPoseState(lerpPoseState(prevState, curState, blend));
      return cur;
    }
    applyPoseState(curState);
    return cur;
  }

  /**
   * Deterministic velocity/acceleration inertia layer using finite differences & analytic spring recoil.
   * Safe for arbitrary `window.__renderAt(t)` timeline seeks.
   */
  function applyInertia(t, posFn, {
    dt = 0.05,
    strength = 1,
    stopAt = null,
    stopStrength = 1,
  } = {}) {
    if (typeof posFn !== 'function') return { vx: 0, ax: 0 };
    const time = Number(t ?? 0);
    const step = Math.max(0.01, Number(dt ?? 0.05));
    const x0 = Number(posFn(time) ?? 0);
    const x1 = Number(posFn(time - step) ?? x0);
    const x2 = Number(posFn(time - 2 * step) ?? x1);

    const vx = (x0 - x1) / step;
    const vxPrev = (x1 - x2) / step;
    const ax = (vx - vxPrev) / step;
    const s = Number(strength ?? 1);

    const tiltInertia = clamp(vx * 0.065 + ax * 0.012, -0.22, 0.22) * s;
    const cloakDrag = clamp(-vx * 0.06 - ax * 0.010, -0.16, 0.16) * s;
    const headLagX = clamp(-vx * 0.016, -0.036, 0.036) * s;

    let recoil = 0;
    if (stopAt !== null && time >= Number(stopAt)) {
      const recDir = Math.sign(vxPrev || vx || 1);
      recoil = dampedImpulse(time - Number(stopAt), 16, 0.40) * 0.16 * Number(stopStrength ?? 1) * recDir;
    }

    poseState.torsoTilt += tiltInertia - recoil;
    poseState.cloakLag += cloakDrag + recoil * 0.45;
    poseState.headOffsetX += headLagX - recoil * 0.08;
    poseState.headTilt -= tiltInertia * 0.35 - recoil * 0.3;

    redrawBody();
    return { vx, ax, recoil };
  }

  function setExpression(name = 'neutral', opts = {}) {
    exprState = {
      name: String(name || 'neutral').toLowerCase(),
      blink: opts.blink ?? 0,
      lookX: opts.lookX !== undefined ? clamp(Number(opts.lookX), -1, 1) : exprState.lookX,
      lookY: opts.lookY !== undefined ? clamp(Number(opts.lookY), -1, 1) : exprState.lookY,
      ink: opts.ink ?? themeState.ink,
      blush: opts.blush ?? themeState.blush,
      highlight: opts.highlight ?? themeState.highlight,
    };
    redrawHead();
  }

  /**
   * Blink-masked deterministic expression track: swaps expressions behind a brief quick blink.
   * Each segment: { start, end, expression, blinkMask = 0.09, opts? }
   */
  function setExpressionTrack(t, segments = []) {
    if (!Array.isArray(segments) || segments.length === 0) return null;
    const time = Number(t ?? 0);
    let idx = segments.findIndex((seg) => time >= seg.start && time < seg.end);
    if (idx === -1) {
      idx = time < segments[0].start ? 0 : segments.length - 1;
    }
    const cur = segments[idx];
    const evalOpts = (seg) => (typeof seg.opts === 'function' ? seg.opts(time, time - seg.start) : (seg.opts ?? {}));
    const prev = idx > 0 ? segments[idx - 1] : null;
    const next = idx + 1 < segments.length ? segments[idx + 1] : null;

    let maskBlink = 0;
    const curExpr = cur.expression ?? cur.name ?? 'neutral';
    if (prev && (prev.expression ?? prev.name ?? 'neutral') !== curExpr) {
      const half = Math.max(0.02, Number(cur.blinkMask ?? 0.09) * 0.5);
      if (time - cur.start <= half) maskBlink = 1;
    }
    if (next && (next.expression ?? next.name ?? 'neutral') !== curExpr) {
      const half = Math.max(0.02, Number(next.blinkMask ?? 0.09) * 0.5);
      if (cur.end - time <= half) maskBlink = 1;
    }

    const opts = evalOpts(cur);
    setExpression(curExpr, {
      ...opts,
      blink: Math.max(Number(opts.blink ?? 0), maskBlink),
    });
    return cur;
  }

  function setGaze(lookX = 0, lookY = 0) {
    exprState.lookX = clamp(Number(lookX ?? 0), -1, 1);
    exprState.lookY = clamp(Number(lookY ?? 0), -1, 1);
    redrawHead();
  }

  function setEyeLead(t, {
    triggerAt = 0,
    lead = 0.15,
    snap = 0.08,
    bodyDuration = 0.25,
    from = [0, 0],
    to = [0.65, 0.12],
  } = {}) {
    const time = Number(t ?? 0);
    const eyeU = snap > 0 ? easeOutCubic((time - triggerAt) / snap) : (time >= triggerAt ? 1 : 0);
    const fx = Number(from[0] ?? 0);
    const fy = Number(from[1] ?? 0);
    const tx = Number(to[0] ?? 0);
    const ty = Number(to[1] ?? 0);
    const lookX = clamp(fx + (tx - fx) * eyeU, -1, 1);
    const lookY = clamp(fy + (ty - fy) * eyeU, -1, 1);
    const bodyStart = triggerAt + Math.max(0, Number(lead));
    const bodyProgress = bodyDuration > 0
      ? smoothstep01((time - bodyStart) / bodyDuration)
      : (time >= bodyStart ? 1 : 0);

    idleFX = { blink: 0, lookX: 0, lookY: 0 };
    setGaze(lookX, lookY);
    return { bodyProgress, lookX, lookY };
  }

  function peekCamera(t, {
    at = 0,
    hold = 0.5,
    transition = 0.10,
    workGaze = [0.6, -0.08],
    cameraGaze = [0, 0],
    expression = null,
    workExpression = null,
  } = {}) {
    const time = Number(t ?? 0);
    const tr = Math.max(0.001, Number(transition));
    const hd = Math.max(0, Number(hold));
    const tInEnd = at + tr;
    const tHoldEnd = tInEnd + hd;
    const tOutEnd = tHoldEnd + tr;

    let weight = 0;
    if (time >= at && time < tInEnd) {
      weight = easeOutCubic((time - at) / tr);
    } else if (time >= tInEnd && time <= tHoldEnd) {
      weight = 1;
    } else if (time > tHoldEnd && time < tOutEnd) {
      weight = 1 - easeOutCubic((time - tHoldEnd) / tr);
    }

    const wx = Number(workGaze[0] ?? 0);
    const wy = Number(workGaze[1] ?? 0);
    const cx = Number(cameraGaze[0] ?? 0);
    const cy = Number(cameraGaze[1] ?? 0);
    const lookX = clamp(wx + (cx - wx) * weight, -1, 1);
    const lookY = clamp(wy + (cy - wy) * weight, -1, 1);

    idleFX = { blink: 0, lookX: 0, lookY: 0 };
    if (expression && weight > 0.35) {
      setExpression(expression, { lookX, lookY });
    } else if (workExpression && weight <= 0.35) {
      setExpression(workExpression, { lookX, lookY });
    } else {
      setGaze(lookX, lookY);
    }
    return { active: weight > 0.01, weight, lookX, lookY };
  }

  const _lookTargetVec = new THREE.Vector3();

  function lookAtWorld(worldTarget, camera = null, { maxAngle = 1.0 } = {}) {
    if (!worldTarget) return { lookX: exprState.lookX, lookY: exprState.lookY };
    if (camera) faceCamera(camera);
    facingGroup.updateMatrixWorld(true);

    if (worldTarget.isObject3D) {
      worldTarget.updateMatrixWorld(true);
      worldTarget.getWorldPosition(_lookTargetVec);
    } else if (Array.isArray(worldTarget)) {
      _lookTargetVec.set(Number(worldTarget[0] ?? 0), Number(worldTarget[1] ?? 0), Number(worldTarget[2] ?? 0));
    } else {
      _lookTargetVec.set(Number(worldTarget.x ?? 0), Number(worldTarget.y ?? 0), Number(worldTarget.z ?? 0));
    }

    facingGroup.worldToLocal(_lookTargetVec);
    const headLocalY = headPivot.position.y + headRadiusY;
    const dx = _lookTargetVec.x;
    const dy = _lookTargetVec.y - headLocalY;
    const dz = Math.max(0.08, _lookTargetVec.z);

    const yaw = Math.atan2(dx, dz);
    const pitch = Math.atan2(dy, Math.hypot(dx, dz));
    const scale = Math.max(0.1, Number(maxAngle ?? 1.0));
    const lookX = clamp(yaw / (0.62 * scale), -1, 1);
    const lookY = clamp(pitch / (0.42 * scale), -1, 1);

    setGaze(lookX, lookY);
    return { lookX, lookY };
  }

  const _pinTargetVec = new THREE.Vector3();
  const _alignTargetVec = new THREE.Vector3();

  function resolveWorldInput(input, outVec) {
    if (input?.isObject3D) {
      input.updateMatrixWorld(true);
      input.getWorldPosition(outVec);
    } else if (Array.isArray(input)) {
      outVec.set(Number(input[0] ?? 0), Number(input[1] ?? 0), Number(input[2] ?? 0));
    } else if (input && typeof input === 'object') {
      outVec.set(Number(input.x ?? 0), Number(input.y ?? 0), Number(input.z ?? 0));
    } else {
      outVec.set(0, 0, 0);
    }
    return outVec;
  }

  /**
   * Pin one or both curved stickman arms directly onto a 3D world contact point
   * (zero floating air-pushing regardless of prop height or camera angle).
   */
  function pinHandsToTarget(worldContact, {
    camera = null,
    weight = 1,
    hand = 'both',
    spreadY = 0.045,
    bend = 0.06,
    maxReachRatio = 1.25,
    adjustTilt = true,
  } = {}) {
    const w = clamp(Number(weight ?? 1), 0, 1);
    if (!worldContact || w <= 0) return { localX: 0, localY: 0, dist: 0, clamped: false };
    if (camera) faceCamera(camera);
    facingGroup.updateMatrixWorld(true);

    resolveWorldInput(worldContact, _pinTargetVec);
    facingGroup.worldToLocal(_pinTargetVec);
    const targetX = _pinTargetVec.x;
    const targetY = Math.max(0.02, _pinTargetVec.y);
    const dirX = Math.sign(targetX || 1);

    if (adjustTilt) {
      const uprightShoulderY = poseState.pelvisY + shoulderYRel * poseState.torsoSquashY;
      const heightGap = Math.max(0, uprightShoulderY - targetY);
      const drop = clamp(heightGap * 0.28, 0, p.legLength * 0.24) * w;
      const targetTilt = clamp(dirX * (0.24 + heightGap * 0.26), -0.52, 0.52);
      poseState.pelvisY = Math.max(p.legLength * 0.68, poseState.pelvisY - drop);
      poseState.torsoTilt = lerp(poseState.torsoTilt, targetTilt, w);
      poseState.headTilt = lerp(poseState.headTilt, -targetTilt * 0.42, w);

      // Keep legs planted on ground at new pelvisY
      const py = poseState.pelvisY;
      poseState.limbs.legL.end[1] = -py;
      poseState.limbs.legR.end[1] = -py;
      poseState.limbs.legL.ctrl[1] = -py * 0.46;
      poseState.limbs.legR.ctrl[1] = -py * 0.46;
    }

    const sinT = Math.sin(poseState.torsoTilt);
    const cosT = Math.cos(poseState.torsoTilt);
    const sLeftX = -shoulderX * poseState.torsoSquashX * cosT + shoulderYRel * poseState.torsoSquashY * sinT;
    const sLeftY = poseState.pelvisY + shoulderYRel * poseState.torsoSquashY * cosT + shoulderX * poseState.torsoSquashX * sinT;
    const sRightX = shoulderX * poseState.torsoSquashX * cosT + shoulderYRel * poseState.torsoSquashY * sinT;
    const sRightY = poseState.pelvisY + shoulderYRel * poseState.torsoSquashY * cosT - shoulderX * poseState.torsoSquashX * sinT;

    const maxReach = p.armLength * Math.max(0.5, Number(maxReachRatio ?? 1.25));
    let avgDist = 0;
    let anyClamped = false;
    let count = 0;

    const pinArm = (limbKey, sX, sY, yOff) => {
      let dx = targetX - sX;
      let dy = targetY + yOff - sY;
      let len = Math.hypot(dx, dy);
      if (len > maxReach && len > 1e-6) {
        const scale = maxReach / len;
        dx *= scale;
        dy *= scale;
        len = maxReach;
        anyClamped = true;
      }
      avgDist += len;
      count += 1;

      const slack = Math.max(0, 1 - len / maxReach);
      const arch = bend * (0.35 + 1.45 * slack);
      const safeLen = Math.max(1e-4, len);
      const ux = (-dy / safeLen) * dirX;
      const uy = (dx / safeLen) * dirX;
      const ctrlX = dx * 0.5 + ux * arch;
      const ctrlY = dy * 0.5 + uy * arch;

      const cur = poseState.limbs[limbKey];
      poseState.limbs[limbKey] = {
        ctrl: [lerp(cur.ctrl[0], ctrlX, w), lerp(cur.ctrl[1], ctrlY, w)],
        end: [lerp(cur.end[0], dx, w), lerp(cur.end[1], dy, w)],
      };
    };

    if (hand === 'left' || hand === 'both') {
      pinArm('armL', sLeftX, sLeftY, hand === 'both' ? spreadY * 0.5 : 0);
    }
    if (hand === 'right' || hand === 'both') {
      pinArm('armR', sRightX, sRightY, hand === 'both' ? -spreadY * 0.5 : 0);
    }

    redrawBody();
    return {
      localX: targetX,
      localY: targetY,
      dist: count > 0 ? avgDist / count : 0,
      clamped: anyClamped,
    };
  }

  /**
   * Constrain actor XZ stance distance relative to a 3D contact target so pushing never clips or over-reaches.
   */
  function alignToContact(worldContact, {
    idealDist = 0.36,
    minDist = 0.28,
    maxDist = 0.44,
    weight = 1,
  } = {}) {
    const w = clamp(Number(weight ?? 1), 0, 1);
    if (!worldContact || w <= 0) return { dist: 0 };
    resolveWorldInput(worldContact, _alignTargetVec);
    const dx = _alignTargetVec.x - root.position.x;
    const dz = _alignTargetVec.z - root.position.z;
    const d = Math.hypot(dx, dz);
    if (d < 1e-6) return { dist: 0 };

    const targetDist = d < minDist || d > maxDist ? idealDist : d;
    const shift = (d - targetDist) * w;
    if (Math.abs(shift) > 1e-5) {
      root.position.x += (dx / d) * shift;
      root.position.z += (dz / d) * shift;
    }
    return { dist: Math.hypot(_alignTargetVec.x - root.position.x, _alignTargetVec.z - root.position.z) };
  }

  function setFaceTheme(nextTheme = {}) {
    if (nextTheme.ink !== undefined) themeState.ink = nextTheme.ink;
    if (nextTheme.blush !== undefined) themeState.blush = nextTheme.blush;
    if (nextTheme.highlight !== undefined) themeState.highlight = nextTheme.highlight;
    setExpression(exprState.name, {
      blink: exprState.blink,
      ...themeState,
    });
  }

  function setFacing(dir = 1) {
    facingGroup.scale.x = Number(dir) < 0 ? -1 : 1;
  }

  function setLimb(limbName, ctrl, end) {
    if (!poseState.limbs[limbName]) return;
    const cur = poseState.limbs[limbName];
    poseState.limbs[limbName] = {
      ctrl: ctrl ? [Number(ctrl[0] ?? 0), Number(ctrl[1] ?? 0)] : cur.ctrl,
      end: end ? [Number(end[0] ?? 0), Number(end[1] ?? 0)] : cur.end,
    };
    redrawBody();
  }

  function resetPose() {
    applyPoseState(makeNeutralPoseState());
  }

  function setMaterial(newMaterials = {}, nextShading) {
    const prevBodyFlat = styles.torso.flat;
    const prevBodyRoughness = styles.torso.roughness ?? 0.88;
    const prevHeadFlat = styles.head.flat;
    const prevHeadEmissive = styles.head.emissiveIntensity ?? 0.34;
    styles = normalizeStyleSet(newMaterials, nextShading ?? shading);
    const nextBodyRoughness = styles.torso.roughness ?? 0.88;
    const nextHeadEmissive = styles.head.emissiveIntensity ?? 0.34;

    if (styles.torso.flat !== prevBodyFlat || nextBodyRoughness !== prevBodyRoughness) {
      bodyMat.dispose();
      bodyMat = makeCutoutMaterial(bodyTexture, styles.torso.flat, {
        roughness: nextBodyRoughness,
      });
      bodyPlane.material = bodyMat;
    }
    if (styles.head.flat !== prevHeadFlat || nextHeadEmissive !== prevHeadEmissive) {
      headMat.dispose();
      headMat = makeCutoutMaterial(headTexture, styles.head.flat, {
        emissiveIntensity: nextHeadEmissive,
      });
      headPlane.material = headMat;
    }
    redrawBody(true);
    redrawHead(true);
  }

  const socketMap = {
    headTop: socketHeadTop,
    head: socketHeadTop,
    face: socketFace,
    chest: socketChest,
    back: socketBack,
    handL: socketHandL,
    handR: socketHandR,
  };
  const outfitMounted = new Map();

  function releaseOutfitObject(obj, keepSet, shouldDispose) {
    if (!obj) return;
    if (obj.parent) obj.parent.remove(obj);
    if (!shouldDispose || keepSet.has(obj) || obj.userData?.shared) return;
    if (typeof obj.userData?.disposeProp === 'function') {
      obj.userData.disposeProp();
      return;
    }
    obj.traverse((node) => {
      if (node.geometry && typeof node.geometry.dispose === 'function') {
        node.geometry.dispose();
      }
      if (node.material) {
        if (Array.isArray(node.material)) {
          for (const m of node.material) {
            if (m && typeof m.dispose === 'function') m.dispose();
          }
        } else if (typeof node.material.dispose === 'function') {
          node.material.dispose();
        }
      }
      if (node.customDepthMaterial && typeof node.customDepthMaterial.dispose === 'function') {
        node.customDepthMaterial.dispose();
      }
    });
  }

  function setOutfit(outfit = null, { disposeReplaced = true } = {}) {
    if (outfit === null) {
      currentFaceDecor = null;
      currentBodyDecor = null;
      const emptyKeep = new Set();
      for (const obj of outfitMounted.values()) {
        releaseOutfitObject(obj, emptyKeep, disposeReplaced);
      }
      outfitMounted.clear();
      decorVersion += 1;
      redrawBody(true);
      redrawHead(true);
      return;
    }

    if (outfit.materials !== undefined) {
      setMaterial(outfit.materials, outfit.shading);
    }
    if ('faceDecor' in outfit) {
      currentFaceDecor = typeof outfit.faceDecor === 'function' ? outfit.faceDecor : null;
    }
    if ('bodyDecor' in outfit) {
      currentBodyDecor = typeof outfit.bodyDecor === 'function' ? outfit.bodyDecor : null;
    }

    if (outfit.sockets !== undefined) {
      const incoming = outfit.sockets || {};
      const keepSet = new Set();
      for (const val of Object.values(incoming)) {
        if (val && val.isObject3D) keepSet.add(val);
      }
      for (const obj of outfitMounted.values()) {
        releaseOutfitObject(obj, keepSet, disposeReplaced);
      }
      outfitMounted.clear();
      for (const [slotName, obj] of Object.entries(incoming)) {
        const targetSocket = socketMap[slotName];
        if (targetSocket && obj && obj.isObject3D) {
          const canonical = slotName === 'head' ? 'headTop' : slotName;
          targetSocket.add(obj);
          outfitMounted.set(canonical, obj);
        }
      }
    }

    decorVersion += 1;
    redrawBody(true);
    redrawHead(true);
  }

  const _rootWorldPos = new THREE.Vector3();
  const _camWorldPos = new THREE.Vector3();
  const _parentWorldQuat = new THREE.Quaternion();
  const _parentWorldEuler = new THREE.Euler(0, 0, 0, 'YXZ');

  function faceCamera(camera) {
    if (!camera || !root.userData.billboard) return;
    root.updateMatrixWorld(true);
    camera.updateMatrixWorld(true);
    root.getWorldPosition(_rootWorldPos);
    camera.getWorldPosition(_camWorldPos);
    const dx = _camWorldPos.x - _rootWorldPos.x;
    const dz = _camWorldPos.z - _rootWorldPos.z;
    if (dx * dx + dz * dz < 1e-8) return;
    const targetWorldYaw = Math.atan2(dx, dz);
    root.getWorldQuaternion(_parentWorldQuat);
    _parentWorldEuler.setFromQuaternion(_parentWorldQuat, 'YXZ');
    billboardGroup.rotation.y = targetWorldYaw - _parentWorldEuler.y;
  }

  root.userData.faceCamera = faceCamera;

  function dispose() {
    const emptyKeep = new Set();
    for (const obj of outfitMounted.values()) {
      releaseOutfitObject(obj, emptyKeep, true);
    }
    outfitMounted.clear();
    bodyGeo.dispose();
    bodyMat.dispose();
    bodyDepthMat.dispose();
    bodyTexture.dispose();
    headGeo.dispose();
    headMat.dispose();
    headDepthMat.dispose();
    headTexture.dispose();
  }

  redrawBody(true);
  redrawHead(true);

  return {
    root,
    joints: {
      billboard: billboardGroup,
      facing: facingGroup,
      body: bodyPlane,
      head: headPivot,
    },
    sockets: {
      headTop: socketHeadTop,
      head: socketHeadTop,
      face: socketFace,
      chest: socketChest,
      back: socketBack,
      handL: socketHandL,
      handR: socketHandR,
    },
    proportions: p,
    setPose,
    blendPose,
    setMotionTrack,
    applyInertia,
    dampedSpring,
    setLimb,
    setExpression,
    setExpressionTrack,
    setGaze,
    setEyeLead,
    peekCamera,
    lookAtWorld,
    pinHandsToTarget,
    alignToContact,
    setFacing,
    setFaceTheme,
    setMaterial,
    setOutfit,
    faceCamera,
    resetPose,
    dispose,
  };
}
