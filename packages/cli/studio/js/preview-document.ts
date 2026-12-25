import type { CompiledPage } from './compiler-shell.ts';
import { esc } from './markup.ts';
import { previewSessionStore } from './preview-store.ts';
import { taggedPageElement } from './schemas/page.ts';
import { KIT_JS } from './state.ts';

type PreviewCut = readonly [name: string, start: number, end: number];
type PreviewCutSpec = { readonly name: string; readonly open: string; readonly close: string; readonly from: number };
type PreviewSplit = { readonly shell: string; readonly parts: Readonly<Record<string, string>> };
type CompiledPreview = Pick<CompiledPage, 'fullHtml' | 'mainHtml'>;

const PV_BRIDGE_JS = taggedPageElement('script', 'pv-bridge').textContent;
const PAGE_OWN_CSP_META = /<meta http-equiv="Content-Security-Policy" content="[^"]*">\n?/;

function pvToken(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

const previewCsp = (nonce: string): string => `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'">`;

function previewDocument(compiled: CompiledPreview, session: string, nonce: string): string {
  const store = esc(JSON.stringify(previewSessionStore()));
  const bridge = `<script nonce="${nonce}" data-session="${session}" data-store="${store}">${PV_BRIDGE_JS}</` + 'script>';
  const kitTag = `<script>${KIT_JS}</` + 'script>';
  const page = compiled.fullHtml.replace(PAGE_OWN_CSP_META, '').replace('<head>', () => `<head>${previewCsp(nonce)}`).replace('</head>', () => '<style data-preview-calm>html{scroll-behavior:auto!important}</style></head>');
  const kitAt = page.lastIndexOf(kitTag);
  if (kitAt < 0) return page.replace('</body>', () => bridge + '</body>');
  return page.slice(0, kitAt) + bridge + `<script nonce="${nonce}">${KIT_JS}</` + 'script>' + page.slice(kitAt + kitTag.length);
}

function previewCut(compiled: CompiledPreview, spec: PreviewCutSpec): PreviewCut | undefined {
  const page = compiled.fullHtml;
  const openAt = spec.from < 0 ? -1 : page.indexOf(spec.open, spec.from);
  if (openAt < 0) return undefined;
  const start = openAt + spec.open.length;
  const end = spec.name === 'main' ? start + compiled.mainHtml.length : page.indexOf(spec.close, start);
  if (end < 0 || page.slice(end, end + spec.close.length) !== spec.close) return undefined;
  return [spec.name, start, end];
}

function headingCutSpec(page: string, headerStart: number): PreviewCutSpec[] {
  const headingStart = headerStart < 0 ? -1 : page.indexOf('<h1', headerStart);
  if (headingStart < 0) return [];
  return [{ name: 'h1', open: page.slice(headingStart, page.indexOf('>', headingStart) + 1), close: '</h1>', from: headingStart }];
}

function previewCutSpecs(page: string): PreviewCutSpec[] {
  const headerStart = page.indexOf('<header class="dk-header">');
  return [
    { name: 'title', open: '<title>', close: '</title>', from: 0 },
    { name: 'readtime', open: '<span class="dk-readtime" ', close: '</span>', from: headerStart },
    ...headingCutSpec(page, headerStart),
    { name: 'toc', open: '<ol>', close: '</ol>', from: page.indexOf('<aside class="dk-toc"') },
    { name: 'main', open: '<main class="dk-main" id="all" tabindex="-1">\n', close: '\n</main>', from: 0 },
    { name: 'data', open: '<script id="dk-data" type="application/json">', close: '</' + 'script>', from: 0 },
  ];
}

function previewShellAround(page: string, cuts: readonly PreviewCut[]): PreviewSplit {
  const parts: Record<string, string> = {};
  let shell = '';
  let cutAt = 0;
  for (const [name, start, end] of cuts) {
    if (start < cutAt) return { shell: page, parts: {} };
    shell += page.slice(cutAt, start) + '\u0000' + name;
    parts[name] = page.slice(start, end);
    cutAt = end;
  }
  return { shell: shell + page.slice(cutAt), parts };
}

function previewParts(compiled: CompiledPreview): PreviewSplit {
  const cuts = previewCutSpecs(compiled.fullHtml).map(spec => previewCut(compiled, spec)).filter(cut => cut !== undefined);
  return previewShellAround(compiled.fullHtml, cuts.sort((earlier, later) => earlier[1] - later[1]));
}

export { PAGE_OWN_CSP_META, PV_BRIDGE_JS, previewCsp, previewCut, previewCutSpecs, previewDocument, previewParts, previewShellAround, pvToken };
