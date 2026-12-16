import assert from 'node:assert/strict';
import postcss from 'postcss';

const parsedSheets = new Map();

export function stylesheet(css) {
  if (!parsedSheets.has(css)) parsedSheets.set(css, postcss.parse(css));
  return parsedSheets.get(css);
}

const selectorOf = rule => rule.selectors.join(', ');
const declarationsIn = rule => rule.nodes.filter(node => node.type === 'decl');

function containersFor(css, atRule) {
  const root = stylesheet(css);
  if (atRule === null) return [root];
  return root.nodes.filter(node => node.type === 'atrule' && `@${node.name} ${node.params}` === atRule);
}

export function rulesFor(css, selector, atRule = null) {
  return containersFor(css, atRule).flatMap(container => container.nodes.filter(node => node.type === 'rule' && selectorOf(node) === selector));
}

export function declarationList(css, selector, atRule = null) {
  const rules = rulesFor(css, selector, atRule);
  assert.ok(rules.length > 0, `the stylesheet has no ${selector} rule${atRule === null ? ' at its top level' : ` in ${atRule}`}`);
  return rules.flatMap(declarationsIn).map(({ prop, value }) => [prop, value]);
}

export const declarations = (css, selector, atRule = null) => Object.fromEntries(declarationList(css, selector, atRule));

export function everyDeclaration(css) {
  const found = [];
  stylesheet(css).walkDecls(({ prop, value }) => found.push([prop, value]));
  return found;
}

export function topLevelSelectors(css) {
  return stylesheet(css).nodes.filter(node => node.type === 'rule').map(selectorOf);
}
