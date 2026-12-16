import type { SeaUniform, SeaUniforms } from './tides-sea-gl.ts';

type Hero = { readonly canvas: HTMLCanvasElement; readonly stage: Element; readonly heroText: Element; readonly ctaRow: Element };
type Point = readonly [number, number];
type SeaMotion = { energy: number; pointer: Point; target: Point; lastPointer: Point | null; restPx: number; tideStartPx: number };
type SeaScene = { readonly hero: Hero; readonly webgl: WebGLRenderingContext; readonly uniforms: SeaUniforms; readonly motion: SeaMotion };

const HORIZON_GAP_PX = 56;
const TIDE_RISE = 0.3;
const ENERGY_CAP = 0.5;
const ENERGY_GAIN = 1.2;
const ENERGY_DECAY = 0.985;
const POINTER_EASE = 0.04;

const newSeaScene = (hero: Hero, webgl: WebGLRenderingContext, uniforms: SeaUniforms): SeaScene => ({
  hero, webgl, uniforms,
  motion: { energy: 0, pointer: [0.5, 0.25], target: [0.5, 0.25], lastPointer: null, restPx: 0, tideStartPx: 0 },
});

function measureSea({ hero: { canvas, ctaRow }, webgl, motion }: SeaScene): void {
  canvas.width = canvas.clientWidth;
  canvas.height = canvas.clientHeight;
  webgl.viewport(0, 0, canvas.width, canvas.height);
  const height = Math.max(1, canvas.height);
  const ctaBottom = ctaRow.getBoundingClientRect().bottom - canvas.getBoundingClientRect().top;
  motion.restPx = ctaBottom + HORIZON_GAP_PX;
  motion.tideStartPx = Math.max(0, ctaBottom - (HORIZON_GAP_PX * innerHeight) / (TIDE_RISE * height));
}

function horizonOf({ hero: { canvas }, motion }: SeaScene): number {
  const height = Math.max(1, canvas.height);
  const tide = Math.min(1, Math.max(0, (scrollY - motion.tideStartPx) / innerHeight));
  return 1 - (motion.restPx - TIDE_RISE * height * tide) / height;
}

function drawSea(scene: SeaScene, seconds: number): void {
  const { hero: { canvas }, webgl, motion } = scene;
  const location = (name: SeaUniform): WebGLUniformLocation | null => scene.uniforms.get(name) ?? null;
  webgl.uniform2f(location('uResolution'), canvas.width, canvas.height);
  webgl.uniform1f(location('uTime'), seconds);
  webgl.uniform2f(location('uPointer'), motion.pointer[0], motion.pointer[1]);
  webgl.uniform1f(location('uEnergy'), motion.energy);
  webgl.uniform1f(location('uHorizon'), horizonOf(scene));
  webgl.drawArrays(webgl.TRIANGLES, 0, 3);
  canvas.dataset['sea'] = 'live';
}

const easedToward = (value: number, target: number): number => value + (target - value) * POINTER_EASE;

function easeSea(motion: SeaMotion): void {
  motion.energy *= ENERGY_DECAY;
  motion.pointer = [easedToward(motion.pointer[0], motion.target[0]), easedToward(motion.pointer[1], motion.target[1])];
}

function stirSea({ hero: { canvas }, motion }: SeaScene, event: PointerEvent): void {
  const box = canvas.getBoundingClientRect();
  const point: Point = [(event.clientX - box.left) / Math.max(1, box.width), 1 - (event.clientY - box.top) / Math.max(1, box.height)];
  const travel = motion.lastPointer ? Math.hypot(point[0] - motion.lastPointer[0], point[1] - motion.lastPointer[1]) : 0;
  motion.energy = Math.min(ENERGY_CAP, motion.energy + travel * ENERGY_GAIN);
  motion.target = point;
  motion.lastPointer = point;
}

export type { Hero, SeaScene };
export { drawSea, easeSea, measureSea, newSeaScene, stirSea };
