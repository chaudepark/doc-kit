const PV_STORE_KEY = /^dk-(?:theme|scale|depth|chk:[^\n]{0,400})$/;
const previewSettingsAndChecklistTicksForThisSession = new Map<string, string>();
const PREVIEW_STORED_VALUE_MAX_LENGTH = 65536;
const PREVIEW_STORED_KEYS_MAX = 200;

function previewValueFitsSessionMemory(key: string, value: string): boolean {
  const memory = previewSettingsAndChecklistTicksForThisSession;
  return value.length <= PREVIEW_STORED_VALUE_MAX_LENGTH && (memory.has(key) || memory.size < PREVIEW_STORED_KEYS_MAX);
}

function keepPreviewSettingForThisSession(key: unknown, value: unknown): void {
  if (typeof key !== 'string' || !PV_STORE_KEY.test(key)) return;
  if (value === null) {
    previewSettingsAndChecklistTicksForThisSession.delete(key);
    return;
  }
  if (typeof value === 'string' && previewValueFitsSessionMemory(key, value)) previewSettingsAndChecklistTicksForThisSession.set(key, value);
}

const previewSessionStore = (): Record<string, string> => Object.fromEntries(previewSettingsAndChecklistTicksForThisSession);
const previewDepth = (): string | undefined => previewSettingsAndChecklistTicksForThisSession.get('dk-depth');

export { PV_STORE_KEY, keepPreviewSettingForThisSession, previewDepth, previewSessionStore, previewSettingsAndChecklistTicksForThisSession, previewValueFitsSessionMemory };
