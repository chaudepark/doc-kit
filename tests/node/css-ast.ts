import assert from 'node:assert/strict';
import postcss, { type Container, type Declaration, type Root, type Rule } from 'postcss';

export type DeclarationPair = [string, string];

const parsedSheets = new Map<string, Root>();

export function stylesheet(css: string): Root {
  const parsed = parsedSheets.get(css) ?? postcss.parse(css);
  parsedSheets.set(css, parsed);
  return parsed;
}

const selectorOf = (rule: Rule): string => rule.selectors.join(', ');
const declarationsIn = (rule: Rule): Declaration[] => rule.nodes.flatMap(node => (node.type === 'decl' ? [node] : []));

function containersFor(css: string, atRule: string | null): Container[] {
  const root = stylesheet(css);
  if (atRule === null) return [root];
  return root.nodes.flatMap(node => (node.type === 'atrule' && `@${node.name} ${node.params}` === atRule ? [node] : []));
}

export function rulesFor(css: string, selector: string, atRule: string | null = null): Rule[] {
  return containersFor(css, atRule).flatMap(container => (container.nodes ?? []).flatMap(node => (node.type === 'rule' && selectorOf(node) === selector ? [node] : [])));
}

export function declarationList(css: string, selector: string, atRule: string | null = null): DeclarationPair[] {
  const rules = rulesFor(css, selector, atRule);
  assert.ok(rules.length > 0, `the stylesheet has no ${selector} rule${atRule === null ? ' at its top level' : ` in ${atRule}`}`);
  return rules.flatMap(declarationsIn).map(({ prop, value }) => [prop, value]);
}

export const declarations = (css: string, selector: string, atRule: string | null = null): Record<string, string> => Object.fromEntries(declarationList(css, selector, atRule));

export function everyDeclaration(css: string): DeclarationPair[] {
  const found: DeclarationPair[] = [];
  stylesheet(css).walkDecls(({ prop, value }) => {
    found.push([prop, value]);
  });
  return found;
}

export function topLevelSelectors(css: string): string[] {
  return stylesheet(css).nodes.flatMap(node => (node.type === 'rule' ? [selectorOf(node)] : []));
}
