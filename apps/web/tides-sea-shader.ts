const VERTEX_SHADER = `attribute vec2 aCorner;
void main() { gl_Position = vec4(aCorner, 0.0, 1.0); }`;

const FRAGMENT_SHADER = `precision highp float;
uniform vec2 uResolution;
uniform float uTime;
uniform vec2 uPointer;
uniform float uEnergy;
uniform float uHorizon;
uniform vec3 uAbyss;
uniform vec3 uDeep;
uniform vec3 uTide;
uniform vec3 uShallow;
uniform vec3 uCream;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

float valueNoise(vec2 p) {
  vec2 cell = floor(p);
  vec2 inside = fract(p);
  vec2 blend = inside * inside * (3.0 - 2.0 * inside);
  float bottom = mix(hash(cell), hash(cell + vec2(1.0, 0.0)), blend.x);
  float top = mix(hash(cell + vec2(0.0, 1.0)), hash(cell + vec2(1.0, 1.0)), blend.x);
  return mix(bottom, top, blend.y);
}

float fbm(vec2 p) {
  float total = 0.0;
  float amplitude = 0.5;
  for (int octave = 0; octave < 5; octave++) {
    total += amplitude * valueNoise(p);
    p = p * 2.03 + vec2(1.7, 9.2);
    amplitude *= 0.5;
  }
  return total;
}

float sky(vec2 uv, float depth) {
  float glow = exp(depth * 9.0) * 0.55 + exp(depth * 90.0) * 0.9;
  float clouds = fbm(vec2(uv.x * 3.0 + uTime * 0.03, uv.y * 7.0 - uTime * 0.02)) * 0.35 * smoothstep(0.0, 0.45, -depth);
  return 0.1 + glow + clouds;
}

float water(vec2 uv, float depth) {
  float perspective = 1.0 / (depth * 4.0 + 0.05);
  vec2 q = vec2((uv.x - 0.5) * perspective * 0.9, perspective * 1.4);
  q += vec2(uTime * 0.05, -uTime * (0.4 + uEnergy * 0.12));
  vec2 warp = vec2(fbm(q * 0.7 + uTime * 0.06), fbm(q * 0.7 + 3.1 - uTime * 0.05));
  float height = fbm(q * 1.3 + warp * (1.8 + uEnergy * 0.3));
  float swell = sin(q.y * 1.6 + height * 5.0 - uTime * 1.4) * 0.5 + 0.5;
  vec2 aspect = vec2(uResolution.x / uResolution.y, 1.0);
  float reach = distance(uv * aspect, uPointer * aspect);
  float ripple = sin(reach * 40.0 - uTime * 4.0) * exp(-reach * 9.0) * (0.05 + uEnergy * 0.08);
  float wave = height * 0.75 + swell * 0.4 + ripple;
  float far = smoothstep(0.0, 0.6, depth);
  float crest = smoothstep(0.78, 0.98, wave);
  float glint = pow(max(wave, 0.0), 7.0) * (1.0 - far) * 2.4;
  return mix(0.62, 0.16, far) * wave + crest * (1.0 - far * 0.6) + glint + exp(-depth * 12.0) * 0.7;
}

float brightness(vec2 uv) {
  float depth = uHorizon - uv.y;
  if (depth <= 0.0) return sky(uv, depth);
  return water(uv, depth);
}

vec3 ramp(float level) {
  float x = clamp(level, 0.0, 1.5);
  vec3 shade = mix(uAbyss, uDeep, smoothstep(0.0, 0.28, x));
  shade = mix(shade, uTide, smoothstep(0.28, 0.55, x));
  shade = mix(shade, uShallow, smoothstep(0.55, 0.85, x));
  return mix(shade, uCream, smoothstep(0.85, 1.25, x));
}

void main() {
  vec2 uv = gl_FragCoord.xy / uResolution;
  vec2 split = vec2((0.0025 + uEnergy * 0.003) * (uv.x - 0.5) * 2.0, 0.0);
  vec3 sea = vec3(ramp(brightness(uv + split)).r, ramp(brightness(uv)).g, ramp(brightness(uv - split)).b);
  float fromHorizon = abs(uv.y - uHorizon);
  sea += uCream * (exp(-fromHorizon * 300.0) * 0.8 + exp(-fromHorizon * 40.0) * 0.14);
  sea *= 0.92 + 0.08 * sin(gl_FragCoord.y * 1.7);
  sea += (hash(gl_FragCoord.xy + fract(uTime * 7.0) * 91.0) - 0.5) * 0.11;
  sea *= 1.0 - 0.4 * length((uv - 0.5) * vec2(1.0, 0.85));
  gl_FragColor = vec4(sea, 1.0);
}`;

export { FRAGMENT_SHADER, VERTEX_SHADER };
