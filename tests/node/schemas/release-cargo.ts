import { parse as parseToml } from 'smol-toml';
import { readRepoText, recordAt, recordsAt, textAt } from './release-repo.ts';

export const cargoWorkspaceVersion = (): string => textAt(recordAt(recordAt(parseToml(readRepoText('Cargo.toml')), 'workspace'), 'package'), 'version');

export function cargoLockVersions(names: ReadonlySet<string>): Record<string, string> {
  const locked = recordsAt(parseToml(readRepoText('Cargo.lock')), 'package').filter(crate => names.has(textAt(crate, 'name')));
  return Object.fromEntries(locked.map(crate => [textAt(crate, 'name'), textAt(crate, 'version')]));
}
