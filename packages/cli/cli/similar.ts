type Match = readonly [start: number, otherStart: number, size: number];
type Span = readonly [start: number, end: number, otherStart: number, otherEnd: number];
type Scored = readonly [score: number, candidate: string];

interface Runs {
  readonly runs: ReadonlyMap<number, number>;
  readonly best: Match;
}

function positionsByCharacter(chars: readonly string[]): Map<string, number[]> {
  const positions = new Map<string, number[]>();
  chars.forEach((char, offset) => positions.set(char, [...(positions.get(char) ?? []), offset]));
  return positions;
}

function extendRuns({ runs, best }: Runs, ends: readonly number[], offset: number): Runs {
  const next = new Map<number, number>();
  let found = best;
  for (const end of ends) {
    const size = (runs.get(end - 1) ?? 0) + 1;
    next.set(end, size);
    if (size > found[2]) found = [offset - size + 1, end - size + 1, size];
  }
  return { runs: next, best: found };
}

function longestMatch(chars: readonly string[], positions: ReadonlyMap<string, readonly number[]>, [start, end, otherStart, otherEnd]: Span): Match {
  let state: Runs = { runs: new Map(), best: [start, otherStart, 0] };
  for (let i = start; i < end; i++) {
    const ends = (positions.get(chars[i] ?? '') ?? []).filter(other => other >= otherStart && other < otherEnd);
    state = extendRuns(state, ends, i);
  }
  return state.best;
}

function matchedCharacters(chars: readonly string[], otherChars: readonly string[]): number {
  const positions = positionsByCharacter(otherChars);
  const queue: Span[] = [[0, chars.length, 0, otherChars.length]];
  let matched = 0;
  for (let span = queue.pop(); span !== undefined; span = queue.pop()) {
    const [start, otherStart, size] = longestMatch(chars, positions, span);
    if (!size) continue;
    matched += size;
    queue.push([span[0], start, span[2], otherStart], [start + size, span[1], otherStart + size, span[3]]);
  }
  return matched;
}

function similarity(chars: readonly string[], otherChars: readonly string[]): number {
  const total = chars.length + otherChars.length;
  return total ? (2 * matchedCharacters(chars, otherChars)) / total : 1;
}

const byScoreThenName = (first: Scored, second: Scored): number => second[0] - first[0] || (second[1] > first[1] ? 1 : -1);

export function closeMatch(word: string, possibilities: readonly string[], cutoff = 0.6): string | null {
  const scored = possibilities
    .map((candidate): Scored => [similarity([...candidate], [...word]), candidate])
    .filter(([score]) => score >= cutoff)
    .sort(byScoreThenName);
  return scored[0]?.[1] ?? null;
}
