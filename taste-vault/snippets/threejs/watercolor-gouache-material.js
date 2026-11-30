/**
 * Optional watercolor gouache material with soft value bands, pigment grain,
 * wet-edge pooling and a restrained rim. Pigments default to the look tokens.
 */
export function createWatercolorGouacheMaterial(THREE, tokens, options = {}) {
  const { palette, material } = tokens;
  const {
    lit: litHex = palette.ink,
    mid: midHex = palette.surface,
    shadow: shadowHex = palette.shadow,
    rim: rimHex = palette.accent ?? palette.ink,
    granulation: granAmt = material?.grain_amount ?? 0.085,
    specular: specAmt = 0,
    lightDirection = [0.55, 0.72, 0.42],
  } = options;
  const sunDirection = new THREE.Vector3(...lightDirection).normalize();
  return new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: sunDirection },
      uLit: { value: new THREE.Color(litHex) },
      uMid: { value: new THREE.Color(midHex) },
      uShadow: { value: new THREE.Color(shadowHex) },
      uRim: { value: new THREE.Color(rimHex) },
      uGran: { value: granAmt },
      uSpec: { value: specAmt }
    },
    vertexShader: `
      varying vec3 vN;
      varying vec3 vWPos;
      varying vec3 vV;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWPos = wp.xyz;
        vN = normalize(mat3(modelMatrix) * normal);
        vV = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uSunDir, uLit, uMid, uShadow, uRim;
      uniform float uGran, uSpec;
      varying vec3 vN, vWPos, vV;

      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
                   mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
      }
      float fbm(vec2 p) {
        return noise(p) * 0.55 + noise(p * 2.13 + 4.7) * 0.30 + noise(p * 4.41 + 9.2) * 0.15;
      }

      void main() {
        vec3 N = normalize(vN);
        vec3 V = normalize(vV);
        vec2 brushUV = vWPos.xy * 1.45 + vWPos.zy * 0.95;
        float gran = fbm(brushUV);
        float brushBias = (gran - 0.5) * 0.22;

        float ndl = dot(N, uSunDir) + brushBias;
        float s1 = smoothstep(-0.28, 0.22, ndl);
        float s2 = smoothstep(0.24, 0.72, ndl);

        vec3 col = mix(uShadow, uMid, s1);
        col = mix(col, uLit, s2);

        // Soft wet-edge pigment pooling along terminator band
        float edgePool = exp(-pow((ndl - 0.02) * 4.8, 2.0)) * 0.07;
        col *= (1.0 - edgePool);

        // Watercolor granulation pigment variation
        col *= (1.0 + (gran - 0.5) * uGran);

        // Warm BotW sunlit Fresnel rim highlight
        float rim = pow(1.0 - max(dot(N, V), 0.0), 2.8) * smoothstep(-0.3, 0.6, ndl);
        col = mix(col, uRim, rim * 0.30);

        // Optional painterly specular dab
        if (uSpec > 0.01) {
          float sp = smoothstep(0.62, 0.85, pow(max(dot(reflect(-uSunDir, N), V), 0.0), 14.0));
          col += uRim * sp * uSpec;
        }

        // Gentle pastel watercolor wash softening
        float lum = dot(col, vec3(0.299, 0.587, 0.114));
        col = mix(col, vec3(lum), 0.15);
        col = mix(col, vec3(0.96, 0.94, 0.89), 0.06);

        gl_FragColor = vec4(col, 1.0);
      }
    `
  });
}
