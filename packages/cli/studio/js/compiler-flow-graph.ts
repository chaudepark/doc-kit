import { _escAttr } from './compiler-escape.ts';
import { _FLOW_SLOT, _drawFlowNode, _f1, _flowGraph, _flowPicture, _flowRepeats, _flowRow, _flowWords, type FlowGraph, type FlowPicture, type FlowRow } from './compiler-flow.ts';
import { _flowLayout, type FlowLayout, type FlowRoute } from './compiler-flow-layout.ts';
import { _numberAt } from './compiler-table.ts';

type FlowPoint = readonly [number, number];
type FlowDrawing = { readonly parts: string[]; readonly arrows: Set<string> };
type RouteSegment = { readonly route: FlowRoute; readonly start: number; readonly index: number };

const _NO_POINT: FlowPoint = [NaN, NaN];
const _pointAt = (points: readonly FlowPoint[], index: number): FlowPoint => points[index] ?? _NO_POINT;
function _flowPush(points: FlowPoint[], point: FlowPoint): void {
  const count = points.length, last = _pointAt(points, count - 1);
  if (count > 1 && last[1] === point[1] && _pointAt(points, count - 2)[1] === point[1]) {
    points[count - 1] = point;
    return;
  }
  if (!count || last[0] !== point[0] || last[1] !== point[1]) points.push(point);
}
const _flowLeft = (lay: FlowLayout, id: number): number => _numberAt(lay.x, _numberAt(lay.layerOf, id));
const _flowColumnEnd = (lay: FlowLayout, id: number): number => _flowLeft(lay, id) + _numberAt(lay.w, _numberAt(lay.layerOf, id));
function _flowPushSegment(points: FlowPoint[], lay: FlowLayout, { route, start, index }: RouteSegment): void {
  const end = _flowColumnEnd(lay, _numberAt(route.chain, index - 1)), left = _flowLeft(lay, _numberAt(route.chain, index));
  const fromY = _numberAt(route.lineYs, index - 1), toY = _numberAt(route.lineYs, index);
  _flowPush(points, [Math.max(end, start), fromY]);
  _flowPush(points, [Math.max(end + 8, start), fromY]);
  _flowPush(points, [left - 16, toY]);
  _flowPush(points, [index < route.chain.length - 1 ? left : left - (route.back ? 0 : 8), toY]);
}
function _flowRoutePoints(lay: FlowLayout, route: FlowRoute): FlowPoint[] {
  const first = _numberAt(route.chain, 0);
  const start = _flowLeft(lay, first) + _numberAt(lay.widths, first) + (route.back ? 8 : 0);
  const points: FlowPoint[] = [[start, _numberAt(route.lineYs, 0)]];
  for (let i = 1; i < route.chain.length; i++) _flowPushSegment(points, lay, { route, start, index: i });
  return points;
}
const _flowArrow = (tip: number, middle: number, direction: number): string => `<polygon class="dk-flow-arrow" points="${tip - 8 * direction},${_f1(middle - 4.5)} ${tip},${_f1(middle)} ${tip - 8 * direction},${_f1(middle + 4.5)}"/>`;
function _flowLabelAt(lay: FlowLayout, route: FlowRoute): FlowPoint {
  const { chain, lineYs, back, run, labelAt } = route;
  if (run) return [_flowLeft(lay, _numberAt(chain, run)) + _numberAt(lay.w, _numberAt(lay.layerOf, _numberAt(chain, run))) / 2, _numberAt(lineYs, run) - 8];
  const middle = (_flowColumnEnd(lay, _numberAt(chain, labelAt)) + _flowLeft(lay, _numberAt(chain, labelAt + 1)) + (back ? 4 : -4)) / 2;
  const above = _numberAt(lineYs, labelAt), below = _numberAt(lineYs, labelAt + 1);
  return [middle, back ? Math.max(above, below) + 16 : Math.min(above, below) - 8];
}
function _drawFlowRoute(drawing: FlowDrawing, lay: FlowLayout, route: FlowRoute): void {
  const points = _flowRoutePoints(lay, route);
  drawing.parts.push(`<polyline class="dk-flow-edge" points="${points.map(point => `${point[0]},${point[1]}`).join(' ')}"/>`);
  const end = route.back ? _pointAt(points, 0) : _pointAt(points, points.length - 1);
  drawing.arrows.add(route.back ? _flowArrow(end[0] - 8, end[1], -1) : _flowArrow(end[0] + 8, end[1], 1));
  if (!route.label) return;
  const label = _flowLabelAt(lay, route);
  drawing.parts.push(`<text class="dk-flow-edge-lbl" x="${_f1(label[0])}" y="${_f1(label[1])}" text-anchor="middle">${_escAttr(route.label)}</text>`);
}
function _drawFlowSelfLoop(parts: string[], label: string, [right, top]: FlowPoint): void {
  parts.push(`<polyline class="dk-flow-edge" points="${right - 16},${top} ${right - 16},${top - 10} ${right - 40},${top - 10} ${right - 40},${top - 8}"/>`);
  parts.push(`<polygon class="dk-flow-arrow" points="${right - 44.5},${top - 8} ${right - 40},${top} ${right - 35.5},${top - 8}"/>`);
  if (label) parts.push(`<text class="dk-flow-edge-lbl" x="${_f1(right - 52)}" y="${_f1(top - 3)}" text-anchor="end">${_escAttr(label)}</text>`);
}
function _drawFlowGraph(graph: FlowGraph, lay: FlowLayout): string[] {
  const drawing: FlowDrawing = { parts: [], arrows: new Set() };
  for (const route of lay.routes) _drawFlowRoute(drawing, lay, route);
  drawing.parts.push(...drawing.arrows);
  graph.nodes.forEach((node, id) => _drawFlowNode(drawing.parts, node, { x: _flowLeft(lay, id), y: _numberAt(lay.top, id) }));
  for (const edge of graph.edges.filter(loop => loop.from === loop.to)) _drawFlowSelfLoop(drawing.parts, edge.label, [_flowLeft(lay, edge.from) + _numberAt(lay.widths, edge.from), _numberAt(lay.top, edge.from)]);
  return drawing.parts;
}
function _flowGraphPicture(rows: readonly FlowRow[]): FlowPicture {
  const graph = _flowGraph(rows);
  const lay = _flowLayout(graph);
  const parts = _drawFlowGraph(graph, lay);
  const last = lay.x.length - 1;
  return { width: _numberAt(lay.x, last) + _numberAt(lay.w, last) + 16, height: 16 + lay.slots * _FLOW_SLOT - 8, parts };
}
const _flowRows = (inner: readonly string[]): FlowRow[] => inner.map(line => line.trim()).filter(Boolean).map(line => _flowRow(line)).filter(([nodes]) => nodes.length);
function _flowDiagram(rows: readonly FlowRow[], id: string, title: string): string {
  const { width, height, parts } = _flowRepeats(rows) ? _flowGraphPicture(rows) : _flowPicture(rows);
  return `<svg role="img" aria-labelledby="${id}.t ${id}.d" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}"><title id="${id}.t">${title}</title><desc id="${id}.d">${_escAttr(_flowWords(rows))}</desc>${parts.join('')}</svg>`;
}

export { _flowDiagram, _flowRows };
