import type { WorkspaceFile } from './schemas/workspace.ts';
import { appState } from './state.ts';
import { openByPath } from './workspace.ts';

function relativeMarkdownLinkPath(href: string): string | null {
  let relative = href.split(/[?#]/)[0] ?? '';
  try {
    relative = decodeURIComponent(relative);
  } catch {
    return null;
  }
  if (!relative || /^[a-z][a-z0-9+.-]*:/i.test(relative) || /^[\\/]/.test(relative) || !/\.(md|markdown)$/i.test(relative)) return null;
  return relative;
}

function pathSegmentsInsideWorkspace(parts: string[], relative: string): string[] | null {
  for (const segment of relative.split(/[\\/]/)) {
    if (segment === '' || segment === '.') continue;
    if (segment !== '..') {
      parts.push(segment);
      continue;
    }
    if (parts.length <= 1) return null;
    parts.pop();
  }
  return parts;
}

function workspaceFileAtSegments(from: string, parts: readonly string[]): WorkspaceFile | null {
  const isWindowsPath = from.includes('\\');
  const comparableWithoutCaseAndWithEitherSlash = (path: string): string => (isWindowsPath ? path.replace(/\\/g, '/').toLowerCase() : path);
  const want = comparableWithoutCaseAndWithEitherSlash(parts.join(isWindowsPath ? '\\' : '/'));
  return appState.workspaceFiles.find(file => comparableWithoutCaseAndWithEitherSlash(file.path) === want) || null;
}

function workspaceLinkTarget(href: string): WorkspaceFile | null {
  const from = appState.currentPath;
  if (!from || !appState.workspaceFiles.length) return null;
  const relative = relativeMarkdownLinkPath(href);
  if (relative === null) return null;
  const parts = pathSegmentsInsideWorkspace(from.split(/[\\/]/).slice(0, -1), relative);
  if (parts === null) return null;
  return workspaceFileAtSegments(from, parts);
}

async function openPreviewLink(href: string): Promise<boolean> {
  const target = workspaceLinkTarget(href);
  return target ? openByPath(target.path, target.name) : false;
}

export { openPreviewLink, pathSegmentsInsideWorkspace, relativeMarkdownLinkPath, workspaceFileAtSegments, workspaceLinkTarget };
