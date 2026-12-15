import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { REPO } from './run.js';

const SEA_JS = fs.readFileSync(`${REPO}/apps/web/tides-sea.js`, 'utf-8');
const ROOT_BLOCK = /(?<![\w\]-]):root\s*\{([^}]*)\}/;
const DECLARATION = /(--[\w-]+)\s*:\s*([^;]+);/g;
const TOKENS = new Map([...ROOT_BLOCK.exec(fs.readFileSync(`${REPO}/apps/web/tides.css`, 'utf-8'))[1].matchAll(DECLARATION)]
  .map(([, name, value]) => [name, value.trim()]));
const RAMP = { uAbyss: '--tide-abyss', uDeep: '--tide-deep', uTide: '--tide-blue', uShallow: '--tide-shallow', uCream: '--tide-cream' };
const DESKTOP = { width: 1512, height: 800, stageTop: 64, stageHeight: 736, ctaBottom: 387 };
const PHONE = { width: 390, height: 844, stageTop: 64, stageHeight: 980, ctaBottom: 712 };
const CTA_HEIGHT = 46;

const rgbOf = hex => [1, 3, 5].map(start => parseInt(hex.slice(start, start + 2), 16) / 255);

function fakeGl(compiles) {
  const seen = { uniforms: new Map(), draws: 0, viewport: null };
  const keep = name => (...values) => { seen.uniforms.set(name, values); };
  const gl = {
    VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4,
    ARRAY_BUFFER: 5, STATIC_DRAW: 6, FLOAT: 7, TRIANGLES: 8,
    createShader: () => ({}), shaderSource() {}, compileShader() {}, getShaderParameter: () => compiles,
    createProgram: () => ({}), attachShader() {}, linkProgram() {}, getProgramParameter: () => true, useProgram() {},
    createBuffer: () => ({}), bindBuffer() {}, bufferData() {},
    getAttribLocation: () => 0, enableVertexAttribArray() {}, vertexAttribPointer() {},
    getUniformLocation: (program, name) => name,
    uniform1f: (name, x) => keep(name)(x),
    uniform2f: (name, x, y) => keep(name)(x, y),
    uniform3f: (name, x, y, z) => keep(name)(x, y, z),
    viewport: (x, y, width, height) => { seen.viewport = [width, height]; },
    drawArrays: () => { seen.draws += 1; },
  };
  return { gl, seen };
}

const listenerBag = () => {
  const bag = new Map();
  const add = (type, listener) => bag.set(type, [...(bag.get(type) ?? []), listener]);
  const fire = (type, event = {}) => (bag.get(type) ?? []).forEach(listener => listener(event));
  return { bag, add, fire };
};

function seaDocument({ gl, page, layout, webgl, missingHero, onCanvas, onDocument }) {
  const rect = (offset, height) => {
    const top = layout.stageTop + offset - page.scrollY;
    return { top, bottom: top + height, left: 0, right: layout.width, width: layout.width, height };
  };
  const canvas = {
    clientWidth: layout.width, clientHeight: layout.stageHeight, width: 300, height: 150, dataset: {},
    getContext: (kind, options) => { page.contextOptions = options; return webgl && kind === 'webgl' ? gl : null; },
    getBoundingClientRect: () => rect(0, layout.stageHeight),
    addEventListener: onCanvas.add,
  };
  const stage = { getBoundingClientRect: () => rect(0, layout.stageHeight) };
  const cta = { getBoundingClientRect: () => rect(layout.ctaBottom - CTA_HEIGHT, CTA_HEIGHT) };
  const parts = missingHero ? {} : { '.hero-sea': canvas, '.hero-stage': stage, '.hero-inner': {}, '.hero-cta': cta };
  const document = {
    hidden: false, documentElement: {},
    querySelector: selector => parts[selector] ?? null,
    addEventListener: onDocument.add,
  };
  return { canvas, document };
}

