import assert from 'node:assert/strict';
import { test } from 'node:test';
import { esc, html, unwrapMarkup } from '../../packages/cli/studio/js/markup.ts';

const HOSTILE = `<img src=x onerror="alert('x')">&`;

test('studio markup escapes every value it is given and passes through only markup it built itself', () => {
  assert.equal(esc(HOSTILE), '&lt;img src=x onerror=&quot;alert(&#x27;x&#x27;)&quot;&gt;&amp;', 'esc escapes & < > " and \'');
  const row = name => html`<li title="${name}">${name}</li>`;
  assert.equal(unwrapMarkup(html`<ul>${[HOSTILE, 'b'].map(row)}</ul>`), `<ul><li title="${esc(HOSTILE)}">${esc(HOSTILE)}</li><li title="b">b</li></ul>`, 'nested markup is kept, every value is escaped once');
  assert.equal(unwrapMarkup(html`${3}${true}${[HOSTILE]}`), `3true${esc(HOSTILE)}`, 'numbers, booleans and lists of text are text');
  assert.equal(unwrapMarkup(HOSTILE), esc(HOSTILE), 'a plain string handed to the unwrapper is escaped, not trusted');
  assert.equal(unwrapMarkup({ toString: () => HOSTILE }), esc(HOSTILE), 'an object that looks like markup is escaped too');
});
