import { drawSea, easeSea, type Hero, measureSea, type SeaScene, stirSea } from './tides-sea-scene.ts';

type SeaLoop = { frame: number; onScreen: boolean; lost: boolean; readonly scene: SeaScene };

const STILL_FRAME_SECONDS = 12;

function watchSize(hero: Hero, onResize: () => void): void {
  if (typeof ResizeObserver !== 'function') {
    addEventListener('resize', onResize);
    return;
  }
  const observer = new ResizeObserver(onResize);
  observer.observe(hero.stage);
  observer.observe(hero.heroText);
}

function holdStill(scene: SeaScene): void {
  const drawStill = (): void => {
    measureSea(scene);
    drawSea(scene, STILL_FRAME_SECONDS);
  };
  drawStill();
  watchSize(scene.hero, drawStill);
}

function pauseLoop(loop: SeaLoop): void {
  cancelAnimationFrame(loop.frame);
  loop.frame = 0;
}

function scheduleFrame(loop: SeaLoop): void {
  if (loop.frame || loop.lost || !loop.onScreen || document.hidden) return;
  loop.frame = requestAnimationFrame(milliseconds => runFrame(loop, milliseconds));
}

function runFrame(loop: SeaLoop, milliseconds: number): void {
  loop.frame = 0;
  easeSea(loop.scene.motion);
  drawSea(loop.scene, milliseconds / 1000);
  scheduleFrame(loop);
}

function showWhileOnScreen(loop: SeaLoop, entries: readonly IntersectionObserverEntry[]): void {
  loop.onScreen = entries.at(-1)?.isIntersecting ?? loop.onScreen;
  if (!loop.onScreen) pauseLoop(loop);
  scheduleFrame(loop);
}

function loseContext(loop: SeaLoop): void {
  loop.lost = true;
  pauseLoop(loop);
  delete loop.scene.hero.canvas.dataset['sea'];
}

function animate(scene: SeaScene): void {
  const loop: SeaLoop = { frame: 0, onScreen: true, lost: false, scene };
  const { hero } = scene;
  measureSea(scene);
  watchSize(hero, () => measureSea(scene));
  if (typeof IntersectionObserver === 'function') new IntersectionObserver(entries => showWhileOnScreen(loop, entries)).observe(hero.stage);
  addEventListener('pointermove', event => stirSea(scene, event), { passive: true });
  document.addEventListener('visibilitychange', () => scheduleFrame(loop));
  hero.canvas.addEventListener('webglcontextlost', () => loseContext(loop));
  scheduleFrame(loop);
}

export { animate, holdStill };
