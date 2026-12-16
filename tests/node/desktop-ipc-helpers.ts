import assert from 'node:assert/strict';
import { TAURI_SOURCES, escapeRegExp, readRepoText, withoutWhitespace } from './desktop-helpers.ts';
import { extractBalanced, parseJsObjectKeys, splitTopLevel } from './desktop-js-scan.ts';
import { rustFunctions, type RustFunction, type RustParam } from './rust-syntax.ts';

export type RustCommand = RustFunction;

export interface InvokeCall {
  readonly command: string;
  readonly argumentKeys: ReadonlySet<string>;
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
const TAURI_INVOKE = /\btauriInvoke\s*\(/g;
const LITERAL_COMMAND_NAME = /^['"]([a-z_][a-z0-9_]*)['"]$/;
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

function invokeCall(src: string, found: RegExpExecArray): InvokeCall[] {
  const args = splitTopLevel(extractBalanced(src, found.index + found[0].length - 1));
  const literalCommandName = LITERAL_COMMAND_NAME.exec(args[0] ?? '');
  if (literalCommandName === null) return [];
  const argumentKeys = args[1] === undefined ? new Set<string>() : parseJsObjectKeys(args[1]);
  return [{ command: literalCommandName[1] ?? '', argumentKeys }];
}

export const tauriInvokeCallsWithALiteralCommandName = (src: string): InvokeCall[] =>
  [...src.matchAll(TAURI_INVOKE)].flatMap(found => invokeCall(src, found));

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
