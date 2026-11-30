// Reusable Three.js Inverted-Hull Broken Charcoal/Pencil Outline Shader
// Driven by look-tokens.json (zero project-specific hardcoding)

export function createBrokenPencilOutlineMaterial(THREE, tokens, options = {}) {
  const thickness = options.thickness ?? 0.024;
  const breakAmount = options.breakAmount ?? 0.30;
  const opacity = options.opacity ?? 0.92;
  const colorHex = options.color ?? (tokens?.palette?.shadow || '#1b2130');

  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    uniforms: {
      uThick: { value: thickness },
      uColor: { value: new THREE.Color(colorHex) },
      uBreak: { value: breakAmount },
      uOpacity: { value: opacity }
    },
    vertexShader: `
      uniform float uThick;
      varying vec3 vObjPos;
      void main() {
        vObjPos = position;
        float press = 0.78 + 0.38 * sin(position.x * 11.0 + position.y * 9.0 + position.z * 7.0);
        vec3 displaced = position + normal * (uThick * press);
        vec4 instancePosition = vec4(displaced, 1.0);
        #ifdef USE_INSTANCING
          instancePosition = instanceMatrix * instancePosition;
        #endif
        gl_Position = projectionMatrix * modelViewMatrix * instancePosition;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uBreak;
      uniform float uOpacity;
      varying vec3 vObjPos;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
                   mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
      }
      void main() {
        vec2 sc = gl_FragCoord.xy;
        float tooth = noise(sc * 0.55) * 0.6 + noise(sc * 1.4) * 0.4;
        float skip = noise(vObjPos.xy * 6.5 + vObjPos.zz * 5.0);
        float alpha = smoothstep(uBreak * 0.55, uBreak * 0.55 + 0.32, skip) * (0.62 + 0.38 * tooth);
        if (alpha < 0.12) discard;
        gl_FragColor = vec4(uColor, alpha * uOpacity);
      }
    `
  });
}
