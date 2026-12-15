import { _visW } from './compiler-escape.ts';
import { _FLOW_BOX_HEIGHT, _FLOW_SLOT, _flowBoxWidth, type FlowEdge, type FlowGraph } from './compiler-flow.ts';
import { _numberAt } from './compiler-table.ts';

type FlowLink = readonly [number, number, boolean];
type Neighbours = { preds: number[][]; succs: number[][] };
type FlowOrder = { layerOf: number[]; order: number[][]; below: Set<number>; slots: number };
type FlowRoute = { chain: number[]; lineYs: number[]; back: boolean; label: string; run: number; labelAt: number };
type RouteLink = { readonly edge: FlowEdge; readonly chain: number[]; readonly off: number };
type ColumnSizes = { readonly w: number[]; readonly gaps: number[] };
type FlowLayout = FlowOrder & ColumnSizes & { top: number[]; routes: FlowRoute[]; widths: number[]; x: number[] };

const _emptyLists = (count: number): number[][] => Array.from({ length: count }, (): number[] => []);
const _listAt = (lists: readonly number[][], index: number): number[] => lists[index] ?? [];
function _flowMarkBackEdges(count: number, edges: readonly FlowEdge[]): void {
  const out: FlowEdge[][] = Array.from({ length: count }, (): FlowEdge[] => []);
  for (const edge of edges) out[edge.from]?.push(edge);
  const state = new Array<number>(count).fill(0);
  const visit = (id: number): void => {
    state[id] = 1;
    for (const edge of out[id] ?? []) {
      edge.back = state[edge.to] === 1;
      if (!state[edge.to]) visit(edge.to);
    }
    state[id] = 2;
  };
  for (let id = 0; id < count; id++) if (!state[id]) visit(id);
}
function _linkNeighbours(count: number, links: readonly FlowLink[]): Neighbours {
  const preds = _emptyLists(count), succs = _emptyLists(count);
  for (const [source, target] of links) {
    preds[target]?.push(source);
    succs[source]?.push(target);
  }
  return { preds, succs };
}
function _raiseSources(layerOf: number[], { preds, succs }: Neighbours): void {
  for (let id = 0; id < layerOf.length; id++) {
    if (!_listAt(preds, id).length && _listAt(succs, id).length) layerOf[id] = Math.min(..._listAt(succs, id).map(next => _numberAt(layerOf, next))) - 1;
  }
}
function _flowLayers(count: number, links: readonly FlowLink[]): number[] {
  const neighbours = _linkNeighbours(count, links);
  const layerOf = new Array<number>(count).fill(-1);
  const depth = (id: number): number => {
    if (_numberAt(layerOf, id) < 0) layerOf[id] = Math.max(0, ..._listAt(neighbours.preds, id).map(pred => depth(pred) + 1));
    return _numberAt(layerOf, id);
  };
  for (let id = 0; id < count; id++) depth(id);
  _raiseSources(layerOf, neighbours);
  return layerOf;
}
function _flowChain(layerOf: number[], below: Set<number>, [source, target, back]: FlowLink): number[] {
  const chain = [source];
  for (let layer = _numberAt(layerOf, source) + 1; layer < _numberAt(layerOf, target); layer++) chain.push(layerOf.push(layer) - 1);
  if (back) chain.slice(1).forEach(id => below.add(id));
  chain.push(target);
  return chain;
}
function _flowSlotY(lay: FlowOrder, id: number): number {
  const column = _listAt(lay.order, _numberAt(lay.layerOf, id));
  return (lay.slots - column.length) * _FLOW_SLOT / 2 + column.indexOf(id) * _FLOW_SLOT;
}
function _flowBary(lay: FlowOrder, id: number, near: readonly number[]): number {
  if (lay.below.has(id)) return Number.MAX_SAFE_INTEGER;
  if (!near.length) return _flowSlotY(lay, id);
  return near.reduce((sum, neighbour) => sum + _flowSlotY(lay, neighbour), 0) / near.length;
}
function _flowSweep(lay: FlowOrder, layers: readonly number[], near: readonly number[][]): void {
  for (const layer of layers) {
    const barycentres = new Map(_listAt(lay.order, layer).map((id): [number, number] => [id, _flowBary(lay, id, _listAt(near, id))]));
    lay.order[layer] = [..._listAt(lay.order, layer)].sort((upper, lower) => (barycentres.get(upper) ?? 0) - (barycentres.get(lower) ?? 0));
  }
}
function _chainNeighbours(count: number, chains: readonly number[][]): Neighbours {
  const preds = _emptyLists(count), succs = _emptyLists(count);
  for (const chain of chains) {
    for (let i = 1; i < chain.length; i++) preds[_numberAt(chain, i)]?.push(_numberAt(chain, i - 1));
    for (let i = 1; i < chain.length; i++) succs[_numberAt(chain, i - 1)]?.push(_numberAt(chain, i));
  }
  return { preds, succs };
}
function _flowOrder(layerOf: number[], chains: readonly number[][], below: Set<number>): FlowOrder {
  const { preds, succs } = _chainNeighbours(layerOf.length, chains);
  const order = _emptyLists(Math.max(...layerOf) + 1);
  layerOf.forEach((layer, id) => order[layer]?.push(id));
  const lay: FlowOrder = { layerOf, order, below, slots: Math.max(...order.map(column => column.length)) };
  const layers = order.map((_, layer) => layer);
  for (let pass = 0; pass < 2; pass++) {
    _flowSweep(lay, layers.slice(1), preds);
    _flowSweep(lay, [...layers].reverse().slice(1), succs);
  }
  return lay;
}
function _flowRunOf(last: number, back: boolean): number {
  if (last <= 1) return 0;
  return back ? last - 1 : 1;
}
function _flowRoute(top: readonly number[], { edge, chain, off }: RouteLink): FlowRoute {
  const last = chain.length - 1, back = edge.back === true;
  const lineYs = chain.map((id, position) => _numberAt(top, id) + _FLOW_BOX_HEIGHT / 2 + (position === 0 || position === last ? off : 0));
  return { chain, lineYs, back, label: edge.label, run: _flowRunOf(last, back), labelAt: back ? last - 1 : 0 };
}
function _flowWiden(sizes: number[], gap: number, width: number): void {
  sizes[gap] = Math.max(sizes[gap] ?? NaN, width);
}
function _flowFit(lay: FlowOrder, sizes: ColumnSizes, { chain, lineYs, label, run, labelAt }: FlowRoute): void {
  for (let i = 1; i < chain.length; i++) _flowWiden(sizes.gaps, _numberAt(lay.layerOf, _numberAt(chain, i - 1)), lineYs[i] === lineYs[i - 1] ? 48 : 64);
  if (!label) return;
  const widened = run ? sizes.w : sizes.gaps;
  _flowWiden(widened, _numberAt(lay.layerOf, _numberAt(chain, run || labelAt)), _visW(label) * 7 + 26);
}
function _flowColumns(lay: FlowOrder, widths: readonly number[], routes: readonly FlowRoute[]): ColumnSizes & { x: number[] } {
  const sizes: ColumnSizes = { w: lay.order.map(column => Math.max(0, ...column.map(id => widths[id] || 0))), gaps: [] };
  sizes.gaps.push(...sizes.w.map(() => 48));
  for (const route of routes) _flowFit(lay, sizes, route);
  const lefts = [16];
  for (let layer = 1; layer < sizes.w.length; layer++) lefts.push(_numberAt(lefts, layer - 1) + _numberAt(sizes.w, layer - 1) + _numberAt(sizes.gaps, layer - 1));
  return { ...sizes, x: lefts };
}
function _flowOffset(edge: FlowEdge, pairs: ReadonlySet<string>): number {
  if (edge.back) return 12;
  return pairs.has(`${edge.to}>${edge.from}`) ? -12 : 0;
}
function _flowLinks(graph: FlowGraph): { edges: FlowEdge[]; links: FlowLink[] } {
  const edges = graph.edges.filter(edge => edge.from !== edge.to);
  _flowMarkBackEdges(graph.nodes.length, edges);
  return { edges, links: edges.map((edge): FlowLink => (edge.back ? [edge.to, edge.from, true] : [edge.from, edge.to, false])) };
}
function _flowLayout(graph: FlowGraph): FlowLayout {
  const { edges, links } = _flowLinks(graph);
  const layerOf = _flowLayers(graph.nodes.length, links), below = new Set<number>();
  const chains = links.map(link => _flowChain(layerOf, below, link));
  const lay = _flowOrder(layerOf, chains, below);
  const top = layerOf.map((_, id) => 16 + _flowSlotY(lay, id));
  const pairs = new Set(edges.map(edge => `${edge.from}>${edge.to}`));
  const routes = edges.map((edge, position) => _flowRoute(top, { edge, chain: chains[position] ?? [], off: _flowOffset(edge, pairs) }));
  const widths = graph.nodes.map(([text, sub]) => _flowBoxWidth(text, sub));
  return { ...lay, top, routes, widths, ..._flowColumns(lay, widths, routes) };
}

export { _flowLayout, type FlowLayout, type FlowRoute };
