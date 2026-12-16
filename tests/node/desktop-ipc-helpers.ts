import assert from 'node:assert/strict';
import { STUDIO_JS, TAURI_SOURCES, escapeRegExp, readRepoText, repoPath, withoutWhitespace } from './desktop-helpers.ts';
import { callsTo, identifierName, objectPassedTo, objectKeys, readJs, stringValue, textOf, type CallNode, type JsModule, type ObjectNode } from './js-ast.ts';
import { rustFunctions, type RustFunction, type RustParam } from './rust-syntax.ts';

export type RustCommand = RustFunction;

export interface InvokeCall {
  readonly command: string;
  readonly argumentKeys: ReadonlySet<string>;
}

export interface NativeBridge {
  readonly module: JsModule;
  readonly bridge: ObjectNode;
  readonly exposed: ObjectNode;
  readonly openFiles: JsModule;
}

export interface NativeMenu {
  readonly flat: string;
  readonly items: ReadonlyMap<string, string>;
  readonly predefined: ReadonlyArray<readonly [string, string]>;
  readonly titles: readonly string[];
  readonly keys: readonly string[];
}

const TAURI_COMMAND = '#[tauri::command]';
const HOST_TYPES = ['tauri::State', 'tauri::AppHandle', 'tauri::Window', 'tauri::WebviewWindow'];
const PATH_PARAM = /^(?:path|root|dir|folder|file|\w+[_](?:path|root|dir|folder|file))$/;
const MENU_ITEM = /\bitem\(app,lang,"([^"]+)",(None|Some\("[^"]*"\)),?\)/g;
const PREDEFINED_ITEM = /PredefinedMenuItem::(\w+)\(app,Some\(&predefined\(app,lang,"([\w-]+)"\)\)/g;
const SUBMENU_TITLE = /SubmenuBuilder::new\(app,title\(lang,"([\w-]+)"\)\)/g;
const ACCELERATOR_NAMES: Readonly<Record<string, string>> = { CmdOrCtrl: 'mod', Shift: 'shift', Alt: 'alt' };

const capitalize = (part: string): string => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();

export function snakeToCamel(name: string): string {
  const [first = '', ...rest] = name.split(/[_]/);
  return first + rest.map(capitalize).join('');
}

const isWebviewParam = (param: RustParam): boolean => !HOST_TYPES.some(host => param.type.includes(host));

export const webviewParams = (command: RustFunction): string[] => command.params.filter(isWebviewParam).map(param => param.name);

export const ipcArgumentKeys = (command: RustFunction): Set<string> => new Set(webviewParams(command).map(snakeToCamel));

export const tauriCommands = (cmdSrc: string): RustCommand[] => rustFunctions(cmdSrc).filter(item => item.attributes.includes(TAURI_COMMAND));

export function namesAPath(param: string, body: string): boolean {
  if (PATH_PARAM.test(param)) return true;
  return new RegExp(`\\b(?:PathBuf::from|Path::new)\\(&?${escapeRegExp(param)}\\b`).test(body);
}

function invokeCall(module: JsModule, call: CallNode): InvokeCall {
  const [name, args, ...rest] = call.arguments;
  const command = stringValue(name);
  assert.ok(command !== undefined, `${module.file}: ${textOf(module, call)} names its command as a string literal`);
  assert.equal(rest.length, 0, `${module.file}: tauriInvoke('${command}') takes a command and one arguments object`);
  if (args === undefined) return { command, argumentKeys: new Set() };
  assert.ok(args.type === 'ObjectExpression', `${module.file}: tauriInvoke('${command}') passes its arguments as an object literal`);
  return { command, argumentKeys: new Set(objectKeys(args)) };
}

export const tauriInvokeCalls = (module: JsModule): InvokeCall[] => callsTo(module, 'tauriInvoke').map(call => invokeCall(module, call));

function objectSetOnWindowAs(module: JsModule, name: string): ObjectNode {
  const found = module.nodes.calls.filter(call => textOf(module, call.callee) === 'Reflect.set' && identifierName(call.arguments[0]) === 'window' && stringValue(call.arguments[1]) === name);
  assert.equal(found.length, 1, `${module.file} sets window.${name} once`);
  const value = found[0]?.arguments[2];
  assert.ok(value?.type === 'ObjectExpression', `${module.file} sets window.${name} to an object literal`);
  return value;
}

export function studioNativeBridge(): NativeBridge {
  const module = readJs(repoPath(`${STUDIO_JS}/app.ts`));
  const exposed = objectSetOnWindowAs(readJs(repoPath(`${STUDIO_JS}/schemas/desktop.ts`)), '__dkNative');
  return { module, bridge: objectPassedTo(module, 'exposeNativeBridge'), exposed, openFiles: readJs(repoPath(`${STUDIO_JS}/open-files.ts`)) };
}

export function nativeMenu(): NativeMenu {
  const flat = withoutWhitespace(readRepoText(`${TAURI_SOURCES}/menu.rs`));
  const items = new Map([...flat.matchAll(MENU_ITEM)].map(found => [found[1] ?? '', found[2] ?? ''] as const));
  const predefined = [...flat.matchAll(PREDEFINED_ITEM)].map(found => [found[1] ?? '', found[2] ?? ''] as const);
  const titles = [...flat.matchAll(SUBMENU_TITLE)].map(found => found[1] ?? '');
  const keys = [
    ...[...items.keys()].map(cid => `desktop.menu.${cid}`),
    ...predefined.map(([, key]) => `desktop.menu.predefined.${key}`),
    ...titles.map(key => `desktop.menu.title.${key}`),
  ];
  return { flat, items, predefined, titles, keys };
}

function acceleratorName(modifier: string): string {
  const name = ACCELERATOR_NAMES[modifier];
  assert.ok(name, `unknown accelerator modifier ${modifier}`);
  return name;
}

export function acceleratorSpec(accelerator: string): string {
  if (accelerator === 'None') return '';
  const inner = /^Some\("(.*)"\)$/s.exec(accelerator);
  assert.ok(inner, `unexpected accelerator ${accelerator}`);
  const parts = (inner[1] ?? '').replaceAll('\\\\', '\\').split('+');
  return [...parts.slice(0, -1).map(acceleratorName), (parts.at(-1) ?? '').toLowerCase()].join('+');
}
