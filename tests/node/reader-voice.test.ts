import assert from 'node:assert/strict';
import type { Element, Window } from 'happy-dom';
import { test } from 'vitest';
import { withReaderText } from '../../packages/cli/cli/page.ts';
import { compileMd } from '../../packages/cli/studio/js/compiler.ts';
import { read } from './compiler-spec-support.ts';
import { declarations } from './css-ast.ts';
import { pageScriptJs } from './page-script.ts';
import { newWindow } from './studio-dom.ts';
import { runScriptElement } from './studio-preview.ts';

const KIT_CSS = 'packages/cli/src/kit.css';
const GUIDE = '# Guide\n\nRead this.\n\nThen that.\n\nAnd the end.\n';
const JA_GUIDE = '# 手引き\n\nこれを読みます。\n';
const EVERYTHING = [
  '# Guide', 'Open {漢字|かんじ} Settings → Privacy — now.', '![A cat on a mat](cat.png)',
  '| Fruit | Price | Stock |\n| --- | --- | --- |\n| Apple | 100 | Yes |\n| Pear | 80 | No |', ':::flow\nWrite -> Check -> Share\n:::', '## Next', 'Done.',
].join('\n\n') + '\n';
const page = (markdown: string): string => compileMd(markdown, 'doc.md', {}).fullHtml;

type Voice = { readonly name: string; readonly lang: string; readonly localService: boolean };
const voice = (name: string, lang: string, localService = true): Voice => ({ name, lang, localService });
const KYOKO = voice('Kyoko', 'ja-JP'), EDDY = voice('Eddy (Japanese (Japan))', 'ja-JP'), GOOGLE = voice('Google 日本語', 'ja-JP', false);
const SAMANTHA = voice('Samantha', 'en-US'), DANIEL = voice('Daniel', 'en-GB'), FRED = voice('Fred', 'en-US');

class SpokenUtterance {
  lang = '';
  rate = 1;
  voice: Voice | null = null;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readonly text: string;
  constructor(text: string) {
    this.text = text;
  }
}

type Speech = { voices: readonly Voice[]; cancels: number; onvoiceschanged: (() => void) | null; readonly spoken: SpokenUtterance[]; readonly delays: number[] };
type Listening = { readonly view: Window; readonly speech: Speech };
type PageOptions = { readonly voices?: readonly Voice[]; readonly storage?: Record<string, string> };

function stubSpeech(view: Window, speech: Speech): void {
  const synthesis = { cancel: () => speech.cancels++, speak: (utterance: SpokenUtterance) => speech.spoken.push(utterance), getVoices: () => speech.voices };
  Object.defineProperty(synthesis, 'onvoiceschanged', { set: (listener: () => void) => { speech.onvoiceschanged = listener; } });
  const runNow = (run: () => void, delay: number): number => { speech.delays.push(delay); run(); return 0; };
  Object.assign(view, { SpeechSynthesisUtterance: SpokenUtterance, speechSynthesis: synthesis, setTimeout: runNow, clearTimeout: () => undefined });
  Object.defineProperty(view.HTMLElement.prototype, 'offsetParent', { get: () => view.document.body, configurable: true });
  Object.assign(view.HTMLElement.prototype, { scrollIntoView: () => undefined });
}

function openPage(markdown: string, options: PageOptions = {}): Listening {
  const view = newWindow({ storage: options.storage ?? {} });
  const speech: Speech = { voices: options.voices ?? [], cancels: 0, onvoiceschanged: null, spoken: [], delays: [] };
  view.document.write(page(markdown));
  stubSpeech(view, speech);
  runScriptElement(view, withReaderText(pageScriptJs()));
  return { view, speech };
}

