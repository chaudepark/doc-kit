import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { Window } from 'happy-dom';
import { test } from 'vitest';
import { range, read, scratchDir } from './compiler-spec-support.ts';
import { dockit } from './run.ts';
import { newWindow } from './studio-dom.ts';
import { messageFromTheParent, runScriptElement } from './studio-preview.ts';

interface Screen {
  readonly zoom: number;
  readonly screenDpr: number;
  readonly scale: string;
}

interface Geometry extends Screen {
  readonly contentCssPx: number;
  readonly windowHeight: number;
  readonly fontFactors: Readonly<Record<string, number>>;
}

interface Scripts {
  readonly html: string;
  readonly pageScript: string;
  readonly bridge: string;
}

interface ReadingPage {
  readonly run: (source: string, dataset?: Readonly<Record<string, string>>) => void;
  readonly scrollTo: (offset: number) => void;
  readonly message: (payload: unknown) => boolean;
  readonly paint: () => Promise<void>;
  readonly progress: () => string;
  readonly gapToBottom: () => number;
  readonly scrollY: () => number;
  readonly max: () => number;
  readonly close: () => Promise<void>;
}

function readerScaleFontFactorsOfKitCss(): Record<string, number> {
  const css = read('packages/cli/src/kit.css');
  const scaled = [...css.matchAll(/:root\[data-scale="(lg|xl|xxl)"\]\s*\{[^}]*font-size:\s*([0-9.]+)%/g)].map(([, scale = '', percent]) => [scale, Number(percent) / 100] as const);
  return { md: 1, ...Object.fromEntries(scaled) };
}

function studioTextScript(bundle: string, elementId: string): string {
  const found = new RegExp(`<script id="${elementId}" type="text/plain">([\\s\\S]*?)</script>`).exec(bundle);
  assert.ok(found, elementId);
  return (found[1] ?? '').replaceAll('<\\/script', '</script');
}

function pageScriptAndStudioBundle(): { html: string; pageScript: string; bundle: string } {
  const dir = scratchDir();
  const paragraphs = range(0, 60).map(index => `Paragraph ${index} of a long page.`).join('\n\n');
  fs.writeFileSync(`${dir}/long.md`, '# Long\n\n' + paragraphs + '\n');
  const page = dockit(['html', `${dir}/long.md`, '-o', `${dir}/long.html`]);
  assert.equal(page.code, 0, page.stderr);
  const html = fs.readFileSync(`${dir}/long.html`, 'utf-8');
  const pageScript = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)?.[1] ?? '';
  const studio = dockit(['playground', '-o', `${dir}/studio.html`]);
  assert.equal(studio.code, 0, studio.stderr);
  return { html, pageScript, bundle: fs.readFileSync(`${dir}/studio.html`, 'utf-8') };
}

function zoomedPageGeometry(view: Window, { contentCssPx, windowHeight, zoom, screenDpr, fontFactors }: Geometry): { root: Window['document']['documentElement']; scroll: { offset: number }; bottom: () => number } {
  const root = view.document.documentElement;
  const dpr = zoom * screenDpr;
  const contentHeight = (): number => contentCssPx * (fontFactors[root.getAttribute('data-scale') || 'md'] ?? Number.NaN);
  const viewportHeight = (): number => windowHeight / zoom;
  const bottom = (): number => Math.max(0, contentHeight() - viewportHeight());
  const snapDownToADevicePixel = (offset: number): number => Math.floor(Math.max(0, Math.min(bottom(), offset)) * dpr) / dpr;
  const scroll = { offset: 0 };
  Object.defineProperties(root, {
    scrollHeight: { get: () => Math.ceil(contentHeight()) },
    clientHeight: { get: () => Math.floor(viewportHeight()) },
    scrollTop: {
      get: () => scroll.offset,
      set: (offset: number) => {
        scroll.offset = snapDownToADevicePixel(offset);
        view.dispatchEvent(new view.Event('scroll'));
      },
    },
  });
  Object.defineProperties(view, { scrollY: { get: () => scroll.offset }, innerHeight: { get: () => Math.floor(viewportHeight()) }, devicePixelRatio: { value: dpr } });
  return { root, scroll, bottom };
}

function pageAt(geometry: Geometry, html: string): ReadingPage {
  const view = newWindow({ storage: { 'dk-scale': geometry.scale } });
  view.document.write(html);
  const { root, scroll, bottom } = zoomedPageGeometry(view, geometry);
  return {
    run: (source, dataset) => runScriptElement(view, source, dataset),
    scrollTo: offset => {
      root.scrollTop = offset;
    },
    message: payload => view.dispatchEvent(messageFromTheParent(view, payload, 'null')),
    paint: async () => new Promise(resolve => view.requestAnimationFrame(() => resolve())),
    progress: () => root.style.getPropertyValue('--dk-progress'),
    gapToBottom: () => bottom() - scroll.offset,
    scrollY: () => scroll.offset,
    max: () => root.scrollHeight - view.innerHeight,
    close: async () => view.happyDOM.close(),
  };
}

