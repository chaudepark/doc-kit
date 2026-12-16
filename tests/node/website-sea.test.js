import assert from 'node:assert/strict';
import fs from 'node:fs';
import { afterEach, test, vi } from 'vitest';
import vm from 'node:vm';
import { siteScript } from '../../scripts/build-site.ts';
import { REPO } from './run.ts';
import { newWindow } from './studio-dom.ts';

const read = rel => fs.readFileSync(`${REPO}/${rel}`, 'utf-8');
const SEA_JS = siteScript('tides-sea');
const TIDES_CSS = read('apps/web/tides.css');
const ROOT_BLOCK = /(?<![\w\]-]):root\s*\{([^}]*)\}/;
const DECLARATION = /(--[\w-]+)\s*:\s*([^;]+);/g;
const TOKENS = new Map([...ROOT_BLOCK.exec(TIDES_CSS)[1].matchAll(DECLARATION)]
  .map(([, name, value]) => [name, value.trim()]));
const HOME_PAGE_WITH_ITS_TOKENS_INLINE = read('apps/web/index.html')
  .replace('<link rel="stylesheet" href="tides.css">', () => `<style>${TIDES_CSS}</style>`)
  .replace(/<link rel="stylesheet" href="[^"]+">|<script src="[^"]+"><\/script>/g, '');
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

const openWindows = [];

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(openWindows.splice(0).map(window => window.happyDOM.close()));
});

function layOutTheHero(window, layout) {
  const { document } = window;
  const rect = (offset, height) => () => new window.DOMRect(0, layout.stageTop + offset - window.scrollY, layout.width, height);
  const canvas = document.querySelector('.hero-sea');
  Object.defineProperties(canvas, { clientWidth: { value: layout.width }, clientHeight: { value: layout.stageHeight } });
  vi.spyOn(canvas, 'getBoundingClientRect').mockImplementation(rect(0, layout.stageHeight));
  vi.spyOn(document.querySelector('.hero-stage'), 'getBoundingClientRect').mockImplementation(rect(0, layout.stageHeight));
  vi.spyOn(document.querySelector('.hero-cta'), 'getBoundingClientRect').mockImplementation(rect(layout.ctaBottom - CTA_HEIGHT, CTA_HEIGHT));
  Object.defineProperty(window, 'devicePixelRatio', { value: 2 });
  return canvas;
}

function animationFramesOf(window) {
  const frames = new Map();
  const clock = { next: 1 };
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => { frames.set(clock.next, callback); return clock.next++; });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(id => frames.delete(id));
  return frames;
}

const heardWhenItComesOnScreen = window => {
  const heard = [];
  vi.spyOn(window, 'IntersectionObserver').mockImplementation(class { constructor(callback) { heard.push(callback); } observe() {} });
  return heard;
};

function complaintsIn(window) {
  const spies = ['error', 'warn', 'log', 'info'].map(level => vi.spyOn(window.console, level).mockImplementation(() => {}));
  return () => spies.flatMap(spy => spy.mock.calls);
}

function seaWindow({ webgl, compiles, reducedMotion, layout, missingHero }) {
  const window = newWindow({ width: layout.width, height: layout.height });
  openWindows.push(window);
  window.happyDOM.settings.device.prefersReducedMotion = reducedMotion ? 'reduce' : 'no-preference';
  window.document.write(HOME_PAGE_WITH_ITS_TOKENS_INLINE);
  const canvas = layOutTheHero(window, layout);
  if (missingHero) window.document.querySelector('.hero-cta').remove();
  const { gl, seen } = fakeGl(compiles);
  const page = { contextOptions: null };
  vi.spyOn(window.HTMLCanvasElement.prototype, 'getContext').mockImplementation((kind, options) => { page.contextOptions = options; return webgl && kind === 'webgl' ? gl : null; });
  return { window, canvas, gl, seen, page };
}

function runSeaFrames(frames, count = 1) {
  for (let index = 0; index < count; index += 1) {
    const pending = [...frames.entries()];
    frames.clear();
    pending.forEach(([, callback]) => callback(1000 + 16 * index));
  }
}

function seaPage({ webgl = true, compiles = true, reducedMotion = false, layout = DESKTOP, missingHero = false } = {}) {
  const { window, canvas, gl, seen, page } = seaWindow({ webgl, compiles, reducedMotion, layout, missingHero });
  const frames = animationFramesOf(window);
  const intersections = heardWhenItComesOnScreen(window);
  const complaints = complaintsIn(window);
  const listening = vi.spyOn(window, 'addEventListener');
  vm.runInContext(SEA_JS, window);
  const { document } = window;
  return {
    gl, seen, canvas, page,
    complaints,
    listensTo: type => listening.mock.calls.some(([heard]) => heard === type),
    pendingFrames: () => frames.size,
    runFrames: count => runSeaFrames(frames, count),
    setOnScreen: isIntersecting => intersections.forEach(callback => callback([{ isIntersecting }])),
    showTab: shown => { Object.defineProperty(document, 'hidden', { value: !shown, configurable: true }); document.dispatchEvent(new window.Event('visibilitychange')); },
    scrollTo: y => window.scrollTo(0, y),
    pointer: (clientX, clientY) => window.dispatchEvent(new window.PointerEvent('pointermove', { clientX, clientY })),
    uniform: name => seen.uniforms.get(name),
    horizonFromTop: () => (1 - seen.uniforms.get('uHorizon')[0]) * layout.stageHeight,
  };
}

test('the hero sea leaves the css fallback alone and stays silent when webgl is missing', () => {
  const sea = seaPage({ webgl: false });
  assert.equal(sea.seen.draws, 0);
  assert.equal(sea.pendingFrames(), 0);
  assert.equal(sea.canvas.dataset.sea, undefined);
  assert.deepEqual(sea.complaints(), []);
});

test('the hero sea keeps the css fallback when the shader does not compile', () => {
  const sea = seaPage({ compiles: false });
  assert.equal(sea.seen.draws, 0);
  assert.equal(sea.pendingFrames(), 0);
  assert.equal(sea.canvas.dataset.sea, undefined);
  assert.deepEqual(sea.complaints(), []);
});

test('the hero sea does nothing on a page without the hero', () => {
  const sea = seaPage({ missingHero: true });
  assert.equal(sea.pendingFrames(), 0);
  assert.deepEqual(sea.complaints(), []);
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
  sea.showTab(false);
  sea.runFrames(3);
  assert.equal(sea.pendingFrames(), 0, 'the loop stops in a hidden tab');
  sea.showTab(true);
  assert.equal(sea.pendingFrames(), 1, 'the loop resumes when the tab shows again');
});

test('reduced motion draws one still frame and never animates', () => {
  const sea = seaPage({ reducedMotion: true });
  assert.equal(sea.seen.draws, 1);
  assert.equal(sea.pendingFrames(), 0);
  assert.equal(sea.canvas.dataset.sea, 'live');
  assert.equal(sea.listensTo('pointermove'), false);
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
