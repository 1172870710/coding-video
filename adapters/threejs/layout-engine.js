import * as THREE from 'three';

const _tmpCenter = new THREE.Vector3();
const _tmpSupCenter = new THREE.Vector3();
const _tmpWorldDelta = new THREE.Vector3();
const _tmpWorldPos = new THREE.Vector3();
const _tmpParentInv = new THREE.Matrix4();
const _tmpRotScale = new THREE.Matrix3();
const _tmpCorners = Array.from({ length: 8 }, () => new THREE.Vector3());

export function getWorldBox(obj) {
  if (!obj) return new THREE.Box3();
  if (obj.isBox3) return obj.clone();
  obj.updateWorldMatrix(true, true);
  return new THREE.Box3().setFromObject(obj);
}

function shiftWorld(obj, delta) {
  if (!obj.parent) {
    obj.position.add(delta);
    obj.updateMatrixWorld(true);
    return;
  }
  obj.parent.updateWorldMatrix(true, false);
  _tmpParentInv.copy(obj.parent.matrixWorld).invert();
  _tmpRotScale.setFromMatrix4(_tmpParentInv);
  const localDelta = delta.clone().applyMatrix3(_tmpRotScale);
  obj.position.add(localDelta);
  obj.updateMatrixWorld(true);
}

export function placeOnTop(
  obj,
  support,
  { offsetX = 0, offsetZ = 0, gap = 0, align = 'center' } = {}
) {
  const objBox = getWorldBox(obj);
  const supBox = getWorldBox(support);
  objBox.getCenter(_tmpCenter);
  supBox.getCenter(_tmpSupCenter);

  let dx = offsetX;
  let dz = offsetZ;
  if (align === 'center') {
    dx = _tmpSupCenter.x + offsetX - _tmpCenter.x;
    dz = _tmpSupCenter.z + offsetZ - _tmpCenter.z;
  }
  const dy = supBox.max.y + gap - objBox.min.y;

  _tmpWorldDelta.set(dx, dy, dz);
  shiftWorld(obj, _tmpWorldDelta);
  return obj;
}

export function attachTo(
  obj,
  host,
  side = 'front',
  { gap = 0, offset = [0, 0, 0] } = {}
) {
  const objBox = getWorldBox(obj);
  const hostBox = getWorldBox(host);
  objBox.getCenter(_tmpCenter);
  hostBox.getCenter(_tmpSupCenter);

  const ox = Number(offset?.[0] ?? 0);
  const oy = Number(offset?.[1] ?? 0);
  const oz = Number(offset?.[2] ?? 0);

  let dx = _tmpSupCenter.x - _tmpCenter.x + ox;
  let dy = _tmpSupCenter.y - _tmpCenter.y + oy;
  let dz = _tmpSupCenter.z - _tmpCenter.z + oz;

  switch (String(side).toLowerCase()) {
    case 'top':
      dy = hostBox.max.y + gap - objBox.min.y + oy;
      break;
    case 'bottom':
      dy = hostBox.min.y - gap - objBox.max.y + oy;
      break;
    case 'left':
      dx = hostBox.min.x - gap - objBox.max.x + ox;
      break;
    case 'right':
      dx = hostBox.max.x + gap - objBox.min.x + ox;
      break;
    case 'back':
      dz = hostBox.min.z - gap - objBox.max.z + oz;
      break;
    case 'front':
    default:
      dz = hostBox.max.z + gap - objBox.min.z + oz;
      break;
  }

  _tmpWorldDelta.set(dx, dy, dz);
  shiftWorld(obj, _tmpWorldDelta);
  return obj;
}

export function placeOnSlope(
  obj,
  slopeOrigin,
  slopeDeg,
  distanceAlongSlope = 0,
  { axis = 'z', gap = 0 } = {}
) {
  const origin = new THREE.Vector3();
  if (slopeOrigin?.isObject3D) {
    slopeOrigin.updateWorldMatrix(true, false);
    slopeOrigin.getWorldPosition(origin);
  } else if (slopeOrigin?.isVector3) {
    origin.copy(slopeOrigin);
  } else if (Array.isArray(slopeOrigin)) {
    origin.set(Number(slopeOrigin[0] ?? 0), Number(slopeOrigin[1] ?? 0), Number(slopeOrigin[2] ?? 0));
  }

  // Reset rotation before measuring local bottom offset relative to obj's own origin
  obj.rotation.set(0, 0, 0);
  obj.updateWorldMatrix(true, true);
  obj.getWorldPosition(_tmpWorldPos);
  const unrotatedBox = getWorldBox(obj);
  const localMinY = unrotatedBox.min.y - _tmpWorldPos.y;

  const rad = THREE.MathUtils.degToRad(Number(slopeDeg) || 0);
  const tangent = new THREE.Vector3();
  const normal = new THREE.Vector3();

  if (String(axis).toLowerCase() === 'x') {
    tangent.set(Math.cos(rad), Math.sin(rad), 0);
    normal.set(-Math.sin(rad), Math.cos(rad), 0);
    obj.rotation.z = rad;
  } else {
    tangent.set(0, Math.sin(rad), Math.cos(rad));
    normal.set(0, Math.cos(rad), -Math.sin(rad));
    obj.rotation.x = -rad;
  }

  const targetWorld = origin
    .clone()
    .addScaledVector(tangent, Number(distanceAlongSlope) || 0)
    .addScaledVector(normal, gap - localMinY);

  obj.updateWorldMatrix(true, false);
  obj.getWorldPosition(_tmpWorldPos);
  _tmpWorldDelta.copy(targetWorld).sub(_tmpWorldPos);
  shiftWorld(obj, _tmpWorldDelta);
  return obj;
}

