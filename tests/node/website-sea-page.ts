import fs from 'node:fs';
import { runInContext } from 'node:vm';
import type { HTMLCanvasElement, HTMLElement, Window } from 'happy-dom';
import { afterEach, vitest } from 'vitest';
import { siteScript } from '../../scripts/build-site.ts';
import { REPO } from './run.ts';
import { newWindow } from './studio-dom.ts';

export interface HeroLayout {
  readonly width: number;
  readonly height: number;
  readonly stageTop: number;
  readonly stageHeight: number;
  readonly ctaBottom: number;
}

export interface SeaOptions {
  readonly webgl?: boolean;
  readonly compiles?: boolean;
  readonly reducedMotion?: boolean;
  readonly layout?: HeroLayout;
  readonly missingHero?: boolean;
}

interface Seen {
  readonly uniforms: Map<string, number[]>;
  draws: number;
  viewport: number[] | null;
}

interface CanvasContext {
  options: unknown;
}

type FrameCallback = (timestamp: number) => void;

export const read = (rel: string): string => fs.readFileSync(`${REPO}/${rel}`, 'utf-8');
const SEA_JS = siteScript('tides-sea');
export const TIDES_CSS = read('apps/web/tides.css');
const HOME_PAGE_WITH_ITS_TOKENS_INLINE = read('apps/web/index.html')
  .replace('<link rel="stylesheet" href="tides.css">', () => `<style>${TIDES_CSS}</style>`)
  .replace(/<link rel="stylesheet" href="[^"]+">|<script src="[^"]+"><\/script>/g, '');
export const DESKTOP: HeroLayout = { width: 1512, height: 800, stageTop: 64, stageHeight: 736, ctaBottom: 387 };
export const PHONE: HeroLayout = { width: 390, height: 844, stageTop: 64, stageHeight: 980, ctaBottom: 712 };
const CTA_HEIGHT = 46;
const CONSOLE_LEVELS = ['error', 'warn', 'log', 'info'] as const;

function fakeWebgl(compiles: boolean): { readonly context: object; readonly seen: Seen } {
  const seen: Seen = { uniforms: new Map(), draws: 0, viewport: null };
  const keep = (name: string, ...values: number[]): void => {
    seen.uniforms.set(name, values);
  };
  const context = {
    VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4,
    ARRAY_BUFFER: 5, STATIC_DRAW: 6, FLOAT: 7, TRIANGLES: 8,
    createShader: () => ({}), shaderSource() {}, compileShader() {}, getShaderParameter: () => compiles,
    createProgram: () => ({}), attachShader() {}, linkProgram() {}, getProgramParameter: () => true, useProgram() {},
    createBuffer: () => ({}), bindBuffer() {}, bufferData() {},
    getAttribLocation: () => 0, enableVertexAttribArray() {}, vertexAttribPointer() {},
    getUniformLocation: (_program: unknown, name: string) => name,
    uniform1f: keep,
    uniform2f: keep,
    uniform3f: keep,
    viewport: (...box: number[]) => {
      seen.viewport = box.slice(2);
    },
    drawArrays: () => {
      seen.draws += 1;
    },
  };
  return { context, seen };
}

const openWindows: Window[] = [];

afterEach(async () => {
  vitest.restoreAllMocks();
  await Promise.all(openWindows.splice(0).map(view => view.happyDOM.close()));
});

const replaceMember = (target: object, name: string, value: unknown): void => {
  Object.defineProperty(target, name, { value, configurable: true, writable: true });
};

function heroPart(view: Window, selector: string): HTMLElement {
  const part = view.document.querySelector(selector);
  if (!(part instanceof view.HTMLElement)) throw new TypeError(`the home page has no ${selector}`);
  return part;
}

function heroCanvas(view: Window): HTMLCanvasElement {
  const canvas = view.document.querySelector('.hero-sea');
  if (!(canvas instanceof view.HTMLCanvasElement)) throw new TypeError('the home page has no .hero-sea canvas');
  return canvas;
}

function layOutTheHero(view: Window, layout: HeroLayout): HTMLCanvasElement {
  const rect = (offset: number, height: number) => () => new view.DOMRect(0, layout.stageTop + offset - view.scrollY, layout.width, height);
  const canvas = heroCanvas(view);
  Object.defineProperties(canvas, { clientWidth: { value: layout.width }, clientHeight: { value: layout.stageHeight } });
  vitest.spyOn(canvas, 'getBoundingClientRect').mockImplementation(rect(0, layout.stageHeight));
  vitest.spyOn(heroPart(view, '.hero-stage'), 'getBoundingClientRect').mockImplementation(rect(0, layout.stageHeight));
  vitest.spyOn(heroPart(view, '.hero-cta'), 'getBoundingClientRect').mockImplementation(rect(layout.ctaBottom - CTA_HEIGHT, CTA_HEIGHT));
  Object.defineProperty(view, 'devicePixelRatio', { value: 2 });
  return canvas;
}

