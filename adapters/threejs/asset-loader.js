import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';

let cachedAssetIndexPromise = null;
let sharedDracoLoader = null;

function getDracoLoader() {
  if (!sharedDracoLoader) {
    sharedDracoLoader = new DRACOLoader();
    sharedDracoLoader.setDecoderPath('/_ext_three/examples/jsm/libs/draco/');
  }
  return sharedDracoLoader;
}

async function fetchAssetIndex(baseUrl) {
  if (!cachedAssetIndexPromise) {
    const resolvedBase =
      baseUrl || (typeof location !== 'undefined' ? location.href : 'http://127.0.0.1/');
    const indexUrl = new URL('/assets-library/index.json', resolvedBase).href;
    cachedAssetIndexPromise = fetch(indexUrl)
      .then((res) => (res.ok ? res.json() : { hdri: {}, textures: {}, models: {} }))
      .catch(() => ({ hdri: {}, textures: {}, models: {} }));
  }
  return cachedAssetIndexPromise;
}

export function clearAssetIndexCache() {
  cachedAssetIndexPromise = null;
}

function toAbsAssetPath(rel, baseUrl) {
  const clean = String(rel).replace(/^\/+/, '');
  const resolvedBase =
    baseUrl || (typeof location !== 'undefined' ? location.href : 'http://127.0.0.1/');
  const path = clean.startsWith('assets-library/') ? `/${clean}` : `/assets-library/${clean}`;
  return new URL(path, resolvedBase).href;
}

export async function resolveAssetRef(ref, kind = 'models', baseUrl) {
  const resolvedBase =
    baseUrl || (typeof location !== 'undefined' ? location.href : 'http://127.0.0.1/');
  if (!ref || typeof ref !== 'string') {
    throw new Error(`Invalid asset reference for ${kind}: ${String(ref)}`);
  }
  const trimmed = ref.trim();
  const looksLikePath =
    trimmed.startsWith('/') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('./') ||
    trimmed.startsWith('../') ||
    trimmed.includes('/') ||
    /\.(hdr|exr|glb|gltf|png|jpg|jpeg|webp)$/i.test(trimmed);

  if (looksLikePath) {
    if (trimmed.startsWith('assets-library/')) {
      return new URL(`/${trimmed}`, resolvedBase).href;
    }
    return new URL(trimmed, resolvedBase).href;
  }

  const idx = await fetchAssetIndex(resolvedBase);
  const bucket = idx?.[kind];
  const entry = bucket?.[trimmed];
  if (!entry) {
    throw new Error(`Asset "${trimmed}" not found in /assets-library/index.json (${kind})`);
  }

  if (kind === 'textures') {
    const maps = {};
    for (const [slot, rel] of Object.entries(entry.maps || {})) {
      if (rel) maps[slot] = toAbsAssetPath(rel, resolvedBase);
    }
    return { dir: toAbsAssetPath(entry.dir || '', resolvedBase), maps };
  }

  if (!entry.file) {
    throw new Error(`Asset "${trimmed}" in ${kind} index is missing "file"`);
  }
  return toAbsAssetPath(entry.file, resolvedBase);
}

export async function loadHDRI(
  ref,
  renderer,
  {
    scene = null,
    baseUrl,
    asBackground = false,
    backgroundBlurriness = 0,
    backgroundIntensity = 1,
    environmentIntensity = 1,
  } = {}
) {
  if (!renderer) {
    throw new Error('loadHDRI requires a Three.js WebGLRenderer instance');
  }
  const url = await resolveAssetRef(ref, 'hdri', baseUrl);
  const loader = new RGBELoader();
  const equirect = await loader.loadAsync(url);
  equirect.mapping = THREE.EquirectangularReflectionMapping;

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const renderTarget = pmrem.fromEquirectangular(equirect);
  equirect.dispose();
  pmrem.dispose();

  const envMap = renderTarget.texture;
  if (scene) {
    scene.environment = envMap;
    if ('environmentIntensity' in scene) {
      scene.environmentIntensity = Number(environmentIntensity ?? 1);
    }
    if (asBackground) {
      scene.background = envMap;
      if ('backgroundBlurriness' in scene) {
        scene.backgroundBlurriness = Number(backgroundBlurriness ?? 0);
      }
      if ('backgroundIntensity' in scene) {
        scene.backgroundIntensity = Number(backgroundIntensity ?? 1);
      }
    }
  }

  return {
    envMap,
    renderTarget,
    dispose() {
      renderTarget.dispose();
    },
  };
}

function disposeObjectSubtree(root) {
  root.traverse((obj) => {
    if (obj.geometry && typeof obj.geometry.dispose === 'function') {
      obj.geometry.dispose();
    }
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (!mat) continue;
      for (const val of Object.values(mat)) {
        if (val && val.isTexture && typeof val.dispose === 'function') {
          val.dispose();
        }
      }
      if (typeof mat.dispose === 'function') {
        mat.dispose();
      }
    }
  });
}

