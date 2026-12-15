import { readRepoText } from './release-repo.ts';

const VERSION = /^version\s*=\s*"([^"]+)"/;
const NAME = /^name\s*=\s*"([^"]+)"/;

const trimmedLines = (rel: string): string[] => readRepoText(rel).split('\n').map(line => line.trim());

export function cargoWorkspaceVersion(): string {
  let inWorkspacePackage = false;
  for (const line of trimmedLines('Cargo.toml')) {
    if (line.startsWith('[')) inWorkspacePackage = line === '[workspace.package]';
    const version = inWorkspacePackage ? VERSION.exec(line)?.[1] : undefined;
    if (version !== undefined) return version;
  }
  throw new Error('missing [workspace.package].version in Cargo.toml');
}

interface LockScan {
  readonly found: Record<string, string>;
  name: string | undefined;
}

function lockedVersion(scan: LockScan, line: string, names: ReadonlySet<string>): string | undefined {
  if (scan.name === undefined || !names.has(scan.name) || !line.startsWith('version = ')) return undefined;
  return VERSION.exec(line)?.[1];
}

function scanLockLine(scan: LockScan, line: string, names: ReadonlySet<string>): void {
  if (line === '[[package]]') {
    scan.name = undefined;
    return;
  }
  if (line.startsWith('name = ')) {
    scan.name = NAME.exec(line)?.[1];
    return;
  }
  const version = lockedVersion(scan, line, names);
  if (scan.name !== undefined && version !== undefined) scan.found[scan.name] = version;
}

export function cargoLockVersions(names: ReadonlySet<string>): Record<string, string> {
  const scan: LockScan = { found: {}, name: undefined };
  for (const line of trimmedLines('Cargo.lock')) scanLockLine(scan, line, names);
  return scan.found;
}