function found(view: Window, selector: string): Element {
  const element = view.document.querySelector(selector);
  assert.ok(element, selector);
  return element;
}
const click = (view: Window, selector: string): boolean => found(view, selector).dispatchEvent(new view.MouseEvent('click', { bubbles: true, cancelable: true }));
const isHidden = (view: Window, selector: string): boolean => found(view, selector).hasAttribute('hidden');
const pressed = (view: Window, selector: string): string | null => found(view, selector).getAttribute('aria-pressed');
const lastSpoken = ({ spoken }: Speech): SpokenUtterance => spoken.at(-1) ?? new SpokenUtterance('nothing was spoken');
const finishSpeaking = (speech: Speech): void => lastSpoken(speech).onend?.();
const textsSpoken = ({ spoken }: Speech): string[] => spoken.map(utterance => utterance.text);
const voicesOffered = (view: Window): string[] => [...view.document.querySelectorAll('[data-speech-voice] option')].map(option => option.textContent);

function voicePickedFor(markdown: string, voices: readonly Voice[], storage: Record<string, string> = {}): string | undefined {
  const { view, speech } = openPage(markdown, { voices, storage });
  click(view, '[data-speak-page]');
  return lastSpoken(speech).voice?.name;
}

function pickedVoice(view: Window): string {
  const picker = found(view, '[data-speech-voice]');
  return picker instanceof view.HTMLSelectElement ? picker.value : '';
}

function pickVoice(view: Window, name: string): void {
  const picker = found(view, '[data-speech-voice]');
  Object.assign(picker, { value: name });
  picker.dispatchEvent(new view.Event('change', { bubbles: true }));
}

function readThrough(speech: Speech): string[] {
  for (let block = 0; block < 20; block++) finishSpeaking(speech);
  return textsSpoken(speech);
}

test('the header carries an easy-read toggle, a voice picker and a playback bar, in the language of the page', () => {
  const english = page(GUIDE), japanese = page(JA_GUIDE);
  assert.ok(english.includes('<div class="dk-seg"><button type="button" data-toggle-reading-aid aria-pressed="false" title="Wider letter and line spacing">Easy read</button></div>'));
  assert.ok(japanese.includes('<div class="dk-seg"><button type="button" data-toggle-reading-aid aria-pressed="false" title="文字と行の間隔を広げる">読みやすく</button></div>'));
  assert.ok(english.includes('>Normal</button><select data-speech-voice aria-label="Voice" hidden></select></div>'));
  assert.ok(japanese.includes('>ふつう</button><select data-speech-voice aria-label="声" hidden></select></div>'));
  assert.ok(english.includes('<div class="dk-seg dk-player" role="group" aria-label="Playback" hidden><button type="button" data-speech-step="-1" aria-label="Previous">←</button><button type="button" data-speech-pause aria-pressed="false">Pause</button><button type="button" data-speech-step="1" aria-label="Next">→</button><button type="button" data-speech-stop>Stop</button></div>'));
  assert.ok(japanese.includes('<div class="dk-seg dk-player" role="group" aria-label="再生の操作" hidden><button type="button" data-speech-step="-1" aria-label="前へ">←</button><button type="button" data-speech-pause aria-pressed="false">一時停止</button><button type="button" data-speech-step="1" aria-label="次へ">→</button><button type="button" data-speech-stop>停止</button></div>'));
});

test('speech picks the best voice on the device for the language of the page, and never a remote or a novelty one when another exists', () => {
  assert.equal(voicePickedFor(JA_GUIDE, [EDDY, GOOGLE, SAMANTHA, KYOKO]), 'Kyoko');
  assert.equal(voicePickedFor(JA_GUIDE, [KYOKO, voice('Kyoko (Enhanced)', 'ja-JP'), EDDY]), 'Kyoko (Enhanced)');
  assert.equal(voicePickedFor(JA_GUIDE, [EDDY, voice('Microsoft Haruka', 'ja-JP')]), 'Microsoft Haruka');
  assert.equal(voicePickedFor(JA_GUIDE, [voice('Otoya', 'ja_JP'), EDDY]), 'Otoya', 'a language written ja_JP is the same language');
  assert.equal(voicePickedFor(GUIDE, [FRED, KYOKO, DANIEL, SAMANTHA]), 'Samantha', 'of two good voices, the one of the same region');
  assert.equal(voicePickedFor(GUIDE, [FRED, DANIEL]), 'Daniel');
  assert.equal(voicePickedFor(GUIDE, [FRED]), 'Fred', 'a novelty voice is still better than a voice that ignores the speed');
  assert.equal(voicePickedFor(JA_GUIDE, [GOOGLE, SAMANTHA]), undefined, 'no voice on the device speaks the language: the browser chooses');
});

