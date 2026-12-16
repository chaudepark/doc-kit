import { linkProgram, prepareProgram, readRamp } from './tides-sea-gl.ts';
import { animate, holdStill } from './tides-sea-motion.ts';
import { type Hero, newSeaScene } from './tides-sea-scene.ts';

const CONTEXT_OPTIONS: WebGLContextAttributes = { alpha: false, antialias: false, depth: false, powerPreference: 'low-power' };

function findHero(): Hero | null {
  const canvas = document.querySelector('.hero-sea');
  const stage = document.querySelector('.hero-stage');
  const heroText = document.querySelector('.hero-inner');
  const ctaRow = document.querySelector('.hero-cta');
  if (!(canvas instanceof HTMLCanvasElement) || !stage || !heroText || !ctaRow) return null;
  return { canvas, stage, heroText, ctaRow };
}

function startSea(): void {
  const hero = findHero();
  const colours = hero && readRamp();
  if (!hero || !colours) return;
  const webgl = hero.canvas.getContext('webgl', CONTEXT_OPTIONS);
  const program = webgl && linkProgram(webgl);
  if (!webgl || !program) return;
  const scene = newSeaScene(hero, webgl, prepareProgram(webgl, program, colours));
  const stillness = matchMedia('(prefers-reduced-motion: reduce)').matches;
  (stillness ? holdStill : animate)(scene);
}

startSea();
