import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Language, Parser, type Node } from 'web-tree-sitter';

export interface RustParam {
  readonly name: string;
  readonly type: string;
}

export interface RustFunction {
  readonly name: string;
  readonly isAsync: boolean;
  readonly attributes: readonly string[];
  readonly params: readonly RustParam[];
  readonly returnType: string;
  readonly body: string;
}

export interface RustLiteral {
  readonly line: number;
  readonly text: string;
  readonly isPanicMessage: boolean;
}

const ATTRIBUTE_SIBLINGS = new Set(['attribute_item', 'line_comment', 'block_comment']);
const STRING_LITERALS = ['string_literal', 'raw_string_literal'];
const PANIC_MACROS = new Set(['panic', 'unreachable']);
const RUST_ESCAPES: Readonly<Record<string, string>> = { n: '\n', t: '\t', r: '\r', '0': '\0' };
const RUST_ESCAPE = /\\(?:u\{[0-9a-fA-F]+\}|x[0-9a-fA-F]{2}|.)/gs;
const CODE_ESCAPE = /^\\(?:u\{([0-9a-fA-F]+)\}|x([0-9a-fA-F]{2}))$/;
const TEST_MODULE = '#[cfg(test)]';

await Parser.init();
const PARSER = new Parser();
PARSER.setLanguage(await Language.load(readFileSync(fileURLToPath(import.meta.resolve('tree-sitter-rust/tree-sitter-rust.wasm')))));

function withRustTree<Value>(source: string, read: (root: Node) => Value): Value {
  const tree = PARSER.parse(source);
  assert.ok(tree, 'tree-sitter returned no tree');
  try {
    const broken = tree.rootNode.descendantsOfType('ERROR')[0]?.startPosition.row;
    assert.ok(!tree.rootNode.hasError, `the Rust source does not parse (line ${(broken ?? -1) + 1})`);
    return read(tree.rootNode);
  } finally {
    tree.delete();
  }
}

export function attributesOf(item: Node): string[] {
  const found: string[] = [];
  let sibling = item.previousNamedSibling;
  while (sibling !== null && ATTRIBUTE_SIBLINGS.has(sibling.type)) {
    if (sibling.type === 'attribute_item') found.unshift(sibling.text.replace(/\s+/g, ''));
    sibling = sibling.previousNamedSibling;
  }
  return found;
}

const fieldText = (node: Node | null, field: string): string => node?.childForFieldName(field)?.text ?? '';

const paramOf = (param: Node): RustParam => ({ name: fieldText(param, 'pattern'), type: fieldText(param, 'type') });

function functionOf(item: Node): RustFunction {
  const params = item.childForFieldName('parameters')?.namedChildren.filter(child => child.type === 'parameter') ?? [];
  const modifiers = item.children.find(child => child.type === 'function_modifiers');
  return {
    name: fieldText(item, 'name'),
    isAsync: modifiers?.children.some(child => child.type === 'async') ?? false,
    attributes: attributesOf(item),
    params: params.map(paramOf),
    returnType: fieldText(item, 'return_type'),
    body: (item.childForFieldName('body')?.text ?? '{}').slice(1, -1),
  };
}

export const rustFunctions = (source: string): RustFunction[] => withRustTree(source, root => root.descendantsOfType('function_item').map(functionOf));

export function rustFunction(source: string, name: string): RustFunction {
  const [only, ...others] = rustFunctions(source).filter(item => item.name === name);
  assert.ok(only !== undefined && others.length === 0, `expected one fn ${name}`);
  return only;
}

const macroArgumentsOf = (invocation: Node): string => (invocation.namedChildren.find(child => child.type === 'token_tree')?.text ?? '()').slice(1, -1);

export const macroArguments = (source: string, macroName: string): string[] =>
  withRustTree(source, root =>
    root
      .descendantsOfType('macro_invocation')
      .filter(invocation => fieldText(invocation, 'macro') === macroName)
      .map(macroArgumentsOf),
  );

function escapeOf(sequence: string): string {
  const code = CODE_ESCAPE.exec(sequence);
  const hexDigits = code?.[1] ?? code?.[2];
  if (hexDigits !== undefined) return String.fromCodePoint(parseInt(hexDigits, 16));
  const escaped = sequence.slice(1);
  return RUST_ESCAPES[escaped] ?? escaped;
}

export const unescapeRust = (text: string): string => text.replace(/\\\n\s*/g, '').replace(RUST_ESCAPE, escapeOf);

function literalValue(literal: Node): string {
  if (literal.type === 'raw_string_literal') return literal.namedChildren.find(child => child.type === 'string_content')?.text ?? '';
  return unescapeRust(literal.text.slice(literal.text.indexOf('"') + 1, literal.text.lastIndexOf('"')));
}

function insideATestModule(node: Node): boolean {
  for (let ancestor = node.parent; ancestor !== null; ancestor = ancestor.parent) {
    if (ancestor.type === 'mod_item' && attributesOf(ancestor).includes(TEST_MODULE)) return true;
  }
  return false;
}

const isFirstArgument = (literal: Node, list: Node): boolean => list.firstNamedChild?.id === literal.id;

function isExpectMessage(list: Node): boolean {
  const callee = list.parent?.type === 'call_expression' ? list.parent.childForFieldName('function') : null;
  return callee?.type === 'field_expression' && fieldText(callee, 'field') === 'expect';
}

const isPanicMacroArgument = (list: Node): boolean => list.parent?.type === 'macro_invocation' && PANIC_MACROS.has(fieldText(list.parent, 'macro'));

function isPanicMessage(literal: Node): boolean {
  const list = literal.parent;
  if (list === null || !isFirstArgument(literal, list)) return false;
  return (list.type === 'arguments' && isExpectMessage(list)) || (list.type === 'token_tree' && isPanicMacroArgument(list));
}

const literalOf = (literal: Node): RustLiteral => ({ line: literal.startPosition.row + 1, text: literalValue(literal), isPanicMessage: isPanicMessage(literal) });

export const rustStringLiterals = (source: string): RustLiteral[] =>
  withRustTree(source, root =>
    root
      .descendantsOfType(STRING_LITERALS)
      .filter(literal => !insideATestModule(literal))
      .map(literalOf),
  );
