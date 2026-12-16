import assert from 'node:assert/strict';
import { test } from 'vitest';
import { type Markup, esc, html, unwrapMarkup } from '../../packages/cli/studio/js/markup.ts';

const HOSTILE = `<img src=x onerror="alert('x')">&`;

const unwrappedOffType = (value: unknown): unknown => {
  const unwrapped: unknown = Reflect.apply(unwrapMarkup, undefined, [value]);
  return unwrapped;
};

test('studio markup escapes every value it is given and passes through only markup it built itself', () => {
  assert.equal(esc(HOSTILE), '&lt;img src=x onerror=&quot;alert(&#x27;x&#x27;)&quot;&gt;&amp;', 'esc escapes & < > " and \'');
  const row = (name: string): Markup => html`<li title="${name}">${name}</li>`;
  assert.equal(unwrapMarkup(html`<ul>${[HOSTILE, 'b'].map(row)}</ul>`), `<ul><li title="${esc(HOSTILE)}">${esc(HOSTILE)}</li><li title="b">b</li></ul>`, 'nested markup is kept, every value is escaped once');
  assert.equal(unwrapMarkup(html`${3}${true}${[HOSTILE]}`), `3true${esc(HOSTILE)}`, 'numbers, booleans and lists of text are text');
  assert.equal(unwrappedOffType(HOSTILE), esc(HOSTILE), 'a plain string handed to the unwrapper is escaped, not trusted');
  assert.equal(unwrappedOffType({ toString: () => HOSTILE }), esc(HOSTILE), 'an object that looks like markup is escaped too');
});
