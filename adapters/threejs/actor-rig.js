import * as THREE from 'three';

const DEFAULT_PROPORTIONS = {
  headRadius: 0.22,
  torsoHeight: 0.58,
  torsoWidth: 0.34,
  torsoDepth: 0.22,
  limbRadius: 0.055,
  armLength: 0.52,
  legLength: 0.68,
};

function resolveMaterial(input, fallbackHex = '#d8d5ce') {
  if (input && input.isMaterial) return input;
  if (input && typeof input === 'object') {
    return new THREE.MeshStandardMaterial({
      color: '#d8d5ce',
      roughness: 0.78,
      metalness: 0.0,
      ...input,
    });
  }
  return new THREE.MeshStandardMaterial({
    color: fallbackHex,
    roughness: 0.78,
    metalness: 0.0,
  });
}

function normalizeMaterialSet(materials = {}) {
  if (materials && materials.isMaterial) {
    return {
      body: materials,
      head: materials,
      limb: materials,
      accent: materials,
    };
  }
  return {
    body: resolveMaterial(materials.body, '#d8d5ce'),
    head: resolveMaterial(materials.head ?? materials.body, '#e6e2da'),
    limb: resolveMaterial(materials.limb ?? materials.body, '#bcb8b0'),
    accent: resolveMaterial(materials.accent ?? materials.body, '#333333'),
  };
}

function makeCapsuleMesh(radius, totalLength, material, castShadow, receiveShadow) {
  const segLen = Math.max(0.02, totalLength - 2 * radius);
  const geo = new THREE.CapsuleGeometry(radius, segLen, 6, 14);
  const mesh = new THREE.Mesh(geo, material);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
  return mesh;
}