function seaWindow({ document, layout, reducedMotion, page, frames, observed, complaints, onWindow }) {
  const quiet = (...args) => complaints.push(args);
  const sandbox = {
    document, innerWidth: layout.width, innerHeight: layout.height, devicePixelRatio: 2,
    console: { error: quiet, warn: quiet, log: quiet, info: quiet },
    getComputedStyle: () => ({ getPropertyValue: name => ` ${TOKENS.get(name) ?? ''}` }),
    matchMedia: query => ({ media: query, matches: reducedMotion && query.includes('prefers-reduced-motion: reduce') }),
    requestAnimationFrame: callback => { const id = page.nextFrame++; frames.set(id, callback); return id; },
    cancelAnimationFrame: id => { frames.delete(id); },
    IntersectionObserver: class { constructor(callback) { observed.intersections.push(callback); } observe() {} },
    ResizeObserver: class { constructor(callback) { observed.resizes.push(callback); } observe() {} },
    addEventListener: onWindow.add,
  };
  Object.defineProperty(sandbox, 'scrollY', { get: () => page.scrollY });
  sandbox.window = sandbox;
  return sandbox;
}

function runSeaFrames(frames, count = 1) {
  for (let index = 0; index < count; index += 1) {
    const pending = [...frames.entries()];
    frames.clear();
    pending.forEach(([, callback]) => callback(1000 + 16 * index));
  }
}

function seaPage({ webgl = true, compiles = true, reducedMotion = false, layout = DESKTOP, missingHero = false } = {}) {
  const { gl, seen } = fakeGl(compiles);
  const onWindow = listenerBag();
  const onDocument = listenerBag();
  const onCanvas = listenerBag();
  const frames = new Map();
  const observed = { intersections: [], resizes: [] };
  const complaints = [];
  const page = { scrollY: 0, nextFrame: 1, contextOptions: null };
  const { canvas, document } = seaDocument({ gl, page, layout, webgl, missingHero, onCanvas, onDocument });
  const sandbox = seaWindow({ document, layout, reducedMotion, page, frames, observed, complaints, onWindow });
  vm.createContext(sandbox);
  vm.runInContext(SEA_JS, sandbox);
  return {
    gl, seen, canvas, document, page, complaints, onWindow, onDocument,
    pendingFrames: () => frames.size,
    runFrames: count => runSeaFrames(frames, count),
    setOnScreen: isIntersecting => observed.intersections.forEach(callback => callback([{ isIntersecting }])),
    scrollTo: y => { page.scrollY = y; onWindow.fire('scroll'); },
    pointer: (clientX, clientY) => onWindow.fire('pointermove', { clientX, clientY }),
    uniform: name => seen.uniforms.get(name),
    horizonFromTop: () => (1 - seen.uniforms.get('uHorizon')[0]) * layout.stageHeight,
  };
}

test('the hero sea leaves the css fallback alone and stays silent when webgl is missing', () => {
  const sea = seaPage({ webgl: false });
  assert.equal(sea.seen.draws, 0);
  assert.equal(sea.pendingFrames(), 0);
  assert.equal(sea.canvas.dataset.sea, undefined);
  assert.deepEqual(sea.complaints, []);
});

test('the hero sea keeps the css fallback when the shader does not compile', () => {
  const sea = seaPage({ compiles: false });
  assert.equal(sea.seen.draws, 0);
  assert.equal(sea.pendingFrames(), 0);
  assert.equal(sea.canvas.dataset.sea, undefined);
  assert.deepEqual(sea.complaints, []);
});

test('the hero sea does nothing on a page without the hero', () => {
  const sea = seaPage({ missingHero: true });
  assert.equal(sea.pendingFrames(), 0);
  assert.deepEqual(sea.complaints, []);
});

test('the shader ramp takes its five colours from the tides tokens', () => {
  const sea = seaPage();
  sea.runFrames();
  for (const [uniform, token] of Object.entries(RAMP)) {
    const expected = rgbOf(TOKENS.get(token));
    sea.uniform(uniform).forEach((channel, index) => assert.ok(Math.abs(channel - expected[index]) < 1e-9, `${uniform} is ${token}`));
  }
});

