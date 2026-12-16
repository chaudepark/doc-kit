type ShortcutKeys = { readonly modifiers: readonly string[]; readonly key: string };

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '');

function modifiersAndKeyOfShortcut(spec: string): ShortcutKeys {
  const modifiers = spec.split('+');
  let key = modifiers.pop() ?? '';
  if (key === '' && spec.endsWith('++')) {
    modifiers.pop();
    key = '+';
  }
  return { modifiers, key };
}

function macShortcutLabel(modifiers: readonly string[], label: string): string {
  const has = (modifier: string): boolean => modifiers.includes(modifier);
  return (has('alt') ? '⌥' : '') + (has('shift') ? '⇧' : '') + (has('mod') ? '⌘' : '') + label;
}

function ctrlShortcutLabel(modifiers: readonly string[], label: string): string {
  const has = (modifier: string): boolean => modifiers.includes(modifier);
  return [has('mod') && 'Ctrl', has('alt') && 'Alt', has('shift') && 'Shift', label].filter(Boolean).join('+');
}

function formatKeys(spec: string | undefined): string {
  if (!spec) return '';
  const { modifiers, key } = modifiersAndKeyOfShortcut(spec);
  const label = key.length === 1 ? key.toUpperCase() : key;
  if (IS_MAC) return macShortcutLabel(modifiers, label);
  return ctrlShortcutLabel(modifiers, label);
}

const physicalLetterKeyMatchesWhenOptionChangedTheTypedCharacter = (key: string, event: KeyboardEvent): boolean => event.code === 'Key' + key.toUpperCase();
const digitOrSymbolKeyMatchesTypedCharacterShiftIncluded = (key: string, event: KeyboardEvent): boolean => event.key === key;

function letterKeyMatches(key: string, modifiers: readonly string[], event: KeyboardEvent): boolean {
  if (Boolean(event.shiftKey) !== modifiers.includes('shift')) return false;
  const typedLetter = (event.key || '').toLowerCase();
  if (/^[a-z]$/.test(typedLetter)) return typedLetter === key;
  return physicalLetterKeyMatchesWhenOptionChangedTheTypedCharacter(key, event);
}

function keyMatches(spec: string, event: KeyboardEvent): boolean {
  const { modifiers, key } = modifiersAndKeyOfShortcut(spec);
  if (Boolean(event.metaKey || event.ctrlKey) !== modifiers.includes('mod')) return false;
  if (Boolean(event.altKey) !== modifiers.includes('alt')) return false;
  if (/^[a-z]$/.test(key)) return letterKeyMatches(key, modifiers, event);
  return digitOrSymbolKeyMatchesTypedCharacterShiftIncluded(key, event);
}

export { IS_MAC, formatKeys, keyMatches, modifiersAndKeyOfShortcut };
