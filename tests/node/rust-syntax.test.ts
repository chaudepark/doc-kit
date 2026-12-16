import assert from 'node:assert/strict';
import { test } from 'node:test';
import { macroArguments, rustFunction, rustFunctions, rustStringLiterals } from './rust-syntax.ts';

const TRICKY_FUNCTIONS = [
  'fn brace() { let c = \'}\'; let after = 1; }',
  'fn borrow<\'a>(text: &\'a str, count: usize) -> &\'a str { let quote = \'"\'; &text[count..] }',
  '/* outer /* inner */ fn hidden() {} still a comment */',
  'impl Holder { #[tauri::command]\n pub async fn held(path: String, state: tauri::State<\'_, Holder>) -> Result<(), String> { Ok(()) } }',
].join('\n');

test('the rust reader takes whole function bodies past a brace character, lifetimes and nested block comments', () => {
  assert.deepEqual(rustFunctions(TRICKY_FUNCTIONS).map(item => item.name), ['brace', 'borrow', 'held']);
  assert.equal(rustFunction(TRICKY_FUNCTIONS, 'brace').body, ' let c = \'}\'; let after = 1; ');
  const borrow = rustFunction(TRICKY_FUNCTIONS, 'borrow');
  assert.deepEqual(borrow.params, [{ name: 'text', type: '&\'a str' }, { name: 'count', type: 'usize' }]);
  assert.equal(borrow.returnType, '&\'a str');
  assert.equal(borrow.body, ' let quote = \'"\'; &text[count..] ');
  const held = rustFunction(TRICKY_FUNCTIONS, 'held');
  assert.deepEqual([held.isAsync, held.attributes, held.params.map(param => param.type)], [true, ['#[tauri::command]'], ['String', 'tauri::State<\'_, Holder>']]);
});

test('the rust reader finds string literals outside comments and test modules and marks panic messages', () => {
  const source = [
    'fn a() { /* /* */ "in a comment" */ let _s = r#"raw "quoted" text"#; x.expect("an expect message"); }',
    'fn b() { unreachable!("an unreachable message"); let _s = format!("{} and \\u{65}scaped", 1); }',
    '#[cfg(test)]\nmod tests { fn t() { let _s = "test only"; } }',
  ].join('\n');
  assert.deepEqual(rustStringLiterals(source), [
    { line: 1, text: 'raw "quoted" text', isPanicMessage: false },
    { line: 1, text: 'an expect message', isPanicMessage: true },
    { line: 2, text: 'an unreachable message', isPanicMessage: true },
    { line: 2, text: '{} and escaped', isPanicMessage: false },
  ]);
  assert.deepEqual(macroArguments('fn m() { tauri::generate_handler![commands::one, commands::two]; }', 'tauri::generate_handler'), ['commands::one, commands::two']);
});

test('the rust reader refuses source it cannot parse instead of guessing', () => {
  assert.throws(() => rustFunctions('fn broken( { '), /does not parse/);
});

test('tree-sitter-rust 0.24.0, the last on npm, reads a local named raw borrowed and indexed as a raw borrow, so the sources name no such local', () => {
  assert.throws(() => rustFunctions('fn f(raw: &str) -> &str { &raw[1..] }'), /does not parse/);
});