const READING_ZOOMS = [1, 0.9, 1.1, 1.25, 1.5, 1.75];
const READING_SCREENS = [1, 2].flatMap(screenDpr => ['md', 'lg', 'xl', 'xxl'].map(scale => ({ screenDpr, scale })));
const READING_CONTENT_HEIGHTS = [2400.3, 2999.7, 4321.55];
const readingScreensAt = (zoom: number): Screen[] => READING_SCREENS.map(screen => ({ zoom, ...screen }));
const contentsOn = (screen: Screen): Omit<Geometry, 'fontFactors'>[] => READING_CONTENT_HEIGHTS.map(contentCssPx => ({ contentCssPx, windowHeight: 777, ...screen }));
const READING_GEOMETRIES = READING_ZOOMS.flatMap(readingScreensAt).flatMap(contentsOn);
const geometryLabel = ({ zoom, screenDpr, scale, contentCssPx }: Geometry): string => `zoom ${zoom}, dpr ${screenDpr}, scale ${scale}, content ${contentCssPx}px`;

async function assertTheTopAndMiddleOfThePage(page: ReadingPage, label: string): Promise<void> {
  await page.paint();
  assert.equal(page.progress(), '0.0000', `top of the page: ${label}`);
  page.scrollTo(page.max() / 2);
  await page.paint();
  assert.equal(page.progress(), (page.scrollY() / page.max()).toFixed(4), `middle of the page: ${label}`);
}

async function assertSixPixelsAboveIsNotTheBottom(page: ReadingPage, label: string): Promise<void> {
  page.scrollTo(page.scrollY() - 6);
  await page.paint();
  assert.ok(Number(page.progress()) < 1, `6px above the bottom is not the bottom: ${label}`);
}

async function progressAtTheBottomOfThePage(geometry: Geometry, { html, pageScript }: Scripts): Promise<string[]> {
  const page = pageAt(geometry, html);
  const label = geometryLabel(geometry);
  page.run(pageScript);
  await assertTheTopAndMiddleOfThePage(page, label);
  page.scrollTo(1e9);
  await page.paint();
  const short = page.progress() === '1.0000' ? [] : [`page, ${label}: ${page.progress()} with ${page.gapToBottom().toFixed(3)}px left`];
  await assertSixPixelsAboveIsNotTheBottom(page, label);
  await page.close();
  return short;
}

async function progressAtTheEndOfTheStudioPreview(geometry: Geometry, { html, pageScript, bridge }: Scripts): Promise<string[]> {
  const preview = pageAt(geometry, html);
  preview.run(bridge, { session: 'S1', store: '{}' });
  preview.run(pageScript);
  preview.message({ dk: 'studio', s: 'S1', type: 'scroll', ratio: 1 });
  await preview.paint();
  const short = preview.progress() === '1.0000' ? [] : [`Studio preview synced to the editor's end, ${geometryLabel(geometry)}: ${preview.progress()}`];
  await preview.close();
  return short;
}

async function assertAPageThatFitsTheWindowKeepsAnEmptyBar(html: string, pageScript: string, fontFactors: Readonly<Record<string, number>>): Promise<void> {
  const pageThatFitsTheWindow = pageAt({ contentCssPx: 500.5, windowHeight: 777, zoom: 1.1, screenDpr: 2, scale: 'md', fontFactors }, html);
  pageThatFitsTheWindow.run(pageScript);
  await pageThatFitsTheWindow.paint();
  assert.equal(pageThatFitsTheWindow.progress(), '0.0000', 'a page with nothing to scroll keeps an empty bar');
  await pageThatFitsTheWindow.close();
}

test('reading progress reaches full at the bottom at any zoom and reader scale on a page and in the studio preview issue 121', async () => {
  const { html, pageScript, bundle } = pageScriptAndStudioBundle();
  assert.equal(studioTextScript(bundle, 'kit-js'), pageScript, "the Studio preview runs the page's own script");
  const scripts = { html, pageScript, bridge: studioTextScript(bundle, 'pv-bridge') };
  const fontFactors = readerScaleFontFactorsOfKitCss();
  const short: string[] = [];
  for (const geometry of READING_GEOMETRIES.map(each => ({ ...each, fontFactors }))) {
    short.push(...await progressAtTheBottomOfThePage(geometry, scripts), ...await progressAtTheEndOfTheStudioPreview(geometry, scripts));
  }
  assert.deepEqual(short, [], `the reading-progress bar stops short of full at the bottom:\n${short.join('\n')}`);
  await assertAPageThatFitsTheWindowKeepsAnEmptyBar(html, pageScript, fontFactors);
});
