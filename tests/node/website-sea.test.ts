import assert from 'node:assert/strict';
import { test } from 'vitest';
import { DESKTOP, type HeroLayout, PHONE, type SeaPage, TIDES_CSS, seaPage } from './website-sea-page.ts';

const ROOT_BLOCK = /(?<![\w\]-]):root\s*\{([^}]*)\}/;
const DECLARATION = /(--[\w-]+)\s*:\s*([^;]+);/g;
const TOKENS = new Map([...(ROOT_BLOCK.exec(TIDES_CSS)?.[1] ?? '').matchAll(DECLARATION)]
  .map(([, name, value]) => [name, (value ?? '').trim()]));
const RAMP = { uAbyss: '--tide-abyss', uDeep: '--tide-deep', uTide: '--tide-blue', uShallow: '--tide-shallow', uCream: '--tide-cream' };

const rgbOf = (hex: string): number[] => [1, 3, 5].map(start => parseInt(hex.slice(start, start + 2), 16) / 255);

function contextOption(options: unknown, name: string): unknown {
  return typeof options === 'object' && options !== null && name in options ? Object.entries(options).find(([key]) => key === name)?.[1] : undefined;
}

test('the hero sea leaves the css fallback alone and stays silent when webgl is missing', () => {
  const sea = seaPage({ webgl: false });
  assert.equal(sea.seen.draws, 0);
  assert.equal(sea.pendingFrames(), 0);
  assert.equal(sea.canvas.dataset['sea'], undefined);
  assert.deepEqual(sea.complaints(), []);
});

test('the hero sea keeps the css fallback when the shader does not compile', () => {
  const sea = seaPage({ compiles: false });
  assert.equal(sea.seen.draws, 0);
  assert.equal(sea.pendingFrames(), 0);
  assert.equal(sea.canvas.dataset['sea'], undefined);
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
    const expected = rgbOf(TOKENS.get(token) ?? '');
    sea.uniform(uniform).forEach((channel, index) => assert.ok(Math.abs(channel - (expected[index] ?? Number.NaN)) < 1e-9, `${uniform} is ${token}`));
  }
});

test('the hero sea renders at device pixel ratio 1 and shows once it has drawn', () => {
  const sea = seaPage();
  assert.equal(sea.canvas.dataset['sea'], undefined);
  sea.runFrames();
  assert.deepEqual([sea.canvas.width, sea.canvas.height], [DESKTOP.width, DESKTOP.stageHeight]);
  assert.deepEqual(sea.seen.viewport, [DESKTOP.width, DESKTOP.stageHeight]);
  assert.equal(sea.canvas.dataset['sea'], 'live');
  assert.equal(contextOption(sea.page.options, 'alpha'), false);
});

function assertItPausesOffScreen(sea: SeaPage): void {
  sea.runFrames(3);
  assert.equal(sea.seen.draws, 3);
  sea.setOnScreen(false);
  sea.runFrames(3);
  assert.equal(sea.pendingFrames(), 0, 'the loop stops off screen');
  const drawsOffScreen = sea.seen.draws;
  sea.setOnScreen(true);
  sea.runFrames(2);
  assert.equal(sea.seen.draws, drawsOffScreen + 2, 'the loop resumes on screen');
}

test('the hero sea animates only while the hero is on screen and the page is visible', () => {
  const sea = seaPage();
  assertItPausesOffScreen(sea);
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
  assert.equal(sea.canvas.dataset['sea'], 'live');
  assert.equal(sea.listensTo('pointermove'), false);
  sea.scrollTo(400);
  sea.setOnScreen(true);
  assert.equal(sea.pendingFrames(), 0);
});

function peakEnergyWhileStirring(sea: SeaPage): number {
  let peak = 0;
  for (let move = 0; move < 60; move += 1) {
    sea.pointer(move % 2 ? 0 : DESKTOP.width, move % 2 ? DESKTOP.stageTop : DESKTOP.stageTop + DESKTOP.stageHeight);
    sea.runFrames();
    peak = Math.max(peak, sea.uniform('uEnergy')[0] ?? Number.NaN);
  }
  return peak;
}

function pointerAfterOneFrame(): number[] {
  const fresh = seaPage();
  fresh.runFrames();
  fresh.pointer(DESKTOP.width, DESKTOP.stageTop);
  fresh.runFrames();
  return fresh.uniform('uPointer');
}

test('the pointer stirs the sea only a little: energy caps at 0.5 and the ripple centre eases slowly', () => {
  const sea = seaPage();
  sea.runFrames();
  const before = sea.uniform('uPointer');
  const peak = peakEnergyWhileStirring(sea);
  assert.ok(peak > 0, 'moving the pointer stirs the sea');
  assert.ok(peak <= 0.5, `energy peaked at ${peak}`);
  const eased = pointerAfterOneFrame();
  assert.ok(Math.abs((eased[0] ?? Number.NaN) - (before[0] ?? Number.NaN)) < 0.05, 'one frame moves the ripple centre less than 5% of the way');
});

function assertTheHorizonStaysBelowTheButtons(sea: SeaPage, layout: HeroLayout): void {
  for (let scrolled = 0; scrolled <= 2 * layout.height; scrolled += 8) {
    sea.scrollTo(scrolled);
    sea.runFrames();
    const buttonsOnScreen = layout.ctaBottom - scrolled > 0;
    assert.ok(!buttonsOnScreen || sea.horizonFromTop() > layout.ctaBottom, `at scroll ${scrolled} the horizon crosses the buttons`);
  }
}

for (const [name, layout] of Object.entries({ desktop: DESKTOP, phone: PHONE })) {
  test(`the horizon never runs behind the hero text on ${name}, and scrolling raises it`, () => {
    const sea = seaPage({ layout });
    sea.runFrames();
    const atRest = sea.horizonFromTop();
    assert.ok(atRest > layout.ctaBottom, `at rest the horizon (${atRest}px) is below the buttons (${layout.ctaBottom}px)`);
    assertTheHorizonStaysBelowTheButtons(sea, layout);
    assert.ok(sea.horizonFromTop() < atRest - 0.25 * layout.stageHeight, 'scrolling raises the horizon: the tide recedes');
  });
}