test('the voice picker lists the voices on the device for the page language, best first, and hides with fewer than two', async () => {
  const { view } = openPage(JA_GUIDE, { voices: [EDDY, GOOGLE, SAMANTHA, KYOKO] });
  assert.deepEqual(voicesOffered(view), ['Kyoko', 'Eddy (Japanese (Japan))']);
  assert.equal(isHidden(view, '[data-speech-voice]'), false);
  const alone = openPage(JA_GUIDE, { voices: [GOOGLE, KYOKO] });
  assert.equal(isHidden(alone.view, '[data-speech-voice]'), true);
  await Promise.all([view.happyDOM.close(), alone.view.happyDOM.close()]);
});

test('the voice the reader picks speaks at once, is kept for the next visit, and gives way when the device no longer has it', async () => {
  const { view, speech } = openPage(GUIDE, { voices: [SAMANTHA, DANIEL, FRED] });
  click(view, '[data-speak-page]');
  pickVoice(view, 'Daniel');
  assert.deepEqual([lastSpoken(speech).voice?.name, lastSpoken(speech).text, speech.spoken.length], ['Daniel', 'Guide', 2]);
  assert.equal(view.localStorage.getItem('dk-speech-voice'), 'Daniel');
  const next = openPage(GUIDE, { voices: [SAMANTHA, DANIEL], storage: { 'dk-speech-voice': 'Daniel' } });
  click(next.view, '[data-speak-page]');
  assert.deepEqual([pickedVoice(next.view), lastSpoken(next.speech).voice?.name], ['Daniel', 'Daniel']);
  assert.equal(voicePickedFor(GUIDE, [SAMANTHA, FRED], { 'dk-speech-voice': 'Daniel' }), 'Samantha');
  await Promise.all([view.happyDOM.close(), next.view.happyDOM.close()]);
});

test('voices the browser loads after the page opened are ranked when they arrive', async () => {
  const { view, speech } = openPage(JA_GUIDE);
  assert.equal(isHidden(view, '[data-speech-voice]'), true);
  speech.voices = [EDDY, KYOKO];
  speech.onvoiceschanged?.();
  assert.deepEqual(voicesOffered(view), ['Kyoko', 'Eddy (Japanese (Japan))']);
  click(view, '[data-speak-page]');
  assert.equal(lastSpoken(speech).voice?.name, 'Kyoko');
  await view.happyDOM.close();
});

test('listening reads ruby by its reading, arrows as words, and images, table rows and flow diagrams where they stand', async () => {
  const { view, speech } = openPage(EVERYTHING);
  click(view, '[data-speak-page]');
  assert.deepEqual(readThrough(speech), [
    'Guide', 'Open かんじ Settings, then Privacy, now.', 'A cat on a mat',
    'Apple, Price: 100, Stock: Yes', 'Pear, Price: 80, Stock: No', 'Flow diagram: Write, then Check, then Share', 'Next', 'Done.',
  ]);
  const japanese = openPage('# 手引き\n\n設定 → 表示\n');
  click(japanese.view, '[data-speak-page]');
  assert.deepEqual(readThrough(japanese.speech), ['手引き', '設定、次に、表示']);
  await Promise.all([view.happyDOM.close(), japanese.view.happyDOM.close()]);
});

test('listening pauses longer after a heading than between other blocks', async () => {
  const { view, speech } = openPage(GUIDE);
  click(view, '[data-speak-page]');
  finishSpeaking(speech);
  finishSpeaking(speech);
  assert.deepEqual(speech.delays, [350, 180]);
  await view.happyDOM.close();
});