test('the hero sea renders at device pixel ratio 1 and shows once it has drawn', () => {
  const sea = seaPage();
  assert.equal(sea.canvas.dataset.sea, undefined);
  sea.runFrames();
  assert.deepEqual([sea.canvas.width, sea.canvas.height], [DESKTOP.width, DESKTOP.stageHeight]);
  assert.deepEqual(sea.seen.viewport, [DESKTOP.width, DESKTOP.stageHeight]);
  assert.equal(sea.canvas.dataset.sea, 'live');
  assert.equal(sea.page.contextOptions.alpha, false);
});

test('the hero sea animates only while the hero is on screen and the page is visible', () => {
  const sea = seaPage();
  sea.runFrames(3);
  assert.equal(sea.seen.draws, 3);
  sea.setOnScreen(false);
  sea.runFrames(3);
  assert.equal(sea.pendingFrames(), 0, 'the loop stops off screen');
  const drawsOffScreen = sea.seen.draws;
  sea.setOnScreen(true);
  sea.runFrames(2);
  assert.equal(sea.seen.draws, drawsOffScreen + 2, 'the loop resumes on screen');
  sea.document.hidden = true;
  sea.onDocument.fire('visibilitychange');
  sea.runFrames(3);
  assert.equal(sea.pendingFrames(), 0, 'the loop stops in a hidden tab');
  sea.document.hidden = false;
  sea.onDocument.fire('visibilitychange');
  assert.equal(sea.pendingFrames(), 1, 'the loop resumes when the tab shows again');
});

test('reduced motion draws one still frame and never animates', () => {
  const sea = seaPage({ reducedMotion: true });
  assert.equal(sea.seen.draws, 1);
  assert.equal(sea.pendingFrames(), 0);
  assert.equal(sea.canvas.dataset.sea, 'live');
  assert.equal(sea.onWindow.bag.has('pointermove'), false);
  sea.scrollTo(400);
  sea.setOnScreen(true);
  assert.equal(sea.pendingFrames(), 0);
});

test('the pointer stirs the sea only a little: energy caps at 0.5 and the ripple centre eases slowly', () => {
  const sea = seaPage();
  sea.runFrames();
  const before = sea.uniform('uPointer');
  let peak = 0;
  for (let move = 0; move < 60; move += 1) {
    sea.pointer(move % 2 ? 0 : DESKTOP.width, move % 2 ? DESKTOP.stageTop : DESKTOP.stageTop + DESKTOP.stageHeight);
    sea.runFrames();
    peak = Math.max(peak, sea.uniform('uEnergy')[0]);
  }
  assert.ok(peak > 0, 'moving the pointer stirs the sea');
  assert.ok(peak <= 0.5, `energy peaked at ${peak}`);
  const fresh = seaPage();
  fresh.runFrames();
  fresh.pointer(DESKTOP.width, DESKTOP.stageTop);
  fresh.runFrames();
  const eased = fresh.uniform('uPointer');
  assert.ok(Math.abs(eased[0] - before[0]) < 0.05, 'one frame moves the ripple centre less than 5% of the way');
});

for (const [name, layout] of Object.entries({ desktop: DESKTOP, phone: PHONE })) {
  test(`the horizon never runs behind the hero text on ${name}, and scrolling raises it`, () => {
    const sea = seaPage({ layout });
    sea.runFrames();
    const atRest = sea.horizonFromTop();
    assert.ok(atRest > layout.ctaBottom, `at rest the horizon (${atRest}px) is below the buttons (${layout.ctaBottom}px)`);
    for (let y = 0; y <= 2 * layout.height; y += 8) {
      sea.scrollTo(y);
      sea.runFrames();
      const buttonsOnScreen = layout.ctaBottom - y > 0;
      assert.ok(!buttonsOnScreen || sea.horizonFromTop() > layout.ctaBottom, `at scroll ${y} the horizon crosses the buttons`);
    }
    assert.ok(sea.horizonFromTop() < atRest - 0.25 * layout.stageHeight, 'scrolling raises the horizon: the tide recedes');
  });
}