function resolveBox(target) {
  if (target?.isBox3) return target.clone();
  if (Array.isArray(target)) {
    const union = new THREE.Box3();
    for (const item of target) {
      if (item) union.union(getWorldBox(item));
    }
    return union;
  }
  return getWorldBox(target);
}

export function autoFrame(
  camera,
  target,
  {
    fill = 0.55,
    marginX = 0.08,
    yBand = [0.16, 0.72],
    azimuthDeg = 0,
    elevationDeg = 12,
    apply = true,
  } = {}
) {
  const box = resolveBox(target);
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  if (size.lengthSq() < 1e-8) {
    box.expandByScalar(0.5);
  }

  const az = THREE.MathUtils.degToRad(Number(azimuthDeg) || 0);
  const el = THREE.MathUtils.degToRad(Number(elevationDeg) || 0);
  const dir = new THREE.Vector3(
    Math.sin(az) * Math.cos(el),
    Math.sin(el),
    Math.cos(az) * Math.cos(el)
  ).normalize();

  const worldUp = new THREE.Vector3(0, 1, 0);
  const right = new THREE.Vector3().crossVectors(worldUp, dir);
  if (right.lengthSq() < 1e-6) {
    right.set(1, 0, 0);
  } else {
    right.normalize();
  }
  const camUp = new THREE.Vector3().crossVectors(dir, right).normalize();

  const { min, max } = box;
  _tmpCorners[0].set(min.x, min.y, min.z);
  _tmpCorners[1].set(min.x, min.y, max.z);
  _tmpCorners[2].set(min.x, max.y, min.z);
  _tmpCorners[3].set(min.x, max.y, max.z);
  _tmpCorners[4].set(max.x, min.y, min.z);
  _tmpCorners[5].set(max.x, min.y, max.z);
  _tmpCorners[6].set(max.x, max.y, min.z);
  _tmpCorners[7].set(max.x, max.y, max.z);

  let halfW = 0.001;
  let halfH = 0.001;
  let halfD = 0.001;
  const rel = new THREE.Vector3();
  for (const c of _tmpCorners) {
    rel.copy(c).sub(center);
    halfW = Math.max(halfW, Math.abs(rel.dot(right)));
    halfH = Math.max(halfH, Math.abs(rel.dot(camUp)));
    halfD = Math.max(halfD, Math.abs(rel.dot(dir)));
  }

  const yTop = Number(yBand?.[0] ?? 0.16);
  const yBot = Number(yBand?.[1] ?? 0.72);
  const bandHeight = Math.max(0.1, yBot - yTop);
  const yCenter = (yTop + yBot) * 0.5;
  const desiredVFrac = Math.max(0.08, Math.min(Number(fill) || 0.55, bandHeight * 0.96));
  const desiredHFrac = Math.max(0.1, 1 - 2 * Number(marginX ?? 0.08));

  let distance;
  let viewH;
  if (camera?.isOrthographicCamera) {
    const frustumW = Math.abs(camera.right - camera.left) || 10;
    const frustumH = Math.abs(camera.top - camera.bottom) || 10;
    const targetZoom = Math.min(
      (frustumH * desiredVFrac) / (2 * halfH),
      (frustumW * desiredHFrac) / (2 * halfW)
    );
    if (apply) {
      camera.zoom = targetZoom;
    }
    viewH = frustumH / targetZoom;
    distance = Math.max(halfD * 2 + 5, 10);
  } else {
    const vFov = THREE.MathUtils.degToRad(Number(camera?.fov ?? 35));
    const aspect = Number(camera?.aspect ?? 9 / 16);
    const tanHalfV = Math.tan(vFov * 0.5);
    const tanHalfH = tanHalfV * aspect;
    const dV = halfH / (desiredVFrac * tanHalfV) + halfD;
    const dH = halfW / (desiredHFrac * tanHalfH) + halfD;
    distance = Math.max(dV, dH);
    viewH = 2 * distance * tanHalfV;
  }

  // yCenter < 0.5 pushes subject higher on screen by lowering lookAt target along camUp
  const lookTarget = center.clone().addScaledVector(camUp, -(0.5 - yCenter) * viewH);
  const position = lookTarget.clone().addScaledVector(dir, distance);

  if (apply && camera) {
    camera.up.set(0, 1, 0);
    camera.position.copy(position);
    camera.lookAt(lookTarget);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
  }

  return { position, target: lookTarget, distance };
}