test('the playback bar shows only while listening, and steps to the block before or after', async () => {
  const { view, speech } = openPage(GUIDE);
  assert.equal(isHidden(view, '.dk-player'), true);
  click(view, '[data-speak-page]');
  assert.equal(isHidden(view, '.dk-player'), false);
  for (const step of ['1', '1', '-1', '-1', '-1']) click(view, `[data-speech-step="${step}"]`);
  assert.deepEqual(textsSpoken(speech), ['Guide', 'Read this.', 'Then that.', 'Read this.', 'Guide', 'Guide']);
  assert.ok(found(view, 'h1').classList.contains('is-reading'));
  click(view, '[data-speech-stop]');
  assert.deepEqual([isHidden(view, '.dk-player'), pressed(view, '[data-speak-page]'), view.document.querySelector('.is-reading')], [true, 'false', null]);
  await view.happyDOM.close();
});

test('pause silences the voice and keeps the place, and a voice that was cut off never moves the reading on', async () => {
  const { view, speech } = openPage(GUIDE);
  for (const button of ['[data-speak-page]', '[data-speech-step="1"]']) click(view, button);
  const cutOff = lastSpoken(speech), cancels = speech.cancels;
  click(view, '[data-speech-pause]');
  assert.deepEqual([pressed(view, '[data-speech-pause]'), speech.cancels, speech.spoken.length], ['true', cancels + 1, 2]);
  for (const late of [cutOff.onend, cutOff.onerror]) late?.();
  assert.deepEqual([speech.spoken.length, isHidden(view, '.dk-player')], [2, false]);
  click(view, '[data-speech-pause]');
  assert.deepEqual([pressed(view, '[data-speech-pause]'), textsSpoken(speech)], ['false', ['Guide', 'Read this.', 'Read this.']]);
  await view.happyDOM.close();
});

test('a click on a block while listening reads on from that block, and does nothing when the page is silent', async () => {
  const { view, speech } = openPage(GUIDE);
  click(view, 'main p:nth-of-type(3)');
  assert.deepEqual(textsSpoken(speech), []);
  click(view, '[data-speak-page]');
  click(view, 'main p:nth-of-type(2)');
  finishSpeaking(speech);
  assert.deepEqual(textsSpoken(speech), ['Guide', 'Then that.', 'And the end.']);
  await view.happyDOM.close();
});

test('a browser that cannot speak shows no voice picker and no playback bar', async () => {
  const view = newWindow();
  view.document.write(page(GUIDE));
  runScriptElement(view, withReaderText(pageScriptJs()));
  assert.equal(view.document.querySelector('[data-speech-voice], .dk-player'), null);
  await view.happyDOM.close();
});

const readingAid = (view: Window): unknown[] => [view.document.documentElement.hasAttribute('data-reading-aid'), pressed(view, '[data-toggle-reading-aid]'), view.localStorage.getItem('dk-reading-aid')];

test('easy read widens the spacing of letters, words and lines, and is kept for the next visit', async () => {
  const { view } = openPage(GUIDE);
  assert.deepEqual(readingAid(view), [false, 'false', null]);
  click(view, '[data-toggle-reading-aid]');
  assert.deepEqual(readingAid(view), [true, 'true', 'on']);
  click(view, '[data-toggle-reading-aid]');
  assert.deepEqual(readingAid(view), [false, 'false', 'off']);
  const next = openPage(GUIDE, { storage: { 'dk-reading-aid': 'on' } });
  assert.deepEqual(readingAid(next.view), [true, 'true', 'on']);
  await Promise.all([view.happyDOM.close(), next.view.happyDOM.close()]);
});

test('easy read meets the WCAG text spacing values and marks the block being read with a ring', () => {
  const css = read(KIT_CSS);
  assert.deepEqual(declarations(css, ':root[data-reading-aid]'), { '--lh-body': '2', '--lh-body-ja': '2.1', '--ls-body': '0.12em', '--ls-body-ja': '0.12em', 'word-spacing': '0.16em' });
  assert.deepEqual(declarations(css, ':root[data-reading-aid] .is-reading'), { outline: '2px solid var(--accent)', 'outline-offset': '4px' });
  assert.deepEqual(declarations(css, '.dk-player'), { position: 'fixed', 'inset-block-end': 'var(--s-4)', 'inset-inline-end': 'var(--s-4)', 'z-index': '60', 'box-shadow': 'var(--shadow-balloon)' });
  assert.equal(declarations(css, '.dk-player[hidden]')['display'], 'none');
});
