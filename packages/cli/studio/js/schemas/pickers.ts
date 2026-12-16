import { isPageRecord } from './page.ts';

type PickedText = { readonly name: string; readonly text: string; readonly handle: unknown };
type FilePickerName = 'showOpenFilePicker' | 'showSaveFilePicker';

function hasFilePicker(picker: FilePickerName): boolean {
  return Boolean(Reflect.get(window, picker));
}

function methodResult(target: unknown, name: string, args: readonly unknown[]): Promise<unknown> {
  const method: unknown = isPageRecord(target) ? target[name] : undefined;
  if (typeof method !== 'function') throw new TypeError(`${name} is not a function`);
  const result: unknown = Reflect.apply(method, target, args);
  return Promise.resolve(result);
}

function showFilePicker(picker: FilePickerName, options: object): Promise<unknown> {
  return methodResult(window, picker, [options]);
}

function pickedFileName(file: unknown): string {
  const name = isPageRecord(file) ? file['name'] : undefined;
  return typeof name === 'string' ? name : '';
}

async function pickFileToOpen(options: object): Promise<PickedText> {
  const picked = await showFilePicker('showOpenFilePicker', options);
  const handle: unknown = Array.isArray(picked) ? picked[0] : undefined;
  const file = await methodResult(handle, 'getFile', []);
  const name = pickedFileName(file);
  const text = await methodResult(file, 'text', []);
  return { name, text: String(text), handle };
}

function pickFileToSave(options: object): Promise<unknown> {
  return showFilePicker('showSaveFilePicker', options);
}

function canWriteInPlace(handle: unknown): boolean {
  return isPageRecord(handle) && Boolean(handle['createWritable']);
}

async function writeToFileHandle(handle: unknown, content: string): Promise<void> {
  const writable = await methodResult(handle, 'createWritable', []);
  await methodResult(writable, 'write', [content]);
  await methodResult(writable, 'close', []);
}

export { canWriteInPlace, hasFilePicker, pickFileToOpen, pickFileToSave, pickedFileName, writeToFileHandle };
