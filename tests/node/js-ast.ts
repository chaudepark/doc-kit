import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Visitor, parseSync, type ESTree } from 'rolldown/utils';

export type FunctionNode = ESTree.Function;
export type ObjectNode = ESTree.ObjectExpression;
export type CallNode = ESTree.CallExpression;
export type ArrayElement = ESTree.ArrayExpressionElement;

export interface StringNode extends ESTree.Span {
  readonly value: string;
}

export interface JsNodes {
  readonly calls: CallNode[];
  readonly functions: FunctionNode[];
  readonly strings: StringNode[];
  readonly templates: ESTree.TemplateLiteral[];
  readonly assignments: ESTree.AssignmentExpression[];
  readonly declarators: ESTree.VariableDeclarator[];
}

export interface JsModule {
  readonly file: string;
  readonly text: string;
  readonly program: ESTree.Program;
  readonly nodes: JsNodes;
}

function collectNodes(program: ESTree.Program): JsNodes {
  const nodes: JsNodes = { calls: [], functions: [], strings: [], templates: [], assignments: [], declarators: [] };
  new Visitor({
    CallExpression: node => nodes.calls.push(node),
    FunctionDeclaration: node => nodes.functions.push(node),
    FunctionExpression: node => nodes.functions.push(node),
    Literal: node => {
      if (typeof node.value === 'string') nodes.strings.push({ value: node.value, start: node.start, end: node.end });
    },
    TemplateLiteral: node => nodes.templates.push(node),
    AssignmentExpression: node => nodes.assignments.push(node),
    VariableDeclarator: node => nodes.declarators.push(node),
  }).visit(program);
  return nodes;
}

export function parseJs(file: string, text: string): JsModule {
  const parsed = parseSync(file, text, { preserveParens: false });
  assert.deepEqual(parsed.errors.map(error => error.message), [], `${file} does not parse as JavaScript or TypeScript`);
  return { file, text, program: parsed.program, nodes: collectNodes(parsed.program) };
}

export const readJs = (file: string): JsModule => parseJs(file, readFileSync(file, 'utf-8'));

export const textOf = (module: JsModule, node: ESTree.Span): string => module.text.slice(node.start, node.end);

export const isWithin = (outer: ESTree.Span, inner: ESTree.Span): boolean => inner.start >= outer.start && inner.end <= outer.end;

export const identifierName = (node: ESTree.Node | null | undefined): string | undefined => (node?.type === 'Identifier' ? node.name : undefined);

const plainTemplateText = (node: ESTree.TemplateLiteral): string | undefined => (node.expressions.length === 0 ? (node.quasis[0]?.value.cooked ?? undefined) : undefined);

export function stringValue(node: ESTree.Node | null | undefined): string | undefined {
  if (node?.type === 'TemplateLiteral') return plainTemplateText(node);
  return node?.type === 'Literal' && typeof node.value === 'string' ? node.value : undefined;
}

export const callsTo = (module: JsModule, name: string): CallNode[] => module.nodes.calls.filter(call => identifierName(call.callee) === name);

export const callsWithin = (module: JsModule, outer: ESTree.Span, name: string): CallNode[] => callsTo(module, name).filter(call => isWithin(outer, call));

export function functionNamed(module: JsModule, name: string): FunctionNode {
  const found = module.nodes.functions.filter(node => node.type === 'FunctionDeclaration' && node.id?.name === name);
  assert.equal(found.length, 1, `${module.file} declares one function ${name}`);
  const [declared] = found;
  assert.ok(declared, `${module.file} declares function ${name}`);
  return declared;
}

export function bodyOf(module: JsModule, node: FunctionNode): string {
  assert.ok(node.body, `${module.file}: function ${node.id?.name ?? '(anonymous)'} has a body`);
  return module.text.slice(node.body.start + 1, node.body.end - 1);
}

export const enclosingFunctions = (module: JsModule, inner: ESTree.Span): FunctionNode[] => module.nodes.functions.filter(node => isWithin(node, inner));

function propertyKey(property: ESTree.ObjectPropertyKind): string {
  assert.ok(property.type === 'Property' && !property.computed, `a spread or computed key is not a key a reader can name: ${property.type}`);
  const key = identifierName(property.key) ?? stringValue(property.key);
  assert.ok(key !== undefined, `unexpected object key ${property.key.type}`);
  return key;
}

export const objectKeys = (object: ObjectNode): string[] => object.properties.map(propertyKey);

export function propertyNamed(object: ObjectNode, key: string): ESTree.Expression | undefined {
  const found = object.properties.find(property => property.type === 'Property' && !property.computed && propertyKey(property) === key);
  return found?.type === 'Property' ? found.value : undefined;
}

export function assignedObject(module: JsModule, objectName: string, propertyName: string): ObjectNode {
  const found = module.nodes.assignments.filter(({ left }) => left.type === 'MemberExpression' && identifierName(left.object) === objectName && identifierName(left.property) === propertyName);
  assert.equal(found.length, 1, `${module.file} assigns ${objectName}.${propertyName} once`);
  const right = found[0]?.right;
  assert.ok(right?.type === 'ObjectExpression', `${module.file} assigns an object literal to ${objectName}.${propertyName}`);
  return right;
}

export function declaredArray(module: JsModule, name: string): ESTree.ArrayExpression {
  const found = module.nodes.declarators.filter(({ id }) => identifierName(id) === name);
  assert.equal(found.length, 1, `${module.file} declares ${name} once`);
  const init = found[0]?.init;
  assert.ok(init?.type === 'ArrayExpression', `${module.file} declares ${name} as an array literal`);
  return init;
}
