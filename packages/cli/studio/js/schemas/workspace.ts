type WorkspaceFile = { readonly name: string; readonly path: string };
type OpenedFile = WorkspaceFile & { readonly content: string };
type OpenedFolder = { readonly name: string; readonly files: readonly WorkspaceFile[]; readonly root?: string; readonly truncated?: boolean };
type OpenOptions = { readonly skipConfirm?: boolean; readonly ignored?: number | undefined };
type InitialTarget = ((OpenedFile & { readonly kind: 'file' }) | (OpenedFolder & { readonly kind: 'folder' })) & { readonly ignored?: number };
type SearchHit = WorkspaceFile & { readonly line: number; readonly preview: string };
type ServerListing = { readonly root: string; readonly files: readonly WorkspaceFile[]; readonly active?: WorkspaceFile | null };

function isWorkspaceRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null;
}

function hasFieldsOfTypes(value: unknown, fieldTypes: Readonly<Record<string, string>>): boolean {
  return isWorkspaceRecord(value) && Object.entries(fieldTypes).every(([field, type]) => typeof value[field] === type);
}

function isWorkspaceFile(value: unknown): value is WorkspaceFile {
  return hasFieldsOfTypes(value, { name: 'string', path: 'string' });
}

function isWorkspaceFileList(value: unknown): value is readonly WorkspaceFile[] {
  return Array.isArray(value) && value.every(isWorkspaceFile);
}

function isOpenedFile(value: unknown): value is OpenedFile {
  return hasFieldsOfTypes(value, { name: 'string', path: 'string', content: 'string' });
}

function isOptionalOf(value: unknown, type: 'string' | 'boolean' | 'number'): boolean {
  return value === undefined || typeof value === type;
}

function isOpenedFolder(value: unknown): value is OpenedFolder {
  if (!isWorkspaceRecord(value) || typeof value['name'] !== 'string' || !isWorkspaceFileList(value['files'])) return false;
  return isOptionalOf(value['root'], 'string') && isOptionalOf(value['truncated'], 'boolean');
}

function isInitialTarget(value: unknown): value is InitialTarget {
  if (!isWorkspaceRecord(value) || !isOptionalOf(value['ignored'], 'number')) return false;
  if (value['kind'] === 'file') return isOpenedFile(value);
  return value['kind'] === 'folder' && isOpenedFolder(value);
}

function isSearchHit(value: unknown): value is SearchHit {
  return hasFieldsOfTypes(value, { name: 'string', path: 'string', line: 'number', preview: 'string' });
}

function isServerListing(value: unknown): value is ServerListing {
  if (!isWorkspaceRecord(value) || typeof value['root'] !== 'string' || !isWorkspaceFileList(value['files'])) return false;
  return value['active'] === null || value['active'] === undefined || isWorkspaceFile(value['active']);
}

function openedFileFrom(value: unknown): OpenedFile | undefined {
  return isOpenedFile(value) ? value : undefined;
}

function openedFolderFrom(value: unknown): OpenedFolder | undefined {
  return isOpenedFolder(value) ? value : undefined;
}

function initialTargetFrom(value: unknown): InitialTarget | undefined {
  return isInitialTarget(value) ? value : undefined;
}

function savedFileFrom(value: unknown): WorkspaceFile | undefined {
  return isWorkspaceFile(value) ? value : undefined;
}

function searchHitsFrom(value: unknown): readonly SearchHit[] {
  return Array.isArray(value) ? value.filter(isSearchHit) : [];
}

function serverListingFrom(value: unknown): ServerListing | undefined {
  return isServerListing(value) ? value : undefined;
}

function workspaceTextFrom(value: unknown): string {
  if (typeof value !== 'string') throw new TypeError('read_text_file');
  return value;
}

function openOptionsFrom(value: unknown): OpenOptions {
  if (!isWorkspaceRecord(value)) return {};
  const ignored = value['ignored'];
  return { skipConfirm: Boolean(value['skipConfirm']), ignored: typeof ignored === 'number' ? ignored : 0 };
}

export { type InitialTarget, type OpenOptions, type OpenedFile, type OpenedFolder, type SearchHit, type ServerListing, type WorkspaceFile, initialTargetFrom, openOptionsFrom, openedFileFrom, openedFolderFrom, savedFileFrom, searchHitsFrom, serverListingFrom, workspaceTextFrom };
