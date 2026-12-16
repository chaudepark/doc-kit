function storedText(read: () => string | null): string | undefined {
  try {
    return read() ?? undefined;
  } catch {
    return undefined;
  }
}

function storeQuietly(write: () => void): void {
  try {
    write();
  } catch {}
}

function savedEditorFontSize(): number | undefined {
  const size = parseFloat(storedText(() => localStorage.getItem('dk-ed-size')) ?? '');
  return Number.isNaN(size) ? undefined : size;
}

function saveEditorFontSize(size: string): void {
  storeQuietly(() => localStorage.setItem('dk-ed-size', size));
}

function savedStudioLanguage(): string | undefined {
  return storedText(() => localStorage.getItem('dk-studio-lang'));
}

function saveStudioLanguage(choice: string): void {
  storeQuietly(() => localStorage.setItem('dk-studio-lang', choice));
}

function forgetStudioLanguage(): void {
  storeQuietly(() => localStorage.removeItem('dk-studio-lang'));
}

function savedSideWidth(): string | undefined {
  return storedText(() => localStorage.getItem('dk-side-w'));
}

function saveSideWidth(width: string): void {
  storeQuietly(() => localStorage.setItem('dk-side-w', width));
}

function forgetSideWidth(): void {
  storeQuietly(() => localStorage.removeItem('dk-side-w'));
}

function savedSplitRatio(): string | undefined {
  return storedText(() => localStorage.getItem('dk-split-ratio'));
}

function saveSplitRatio(ratio: string): void {
  storeQuietly(() => localStorage.setItem('dk-split-ratio', ratio));
}

function forgetSplitRatio(): void {
  storeQuietly(() => localStorage.removeItem('dk-split-ratio'));
}

function savedBrowserDraft(): string {
  return storedText(() => localStorage.getItem('dk-studio-draft')) || '';
}

function saveBrowserDraft(text: string): void {
  storeQuietly(() => localStorage.setItem('dk-studio-draft', text));
}

function forgetBrowserDraftAndLastFolder(): void {
  storeQuietly(() => {
    localStorage.removeItem('dk-studio-draft');
    localStorage.removeItem('dk-last-folder');
  });
}

export { forgetBrowserDraftAndLastFolder, forgetSideWidth, forgetSplitRatio, forgetStudioLanguage, saveBrowserDraft, saveEditorFontSize, saveSideWidth, saveSplitRatio, saveStudioLanguage, savedBrowserDraft, savedEditorFontSize, savedSideWidth, savedSplitRatio, savedStudioLanguage };
