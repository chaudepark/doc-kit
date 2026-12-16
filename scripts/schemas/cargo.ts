import { type JsonRecord, recordOrEmpty } from './json.ts';

export interface LockedPackage {
  readonly name: unknown;
  readonly version: unknown;
}

const workspacePackageOf = (manifest: unknown): JsonRecord => recordOrEmpty(recordOrEmpty(recordOrEmpty(manifest)['workspace'])['package']);

export function workspaceVersionOf(manifest: unknown): string | undefined {
  const version = workspacePackageOf(manifest)['version'];
  return typeof version === 'string' ? version : undefined;
}

export function lockedPackagesOf(lock: unknown): LockedPackage[] {
  const packages = recordOrEmpty(lock)['package'];
  if (!Array.isArray(packages)) throw new TypeError('Cargo.lock lists no [[package]]');
  return packages.map((entry: unknown) => {
    const record = recordOrEmpty(entry);
    return { name: record['name'], version: record['version'] };
  });
}

export function withWorkspaceVersionOf(document: unknown, version: string): JsonRecord {
  const manifest = recordOrEmpty(document);
  const workspace = recordOrEmpty(manifest['workspace']);
  const workspacePackage = { ...workspacePackageOf(document), version };
  return { ...manifest, workspace: { ...workspace, package: workspacePackage } };
}