export async function loadGLB(
  ref,
  {
    baseUrl,
    targetHeight = null,
    targetWidth = null,
    scale = 1,
    groundY = 0,
    centerXZ = true,
    rotateY = 0,
    castShadow = true,
    receiveShadow = true,
    materialOverrides = null,
    name = null,
  } = {}
) {
  const url = await resolveAssetRef(ref, 'models', baseUrl);
  const loader = new GLTFLoader();
  loader.setDRACOLoader(getDracoLoader());
  const gltf = await loader.loadAsync(url);

  const model = gltf.scene;
  if (rotateY) {
    model.rotation.y = Number(rotateY) || 0;
  }
  model.updateMatrixWorld(true);

  let box = new THREE.Box3().setFromObject(model);
  const rawSize = box.getSize(new THREE.Vector3());

  let normFactor = 1;
  if (Number(targetHeight) > 0 && rawSize.y > 1e-6) {
    normFactor = Number(targetHeight) / rawSize.y;
  } else if (Number(targetWidth) > 0 && rawSize.x > 1e-6) {
    normFactor = Number(targetWidth) / rawSize.x;
  }
  const finalScale = normFactor * (Number(scale) || 1);
  if (Number.isFinite(finalScale) && finalScale > 0 && Math.abs(finalScale - 1) > 1e-6) {
    model.scale.multiplyScalar(finalScale);
  }
  model.updateMatrixWorld(true);

  box = new THREE.Box3().setFromObject(model);
  const center = box.getCenter(new THREE.Vector3());
  if (centerXZ) {
    model.position.x -= center.x;
    model.position.z -= center.z;
  }
  if (groundY !== null && groundY !== undefined && Number.isFinite(Number(groundY))) {
    model.position.y += Number(groundY) - box.min.y;
  }
  model.updateMatrixWorld(true);
  box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());

  model.traverse((obj) => {
    if (!obj.isMesh) return;
    obj.castShadow = castShadow !== false;
    obj.receiveShadow = receiveShadow !== false;
    if (materialOverrides && typeof materialOverrides === 'object') {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (!mat) continue;
        if (materialOverrides.envMapIntensity !== undefined && 'envMapIntensity' in mat) {
          mat.envMapIntensity = Number(materialOverrides.envMapIntensity);
        }
        if (materialOverrides.roughness !== undefined && 'roughness' in mat) {
          mat.roughness = Number(materialOverrides.roughness);
        }
        if (materialOverrides.metalness !== undefined && 'metalness' in mat) {
          mat.metalness = Number(materialOverrides.metalness);
        }
        if (materialOverrides.color && mat.color?.set) {
          mat.color.set(materialOverrides.color);
        }
      }
    }
  });

  const root = new THREE.Group();
  root.name = name || 'glb_model';
  root.add(model);

  const animations = Array.isArray(gltf.animations) ? gltf.animations : [];
  const mixer = animations.length > 0 ? new THREE.AnimationMixer(model) : null;
  let activeClipIndex = -1;
  let activeAction = null;

  function setAnimationTime(clipRef = 0, timeSec = 0, { loop = true, timeScale = 1 } = {}) {
    if (!mixer || animations.length === 0) return;
    let idx = -1;
    if (typeof clipRef === 'number') {
      idx = Math.max(0, Math.min(animations.length - 1, Math.floor(clipRef)));
    } else if (typeof clipRef === 'string') {
      idx = animations.findIndex((c) => c.name === clipRef);
      if (idx < 0) idx = 0;
    } else {
      idx = 0;
    }

    if (idx !== activeClipIndex || !activeAction) {
      if (activeAction) activeAction.stop();
      activeClipIndex = idx;
      activeAction = mixer.clipAction(animations[idx]);
      activeAction.reset();
      activeAction.play();
    }
    activeAction.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
    activeAction.clampWhenFinished = !loop;

    const clipDur = Math.max(1e-4, animations[idx].duration || 1);
    const scaled = Math.max(0, (Number(timeSec) || 0) * (Number(timeScale) || 1));
    const t = loop ? scaled : Math.min(scaled, clipDur);
    mixer.setTime(t);
  }

  return {
    root,
    model,
    animations,
    mixer,
    size,
    setAnimationTime,
    dispose() {
      mixer?.stopAllAction();
      disposeObjectSubtree(model);
    },
  };
}

export async function loadPBRMaterial(
  refOrMaps,
  {
    baseUrl,
    repeat = [1, 1],
    color = '#ffffff',
    roughness = 1,
    metalness = 0,
    envMapIntensity = 1,
    side = THREE.FrontSide,
  } = {}
) {
  let mapUrls = {};
  if (typeof refOrMaps === 'string') {
    const resolved = await resolveAssetRef(refOrMaps, 'textures', baseUrl);
    mapUrls = typeof resolved === 'string' ? { map: resolved } : resolved.maps || {};
  } else if (refOrMaps && typeof refOrMaps === 'object') {
    const resolvedBase =
      baseUrl || (typeof location !== 'undefined' ? location.href : 'http://127.0.0.1/');
    for (const slot of ['map', 'normalMap', 'roughnessMap', 'aoMap']) {
      if (refOrMaps[slot]) {
        mapUrls[slot] = new URL(refOrMaps[slot], resolvedBase).href;
      }
    }
  }

  const texLoader = new THREE.TextureLoader();
  const [rx, ry] = Array.isArray(repeat) ? [Number(repeat[0]) || 1, Number(repeat[1]) || 1] : [1, 1];
  const textures = {};

  await Promise.all(
    Object.entries(mapUrls).map(async ([slot, url]) => {
      if (!url) return;
      const tex = await texLoader.loadAsync(url);
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(rx, ry);
      if (slot === 'map') {
        tex.colorSpace = THREE.SRGBColorSpace;
      }
      tex.needsUpdate = true;
      textures[slot] = tex;
    })
  );

  const material = new THREE.MeshStandardMaterial({
    color,
    roughness: Number(roughness ?? 1),
    metalness: Number(metalness ?? 0),
    envMapIntensity: Number(envMapIntensity ?? 1),
    side,
    ...(textures.map ? { map: textures.map } : {}),
    ...(textures.normalMap ? { normalMap: textures.normalMap } : {}),
    ...(textures.roughnessMap ? { roughnessMap: textures.roughnessMap } : {}),
    ...(textures.aoMap ? { aoMap: textures.aoMap } : {}),
  });

  return {
    material,
    textures,
    dispose() {
      for (const tex of Object.values(textures)) {
        tex.dispose?.();
      }
      material.dispose();
    },
  };
}
