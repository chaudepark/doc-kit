(() => {
  const RAMP = [
    ['uAbyss', '--tide-abyss'],
    ['uDeep', '--tide-deep'],
    ['uTide', '--tide-blue'],
    ['uShallow', '--tide-shallow'],
    ['uCream', '--tide-cream'],
  ];
  const UNIFORMS = ['uResolution', 'uTime', 'uPointer', 'uEnergy', 'uHorizon', ...RAMP.map(([uniform]) => uniform)];
  const HEX_COLOUR = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i;
  const HORIZON_GAP_PX = 56;
  const TIDE_RISE = 0.3;
  const ENERGY_CAP = 0.5;
  const ENERGY_GAIN = 1.2;
  const ENERGY_DECAY = 0.985;
  const POINTER_EASE = 0.04;
  const STILL_FRAME_SECONDS = 12;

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

  const findHero = () => {
    const hero = {
      canvas: document.querySelector('.hero-sea'),
      stage: document.querySelector('.hero-stage'),
      heroText: document.querySelector('.hero-inner'),
      ctaRow: document.querySelector('.hero-cta'),
    };
    return Object.values(hero).every(Boolean) ? hero : null;
  };

  const rgbOf = value => {
    const match = HEX_COLOUR.exec(String(value).trim());
    return match ? match.slice(1).map(pair => parseInt(pair, 16) / 255) : null;
  };

  const readRamp = () => {
    const style = getComputedStyle(document.documentElement);
    const colours = RAMP.map(([, token]) => rgbOf(style.getPropertyValue(token)));
    return colours.every(Boolean) ? colours : null;
  };

  const compile = (gl, type, source) => {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    return gl.getShaderParameter(shader, gl.COMPILE_STATUS) ? shader : null;
  };

  const link = gl => {
    const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
    const fragment = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    if (!vertex || !fragment) return null;
    const program = gl.createProgram();
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    return gl.getProgramParameter(program, gl.LINK_STATUS) ? program : null;
  };

  const prepare = (gl, program, colours) => {
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const corner = gl.getAttribLocation(program, 'aCorner');
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
    const uniforms = Object.fromEntries(UNIFORMS.map(name => [name, gl.getUniformLocation(program, name)]));
    RAMP.forEach(([uniform], index) => gl.uniform3f(uniforms[uniform], ...colours[index]));
    return uniforms;
  };

  const watchSize = (hero, onResize) => {
    if (typeof ResizeObserver !== 'function') {
      addEventListener('resize', onResize);
      return;
    }
    const observer = new ResizeObserver(onResize);
    observer.observe(hero.stage);
    observer.observe(hero.heroText);
  };

  const paint = (hero, gl, uniforms) => {
    const { canvas, ctaRow } = hero;
    const sea = {
      energy: 0, pointer: [0.5, 0.25], target: [0.5, 0.25], lastPointer: null,
      restPx: 0, tideStartPx: 0,
    };

    const measure = () => {
      canvas.width = canvas.clientWidth;
      canvas.height = canvas.clientHeight;
      gl.viewport(0, 0, canvas.width, canvas.height);
      const height = Math.max(1, canvas.height);
      const ctaBottom = ctaRow.getBoundingClientRect().bottom - canvas.getBoundingClientRect().top;
      sea.restPx = ctaBottom + HORIZON_GAP_PX;
      sea.tideStartPx = Math.max(0, ctaBottom - (HORIZON_GAP_PX * innerHeight) / (TIDE_RISE * height));
    };

    const horizon = () => {
      const height = Math.max(1, canvas.height);
      const tide = Math.min(1, Math.max(0, (scrollY - sea.tideStartPx) / innerHeight));
      return 1 - (sea.restPx - TIDE_RISE * height * tide) / height;
    };

    const draw = seconds => {
      gl.uniform2f(uniforms.uResolution, canvas.width, canvas.height);
      gl.uniform1f(uniforms.uTime, seconds);
      gl.uniform2f(uniforms.uPointer, sea.pointer[0], sea.pointer[1]);
      gl.uniform1f(uniforms.uEnergy, sea.energy);
      gl.uniform1f(uniforms.uHorizon, horizon());
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      canvas.dataset.sea = 'live';
    };

    const ease = () => {
      sea.energy *= ENERGY_DECAY;
      sea.pointer = sea.pointer.map((value, axis) => value + (sea.target[axis] - value) * POINTER_EASE);
    };

    const stir = event => {
      const box = canvas.getBoundingClientRect();
      const point = [(event.clientX - box.left) / Math.max(1, box.width), 1 - (event.clientY - box.top) / Math.max(1, box.height)];
      const travel = sea.lastPointer ? Math.hypot(point[0] - sea.lastPointer[0], point[1] - sea.lastPointer[1]) : 0;
      sea.energy = Math.min(ENERGY_CAP, sea.energy + travel * ENERGY_GAIN);
      sea.target = point;
      sea.lastPointer = point;
    };

    return { measure, draw, ease, stir };
  };

  const holdStill = (hero, painter) => {
    const drawStill = () => {
      painter.measure();
      painter.draw(STILL_FRAME_SECONDS);
    };
    drawStill();
    watchSize(hero, drawStill);
  };

  const animate = (hero, painter) => {
    const loop = { frame: 0, onScreen: true, lost: false };

    const pause = () => {
      cancelAnimationFrame(loop.frame);
      loop.frame = 0;
    };

    const frame = milliseconds => {
      loop.frame = 0;
      painter.ease();
      painter.draw(milliseconds / 1000);
      schedule();
    };

    function schedule() {
      if (loop.frame || loop.lost || !loop.onScreen || document.hidden) return;
      loop.frame = requestAnimationFrame(frame);
    }

    const showWhileOnScreen = entries => {
      loop.onScreen = entries[entries.length - 1].isIntersecting;
      if (!loop.onScreen) pause();
      schedule();
    };

    const loseContext = () => {
      loop.lost = true;
      pause();
      delete hero.canvas.dataset.sea;
    };

    painter.measure();
    watchSize(hero, painter.measure);
    if (typeof IntersectionObserver === 'function') new IntersectionObserver(showWhileOnScreen).observe(hero.stage);
    addEventListener('pointermove', painter.stir, { passive: true });
    document.addEventListener('visibilitychange', schedule);
    hero.canvas.addEventListener('webglcontextlost', loseContext);
    schedule();
  };

  const hero = findHero();
  const colours = hero && readRamp();
  const gl = colours && hero.canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, powerPreference: 'low-power' });
  const program = gl && link(gl);
  if (!program) return;
  const painter = paint(hero, gl, prepare(gl, program, colours));
  const stillness = matchMedia('(prefers-reduced-motion: reduce)').matches;
  (stillness ? holdStill : animate)(hero, painter);
})();
