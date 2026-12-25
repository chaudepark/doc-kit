import { _escAttr, _visW } from './compiler-escape.ts';
import { _numberAt } from './compiler-table.ts';

type FlowNode = readonly [string, string, boolean];
type FlowRow = readonly [FlowNode[], string[]];
type FlowEdge = { from: number; to: number; label: string; back?: boolean };
type FlowGraph = { nodes: FlowNode[]; edges: FlowEdge[] };
type FlowGraphBuild = { nodes: FlowNode[]; ids: Map<string, number>; edges: Map<string, { from: number; to: number; labels: string[] }> };
type Point = { readonly x: number; readonly y: number };
type FlowPicture = { readonly width: number; readonly height: number; readonly parts: readonly string[] };

const _FLOW_BOX_HEIGHT = 54;
const _FLOW_SLOT = _FLOW_BOX_HEIGHT + 24;
const _f1 = (value: number): string => value.toFixed(1);
const _isHighlighted = (text: string): boolean => text.startsWith('*') && text.endsWith('*') && text.length > 2;
function _flowNode(part: string | undefined): FlowNode {
  const trimmed = (part || '').trim();
  const highlighted = _isHighlighted(trimmed);
  const text = highlighted ? trimmed.slice(1, -1).trim() : trimmed;
  const withSub = text.match(/^(.+?)\s*[（(]([^）)]+)[）)]$/);
  return withSub ? [(withSub[1] ?? '').trim(), (withSub[2] ?? '').trim(), highlighted] : [text, '', highlighted];
}
function _flowRow(line: string): FlowRow {
  const parts: (string | undefined)[] = line.split(/\s*(?:-\[([^\]]+)\]->|->|→)\s*/);
  const nodes = parts.filter((_, position) => position % 2 === 0).map(part => _flowNode(part));
  const edges = parts.filter((_, position) => position % 2 === 1).map(part => (part || '').trim());
  return [nodes, edges];
}
function _flowNodeLabel([text, sub]: readonly [string, string], centerX: string, top: number): string {
  if (!sub) return `<text class="dk-flow-label" x="${centerX}" y="${top + 32}" text-anchor="middle">${_escAttr(text)}</text>`;
  return `<text class="dk-flow-label" x="${centerX}" y="${top + 23}" text-anchor="middle">${_escAttr(text)}</text><text class="dk-flow-sub" x="${centerX}" y="${top + 41}" text-anchor="middle">${_escAttr(sub)}</text>`;
}
const _flowBoxWidth = (text: string, sub: string): number => Math.max(116, Math.floor(Math.max(_visW(text) * 8 + 32, sub ? _visW(sub) * 6.5 + 28 : 0)));
function _drawFlowNode(parts: string[], [text, sub, highlighted]: FlowNode, origin: Point): number {
  const boxWidth = _flowBoxWidth(text, sub);
  parts.push(`<rect class="${highlighted ? 'dk-flow-box-hi' : 'dk-flow-box'}" x="${origin.x}" y="${origin.y}" width="${boxWidth}" height="${_FLOW_BOX_HEIGHT}" rx="8"/>`);
  parts.push(_flowNodeLabel([text, sub], _f1(origin.x + boxWidth / 2), origin.y));
  return origin.x + boxWidth;
}
function _drawFlowEdge(parts: string[], label: string, origin: Point): number {
  const gap = label ? Math.max(48, _visW(label) * 7 + 26) : 48, right = origin.x + gap, middle = origin.y + _FLOW_BOX_HEIGHT / 2;
  parts.push(`<line class="dk-flow-edge" x1="${origin.x}" y1="${_f1(middle)}" x2="${right - 8}" y2="${_f1(middle)}"/><polygon class="dk-flow-arrow" points="${right - 8},${_f1(middle - 4.5)} ${right},${_f1(middle)} ${right - 8},${_f1(middle + 4.5)}"/>`);
  if (label) parts.push(`<text class="dk-flow-edge-lbl" x="${_f1((origin.x + right - 4) / 2)}" y="${_f1(middle - 8)}" text-anchor="middle">${_escAttr(label)}</text>`);
  return right;
}
function _drawFlowRow(parts: string[], [nodes, edges]: FlowRow, top: number): number {
  let left = 16;
  for (const [position, node] of nodes.entries()) {
    left = _drawFlowNode(parts, node, { x: left, y: top });
    if (position < nodes.length - 1) left = _drawFlowEdge(parts, edges[position] || '', { x: left, y: top });
  }
  return left;
}
function _flowPicture(rows: readonly FlowRow[]): FlowPicture {
  const parts: string[] = [];
  let top = 16, width = 0;
  for (const row of rows) {
    width = Math.max(width, _drawFlowRow(parts, row, top) + 16);
    top += _FLOW_BOX_HEIGHT + 24;
  }
  return { width, height: top - 8, parts };
}
const _flowRowWords = ([nodes, edges]: FlowRow): string => nodes.map(([text, sub], position) => `${text}${sub ? `, ${sub}` : ''}${edges[position] ? ` (${edges[position]})` : ''}`).join(' → ');
const _flowWords = (rows: readonly FlowRow[]): string => rows.map(row => _flowRowWords(row)).join('; ');
function _flowRepeats(rows: readonly FlowRow[]): boolean {
  const names = rows.flatMap(([nodes]) => nodes.map(([text]) => text)).filter(Boolean);
  return new Set(names).size < names.length;
}
function _flowNodeId(graph: FlowGraphBuild, [text, sub, highlighted]: FlowNode): number {
  const key = text ? `=${text}` : `#${graph.nodes.length}`;
  const id = graph.ids.get(key) ?? graph.nodes.push([text, '', false]) - 1;
  const [, firstSub, accented] = graph.nodes[id] ?? [text, '', false];
  graph.ids.set(key, id);
  graph.nodes[id] = [text, firstSub || sub, accented || highlighted];
  return id;
}
function _flowAddEdge(graph: FlowGraphBuild, [source, target]: readonly [number, number], label: string): void {
  const key = `${source}>${target}`;
  const edge = graph.edges.get(key) || { from: source, to: target, labels: [] };
  if (label && !edge.labels.includes(label)) edge.labels.push(label);
  graph.edges.set(key, edge);
}
function _flowGraph(rows: readonly FlowRow[]): FlowGraph {
  const graph: FlowGraphBuild = { nodes: [], ids: new Map(), edges: new Map() };
  for (const [nodes, labels] of rows) {
    const ids = nodes.map(node => _flowNodeId(graph, node));
    for (let i = 1; i < ids.length; i++) _flowAddEdge(graph, [_numberAt(ids, i - 1), _numberAt(ids, i)], labels[i - 1] || '');
  }
  const edges = [...graph.edges.values()].map(edge => ({ from: edge.from, to: edge.to, label: edge.labels.join(', ') }));
  return { nodes: graph.nodes, edges };
}

export { _FLOW_BOX_HEIGHT, _FLOW_SLOT, _drawFlowNode, _f1, _flowBoxWidth, _flowGraph, _flowRepeats, _flowPicture, _flowRow, _flowWords, type FlowEdge, type FlowGraph, type FlowPicture, type FlowRow, type Point };
