function positionsByCharacter(chars) {
  const positions = new Map();
  chars.forEach((c, j) => positions.set(c, [...(positions.get(c) || []), j]));
  return positions;
}

function extendRuns(runs, js, i, best) {
  const next = new Map();
  let found = best;
  for (const j of js) {
    const k = (runs.get(j - 1) || 0) + 1;
    next.set(j, k);
    if (k > found[2]) found = [i - k + 1, j - k + 1, k];
  }
  return { next, found };
}

function longestMatch(a, positions, [alo, ahi, blo, bhi]) {
  let best = [alo, blo, 0], runs = new Map();
  for (let i = alo; i < ahi; i++) {
    const js = (positions.get(a[i]) || []).filter(j => j >= blo && j < bhi);
    ({ next: runs, found: best } = extendRuns(runs, js, i, best));
  }
  return best;
}

function matchedCharacters(a, b) {
  const positions = positionsByCharacter(b);
  const queue = [[0, a.length, 0, b.length]];
  let matched = 0;
  while (queue.length) {
    const range = queue.pop();
    const [i, j, k] = longestMatch(a, positions, range);
    if (!k) continue;
    matched += k;
    queue.push([range[0], i, range[2], j], [i + k, range[1], j + k, range[3]]);
  }
  return matched;
}

function similarity(a, b) {
  const total = a.length + b.length;
  return total ? (2 * matchedCharacters(a, b)) / total : 1;
}

export function closeMatch(word, possibilities, cutoff = 0.6) {
  const scored = possibilities
    .map(candidate => [similarity([...candidate], [...word]), candidate])
    .filter(([score]) => score >= cutoff)
    .sort((x, y) => y[0] - x[0] || (y[1] > x[1] ? 1 : -1));
  return scored.length ? scored[0][1] : null;
}