function animationFramesOf(view: Window): Map<number, FrameCallback> {
  const frames = new Map<number, FrameCallback>();
  const clock = { next: 1 };
  replaceMember(view, 'requestAnimationFrame', (callback: FrameCallback) => {
    frames.set(clock.next, callback);
    return clock.next++;
  });
  replaceMember(view, 'cancelAnimationFrame', (id: number) => frames.delete(id));
  return frames;
}

type IntersectionCallback = (entries: ReadonlyArray<{ readonly isIntersecting: boolean }>) => void;

function heardWhenItComesOnScreen(view: Window): IntersectionCallback[] {
  const heard: IntersectionCallback[] = [];
  replaceMember(view, 'IntersectionObserver', class {
    constructor(callback: IntersectionCallback) {
      heard.push(callback);
    }

    observe(): void {}
  });
  return heard;
}

function complaintsIn(view: Window): () => unknown[][] {
  const spies = CONSOLE_LEVELS.map(level => vitest.spyOn(view.console, level).mockImplementation(() => {}));
  return () => spies.flatMap(spy => spy.mock.calls);
}

function seaWindow({ webgl = true, compiles = true, reducedMotion = false, layout = DESKTOP, missingHero = false }: SeaOptions) {
  const view = newWindow({ width: layout.width, height: layout.height });
  openWindows.push(view);
  view.happyDOM.settings.device.prefersReducedMotion = reducedMotion ? 'reduce' : 'no-preference';
  view.document.write(HOME_PAGE_WITH_ITS_TOKENS_INLINE);
  const canvas = layOutTheHero(view, layout);
  if (missingHero) heroPart(view, '.hero-cta').remove();
  const { context, seen } = fakeWebgl(compiles);
  const page: CanvasContext = { options: null };
  replaceMember(view.HTMLCanvasElement.prototype, 'getContext', (kind: string, options: unknown) => {
    page.options = options;
    return webgl && kind === 'webgl' ? context : null;
  });
  return { view, canvas, seen, page };
}

function runSeaFrames(frames: Map<number, FrameCallback>, count = 1): void {
  for (let index = 0; index < count; index += 1) {
    const pending = [...frames.values()];
    frames.clear();
    for (const callback of pending) callback(1000 + 16 * index);
  }
}

const uniformOf = (seen: Seen, name: string): number[] => seen.uniforms.get(name) ?? [];

function seaControls(view: Window, seen: Seen, layout: HeroLayout) {
  const { document } = view;
  return {
    showTab: (shown: boolean): void => {
      Object.defineProperty(document, 'hidden', { value: !shown, configurable: true });
      document.dispatchEvent(new view.Event('visibilitychange'));
    },
    scrollTo: (top: number): void => view.scrollTo(0, top),
    pointer: (clientX: number, clientY: number): boolean => view.dispatchEvent(new view.PointerEvent('pointermove', { clientX, clientY })),
    uniform: (name: string): number[] => uniformOf(seen, name),
    horizonFromTop: (): number => (1 - (uniformOf(seen, 'uHorizon')[0] ?? Number.NaN)) * layout.stageHeight,
  };
}

export interface SeaPage {
  readonly seen: Seen;
  readonly canvas: HTMLCanvasElement;
  readonly page: CanvasContext;
  readonly complaints: () => unknown[][];
  readonly showTab: (shown: boolean) => void;
  readonly scrollTo: (top: number) => void;
  readonly pointer: (clientX: number, clientY: number) => boolean;
  readonly uniform: (name: string) => number[];
  readonly horizonFromTop: () => number;
  readonly listensTo: (type: string) => boolean;
  readonly pendingFrames: () => number;
  readonly runFrames: (count?: number) => void;
  readonly setOnScreen: (isIntersecting: boolean) => void;
}

export function seaPage(options: SeaOptions = {}): SeaPage {
  const { view, canvas, seen, page } = seaWindow(options);
  const frames = animationFramesOf(view);
  const intersections = heardWhenItComesOnScreen(view);
  const complaints = complaintsIn(view);
  const listening = vitest.spyOn(view, 'addEventListener');
  runInContext(SEA_JS, view);
  return {
    seen, canvas, page, complaints,
    ...seaControls(view, seen, options.layout ?? DESKTOP),
    listensTo: (type: string): boolean => listening.mock.calls.some(([heard]) => heard === type),
    pendingFrames: (): number => frames.size,
    runFrames: (count?: number): void => runSeaFrames(frames, count),
    setOnScreen: (isIntersecting: boolean): void => intersections.forEach(callback => callback([{ isIntersecting }])),
  };
}