export function createActorRig({
  materials = {},
  proportions = {},
  outlineFn = null,
  lintRole = 'hero',
  castShadow = true,
  receiveShadow = true,
} = {}) {
  const p = { ...DEFAULT_PROPORTIONS, ...proportions };
  let mats = normalizeMaterialSet(materials);

  const root = new THREE.Group();
  root.name = 'actor_root';
  root.userData.lintRole = lintRole;

  const pelvis = new THREE.Group();
  pelvis.name = 'pelvis';
  pelvis.position.set(0, p.legLength, 0);
  root.add(pelvis);

  const torso = new THREE.Group();
  torso.name = 'torso';
  pelvis.add(torso);

  const torsoGeo = new THREE.CapsuleGeometry(p.torsoWidth * 0.45, Math.max(0.05, p.torsoHeight - p.torsoWidth * 0.9), 8, 16);
  torsoGeo.scale(1, 1, p.torsoDepth / Math.max(0.05, p.torsoWidth * 0.9));
  const torsoMesh = new THREE.Mesh(torsoGeo, mats.body);
  torsoMesh.position.set(0, p.torsoHeight * 0.5, 0);
  torsoMesh.castShadow = castShadow;
  torsoMesh.receiveShadow = receiveShadow;
  torso.add(torsoMesh);

  const head = new THREE.Group();
  head.name = 'head';
  head.position.set(0, p.torsoHeight + p.headRadius * 0.98, 0);
  torso.add(head);

  const headGeo = new THREE.SphereGeometry(p.headRadius, 20, 16);
  const headMesh = new THREE.Mesh(headGeo, mats.head);
  headMesh.castShadow = castShadow;
  headMesh.receiveShadow = receiveShadow;
  head.add(headMesh);

  const socketHead = new THREE.Group();
  socketHead.name = 'socket_head';
  socketHead.position.set(0, p.headRadius, 0);
  head.add(socketHead);

  const shoulderY = p.torsoHeight * 0.86;
  const shoulderX = p.torsoWidth * 0.6;

  const armL = new THREE.Group();
  armL.name = 'arm_l';
  armL.position.set(-shoulderX, shoulderY, 0);
  torso.add(armL);
  const armLMesh = makeCapsuleMesh(p.limbRadius, p.armLength, mats.limb, castShadow, receiveShadow);
  armLMesh.position.set(0, -p.armLength * 0.5, 0);
  armL.add(armLMesh);

  const socketHandL = new THREE.Group();
  socketHandL.name = 'socket_hand_l';
  socketHandL.position.set(0, -p.armLength, 0);
  armL.add(socketHandL);

  const armR = new THREE.Group();
  armR.name = 'arm_r';
  armR.position.set(shoulderX, shoulderY, 0);
  torso.add(armR);
  const armRMesh = makeCapsuleMesh(p.limbRadius, p.armLength, mats.limb, castShadow, receiveShadow);
  armRMesh.position.set(0, -p.armLength * 0.5, 0);
  armR.add(armRMesh);

  const socketHandR = new THREE.Group();
  socketHandR.name = 'socket_hand_r';
  socketHandR.position.set(0, -p.armLength, 0);
  armR.add(socketHandR);

  const hipX = p.torsoWidth * 0.28;

  const legL = new THREE.Group();
  legL.name = 'leg_l';
  legL.position.set(-hipX, 0, 0);
  pelvis.add(legL);
  const legLMesh = makeCapsuleMesh(p.limbRadius * 1.08, p.legLength, mats.limb, castShadow, receiveShadow);
  legLMesh.position.set(0, -p.legLength * 0.5, 0);
  legL.add(legLMesh);

  const legR = new THREE.Group();
  legR.name = 'leg_r';
  legR.position.set(hipX, 0, 0);
  pelvis.add(legR);
  const legRMesh = makeCapsuleMesh(p.limbRadius * 1.08, p.legLength, mats.limb, castShadow, receiveShadow);
  legRMesh.position.set(0, -p.legLength * 0.5, 0);
  legR.add(legRMesh);

  const partMeshes = [
    ['body', torsoMesh],
    ['head', headMesh],
    ['limb', armLMesh],
    ['limb', armRMesh],
    ['limb', legLMesh],
    ['limb', legRMesh],
  ];

  if (typeof outlineFn === 'function') {
    for (const [slot, mesh] of partMeshes) {
      outlineFn(mesh, slot);
    }
  }

  function resetPose() {
    pelvis.position.set(0, p.legLength, 0);
    pelvis.rotation.set(0, 0, 0);
    pelvis.scale.set(1, 1, 1);
    torso.rotation.set(0, 0, 0);
    head.rotation.set(0, 0, 0);
    armL.rotation.set(0, 0, 0);
    armR.rotation.set(0, 0, 0);
    legL.rotation.set(0, 0, 0);
    legR.rotation.set(0, 0, 0);
  }

  function setPose(name = 'idle', t = 0, opts = {}) {
    resetPose();
    const amp = Number(opts.amplitude ?? 1);
    const speed = Number(opts.speed ?? 1);
    const phase = Number(t) * speed;

    switch (String(name).toLowerCase()) {
      case 'walk': {
        const w = phase * Math.PI * 2;
        const swing = Math.sin(w) * 0.65 * amp;
        legL.rotation.x = swing;
        legR.rotation.x = -swing;
        armL.rotation.x = -swing * 0.75;
        armR.rotation.x = swing * 0.75;
        pelvis.position.y = p.legLength + Math.abs(Math.cos(w)) * 0.04 * amp;
        torso.rotation.y = Math.sin(w) * 0.08 * amp;
        break;
      }
      case 'jump': {
        const u = Math.max(0, Math.min(1, Number(opts.progress ?? (0.5 - 0.5 * Math.cos(phase * Math.PI)))));
        const arc = Math.sin(u * Math.PI);
        pelvis.position.y = p.legLength + arc * 0.6 * amp;
        armL.rotation.z = -(0.3 + arc * 1.4) * amp;
        armR.rotation.z = (0.3 + arc * 1.4) * amp;
        legL.rotation.x = -arc * 0.35 * amp;
        legR.rotation.x = arc * 0.25 * amp;
        break;
      }
      case 'nod': {
        head.rotation.x = Math.sin(phase * Math.PI * 2) * 0.32 * amp;
        break;
      }
      case 'point': {
        const side = opts.hand === 'left' ? 'left' : 'right';
        if (side === 'left') {
          armL.rotation.x = -1.35 * amp;
          armL.rotation.z = -0.15 * amp;
        } else {
          armR.rotation.x = -1.35 * amp;
          armR.rotation.z = 0.15 * amp;
        }
        torso.rotation.y = (side === 'left' ? 0.14 : -0.14) * amp;
        break;
      }
      case 'squash': {
        const amount = Number(opts.amount ?? 0.22) * amp;
        const sy = Math.max(0.55, 1 - amount);
        const srx = 1 / Math.sqrt(sy);
        pelvis.scale.set(srx, sy, srx);
        pelvis.position.y = p.legLength * sy;
        break;
      }
      case 'idle':
      default: {
        const breath = Math.sin(phase * 2.2);
        torso.rotation.x = breath * 0.03 * amp;
        armL.rotation.z = -0.08 - breath * 0.03 * amp;
        armR.rotation.z = 0.08 + breath * 0.03 * amp;
        head.rotation.y = Math.sin(phase * 1.1) * 0.06 * amp;
        break;
      }
    }
  }

  function setMaterial(newMaterials = {}) {
    mats = normalizeMaterialSet(newMaterials);
    torsoMesh.material = mats.body;
    headMesh.material = mats.head;
    armLMesh.material = mats.limb;
    armRMesh.material = mats.limb;
    legLMesh.material = mats.limb;
    legRMesh.material = mats.limb;
  }

  return {
    root,
    joints: { pelvis, torso, head, armL, armR, legL, legR },
    sockets: { head: socketHead, handL: socketHandL, handR: socketHandR },
    proportions: p,
    setPose,
    setMaterial,
    resetPose,
  };
}
