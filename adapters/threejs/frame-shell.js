import * as THREE from 'three';
import { loadLookTokens, quantizeTime } from './token-loader.js';

export { loadLookTokens, quantizeTime };
export { getWorldBox, placeOnTop, attachTo, placeOnSlope, autoFrame } from './layout-engine.js';
export { createActorRig, createCutoutProp } from './actor-rig.js';
export {
  extrudeShape,
  createStaircase,
  latheProfile,
  repeatInstanced,
  createProceduralPBR,
  createProceduralEnv,
} from './scene-primitives.js';
export { buildTownKit, buildOrbitKit } from './world-kits/index.js';
export { loadHDRI, loadGLB, loadPBRMaterial, resolveAssetRef } from './asset-loader.js';
export { bootEpisode, aimAtScreenPoint, evaluateShotTime, normalizeEpisodeTimeline } from './episode-player.js';

const TONE_MAP = {
  none: THREE.NoToneMapping,
  aces: THREE.ACESFilmicToneMapping,
  neutral: THREE.NeutralToneMapping ?? THREE.NoToneMapping,
  reinhard: THREE.ReinhardToneMapping,
};

export function createCameraFromTokens(tokens = {}, aspect = 9 / 16) {
  const cfg = tokens?.camera ?? {};
  const type = String(cfg.type ?? cfg.projection ?? 'perspective').toLowerCase();
  const near = Number(cfg.near ?? 0.1);
  const far = Number(cfg.far ?? 200);

  let camera;
  if (type === 'orthographic' || type === 'ortho') {
    const orthoHeight = Number(
      cfg.ortho_scale ?? cfg.ortho_height ?? cfg.orthoHeight ?? cfg.frustum_height ?? 10
    );
    const halfH = orthoHeight / 2;
    const halfW = halfH * aspect;
    camera = new THREE.OrthographicCamera(-halfW, halfW, halfH, -halfH, near, far);
  } else {
    const fov = Number(cfg.fov ?? 35);
    camera = new THREE.PerspectiveCamera(fov, aspect, near, far);
  }

  if (Array.isArray(cfg.position) && cfg.position.length === 3) {
    camera.position.set(Number(cfg.position[0]), Number(cfg.position[1]), Number(cfg.position[2]));
  }
  const target = cfg.target ?? cfg.look_at ?? cfg.lookAt;
  if (Array.isArray(target) && target.length === 3) {
    camera.lookAt(Number(target[0]), Number(target[1]), Number(target[2]));
  }
  camera.updateProjectionMatrix();
  return camera;
}

export function applyRendererTokens(renderer, scene, tokens = {}) {
  if ('outputColorSpace' in renderer && THREE.SRGBColorSpace) {
    renderer.outputColorSpace = THREE.SRGBColorSpace;
  }
  const post = tokens?.postprocess ?? {};
  const toneKey = String(post.tone_mapping ?? post.toneMapping ?? 'none').toLowerCase();
  renderer.toneMapping = TONE_MAP[toneKey] ?? THREE.NoToneMapping;
  renderer.toneMappingExposure = Number(post.exposure ?? 1.0);

  if (post.shadows === true || tokens?.lighting?.shadows === true) {
    renderer.shadowMap.enabled = true;
  }

  const bg = tokens?.palette?.bg;
  if (bg && scene) {
    scene.background = new THREE.Color(bg);
    renderer.setClearColor(bg, 1);
  }

  const rawBloom = post.bloom ?? {};
  const bloom = {
    enabled: rawBloom.enabled === true,
    strength: Number(rawBloom.strength ?? 0),
    threshold: Number(rawBloom.threshold ?? 0.9),
    radius: Number(rawBloom.radius ?? 0.2),
  };

  return { bloom };
}

export async function bootThreeApp({ buildScene, tokensUrl, timelineUrl, canvas } = {}) {
  const tokens = tokensUrl ? await loadLookTokens(tokensUrl) : {};
  let timeline = { duration: 0, fps: 30, width: 1080, height: 1920, shots: [] };
  if (timelineUrl) {
    const res = await fetch(timelineUrl);
    if (!res.ok) {
      throw new Error(`Failed to load timeline (${res.status}): ${timelineUrl}`);
    }
    timeline = await res.json();
  }

  const params = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams();
  const baseW = Number(timeline?.width ?? 1080);
  const baseH = Number(timeline?.height ?? 1920);
  const width = Number(params.get('width')) || baseW;
  const height = Math.round((width * baseH) / baseW);

  const targetCanvas = canvas ?? document.querySelector('#frame') ?? document.querySelector('canvas');
  if (!targetCanvas) {
    throw new Error('bootThreeApp requires a canvas element (#frame or canvas).');
  }

  const renderer = new THREE.WebGLRenderer({
    canvas: targetCanvas,
    antialias: true,
    preserveDrawingBuffer: true,
  });
  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);

  const scene = new THREE.Scene();
  const camera = createCameraFromTokens(tokens, width / height);
  const post = applyRendererTokens(renderer, scene, tokens);

  const controller = await buildScene({
    THREE,
    renderer,
    scene,
    camera,
    tokens,
    timeline,
    post,
    width,
    height,
  });

  const maxDuration = Number(timeline?.duration) > 0 ? Number(timeline.duration) : Infinity;

  function renderAt(time) {
    const clamped = Math.max(0, Math.min(Number(time) || 0, maxDuration));
    const qt = quantizeTime(clamped, tokens);
    const shot = Array.isArray(timeline?.shots)
      ? timeline.shots.find((s) => qt < s.end) ?? timeline.shots.at(-1) ?? null
      : null;
    const meta = { rawTime: clamped, shot, timeline, tokens };
    if (typeof controller === 'function') {
      controller(qt, meta);
    } else if (controller && typeof controller.update === 'function') {
      controller.update(qt, meta);
    }
    scene.traverse((obj) => {
      if (obj.userData?.billboard && typeof obj.userData.faceCamera === 'function') {
        obj.userData.faceCamera(camera);
      }
    });
    if (controller && typeof controller.render === 'function') {
      controller.render(qt, meta);
    } else {
      renderer.render(scene, camera);
    }
    return { t: qt, rawTime: clamped, shot: shot?.id ?? null };
  }

  if (typeof window !== 'undefined') {
    window.__renderAt = renderAt;
    window.__codeVideo = { renderer: 'threejs', scene, camera, threeRenderer: renderer, tokens, timeline, canvas: targetCanvas, THREE };
    window.addEventListener('hf-seek', ({ detail }) => renderAt(detail?.time ?? 0));
  }

  renderAt(0);
  return { renderer, scene, camera, tokens, timeline, post, renderAt };
}
