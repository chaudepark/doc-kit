import assert from 'node:assert/strict';
import { test } from 'vitest';
import { STUDIO_JS, TAURI_SOURCES, i18nCatalogs, listRepoFiles, readRepoText, repoPath, sorted } from './desktop-helpers.ts';
import {
  acceleratorSpec,
  ipcArgumentKeys,
  namesAPath,
  nativeMenu,
  studioNativeBridge,
  tauriCommands,
  tauriInvokeCalls,
  webviewParams,
  type NativeBridge,
  type RustCommand,
} from './desktop-ipc-helpers.ts';
import { macroArguments } from './rust-syntax.ts';
import {
  callsTo,
  callsWithin,
  declaredArray,
  enclosingFunctions,
  functionNamed,
  identifierName,
  isWithin,
  objectKeys,
  propertyNamed,
  readJs,
  stringValue,
  textOf,
  type ArrayElement,
  type FunctionNode,
  type JsModule,
} from './js-ast.ts';

const FILE_IO = /\b(?:read_verified|write_verified|write_explicit_atomic|list_markdown|search_files)\(/;

interface CommandRow {
  readonly cid: string;
  readonly menu: boolean;
  readonly firstKey: string | undefined;
}

function assertTheGrantComesFirst(command: RustCommand): void {
  const grant = /\.authorize_(?:read|write|dir)\(/.exec(command.body);
  assert.ok(grant, `${command.name} takes a path from the WebView: authorize it through AuthorizedScope`);
  const firstIo = FILE_IO.exec(command.body);
  assert.ok(firstIo === null || grant.index < firstIo.index, `${command.name}: authorize the path before any file I/O`);
  assert.ok(!command.body.includes('write_explicit_atomic('), `${command.name}: a WebView path is never written without a grant`);
}

const takesAPath = (command: RustCommand): boolean => webviewParams(command).some(param => namesAPath(param, command.body));

test('every desktop command that takes a webview path authorizes it through authorized scope', () => {
  const commands = tauriCommands(readRepoText(`${TAURI_SOURCES}/commands.rs`));
  assert.ok(commands.length > 5);
  const withAPath = commands.filter(takesAPath);
  assert.ok(withAPath.length >= 3, commands.map(command => command.name).join(', '));
  for (const command of withAPath) assertTheGrantComesFirst(command);
});

function registeredCommands(): Set<string> {
  const handlers = macroArguments(readRepoText(`${TAURI_SOURCES}/lib.rs`), 'tauri::generate_handler');
  assert.equal(handlers.length, 1, 'one tauri::generate_handler![] in apps/desktop/src-tauri/src/lib.rs');
  return new Set(handlers.flatMap(handler => [...handler.matchAll(/commands::([a-z_][a-z0-9_]*)/g)].map(found => found[1] ?? '')));
}

function studioInvokeCalls(): Map<string, Array<readonly [string, ReadonlySet<string>]>> {
  const calls = new Map<string, Array<readonly [string, ReadonlySet<string>]>>();
  for (const rel of listRepoFiles(STUDIO_JS, /\.[jt]s$/)) {
    for (const call of tauriInvokeCalls(readJs(repoPath(rel)))) {
      calls.set(call.command, [...(calls.get(call.command) ?? []), [rel, call.argumentKeys] as const]);
    }
  }
  return calls;
}

test('tauri commands and camelcase arguments match studio js', () => {
  const registered = registeredCommands();
  assert.ok(registered.size > 0, 'expected at least one registered Tauri command');
  const commands = tauriCommands(readRepoText(`${TAURI_SOURCES}/commands.rs`));
  const rustParams = new Map(commands.map(command => [command.name, ipcArgumentKeys(command)] as const));
  assert.deepEqual(sorted(rustParams.keys()), sorted(registered), '#[tauri::command] definitions in commands.rs must match generate_handler![] in lib.rs');
  const jsCalls = studioInvokeCalls();
  assert.deepEqual(sorted(jsCalls.keys()), sorted(registered), `Studio JS tauriInvoke commands ${sorted(jsCalls.keys())} != Rust handlers ${sorted(registered)}`);
  for (const [cmdName, calls] of jsCalls) {
    const expected = sorted(rustParams.get(cmdName) ?? []);
    for (const [rel, actual] of calls) assert.deepEqual(sorted(actual), expected, `IPC arg mismatch for ${cmdName} in ${rel}`);
  }
});

test('studio speaks one language in its page and native menus issue 90', () => {
  assert.match(readRepoText('packages/cli/studio/index.html'), /<html lang="en"/, 'the page starts in the base language; Studio sets <html lang> to the catalog it shows');
  assert.ok(readRepoText(`${STUDIO_JS}/commands.ts`).includes('const commandLabel = (command: StudioCommand): string => uiText(`command.${command.id}`);'), 'Studio labels each command from the catalog');
  const menu = nativeMenu();
  assert.ok(menu.items.has('app-quit'));
  for (const cid of sorted(menu.items.keys()).filter(id => id !== 'app-quit')) {
    for (const [lang, catalog] of i18nCatalogs()) {
      const desktopText = catalog[`desktop.menu.${cid}`];
      assert.notEqual(desktopText, undefined, `${lang}.json lacks desktop.menu.${cid}`);
      assert.equal(desktopText, catalog[`studio.command.${cid}`], `${lang}: native menu item ${cid} reads differently from Studio's own menu and palette`);
    }
  }
  assert.doesNotMatch(menu.flat, /PredefinedMenuItem::\w+\(app,None/, 'OS-provided items need catalog text');
});

function commandRow(row: ArrayElement): CommandRow {
  assert.ok(row?.type === 'ObjectExpression', 'each COMMANDS row is an object literal');
  const cid = stringValue(propertyNamed(row, 'id'));
  assert.ok(cid !== undefined, 'each COMMANDS row names its id as a string literal');
  const menu = propertyNamed(row, 'menu');
  const keys = propertyNamed(row, 'keys');
  return { cid, menu: menu?.type === 'Literal' && menu.value === true, firstKey: keys?.type === 'ArrayExpression' ? stringValue(keys.elements[0]) : undefined };
}

const commandRows = (): CommandRow[] => declaredArray(readJs(repoPath(`${STUDIO_JS}/commands.ts`)), 'COMMANDS').elements.map(commandRow);

function assertMenuIdsMatchTheCommandsTable(menuIds: ReadonlySet<string>, rows: readonly CommandRow[]): Set<string> {
  const expectedJsMenuIds = sorted(menuIds).filter(id => id !== 'app-quit');
  assert.ok(expectedJsMenuIds.length > 0, 'expected at least one JS-handled menu ID');
  const allIds = rows.map(row => row.cid);
  assert.equal(allIds.length, new Set(allIds).size, `duplicate command ids: ${sorted(allIds)}`);
  const jsMenuIds = new Set(rows.filter(row => row.menu).map(row => row.cid));
  assert.deepEqual(sorted(jsMenuIds), expectedJsMenuIds, 'menu IDs but app-quit must be the COMMANDS marked menu: true');
  return jsMenuIds;
}

function assertFirstKeysMatchTheAccelerators(accelerators: ReadonlyMap<string, string>, rows: readonly CommandRow[], jsMenuIds: ReadonlySet<string>): void {
  for (const { cid, firstKey } of rows.filter(row => jsMenuIds.has(row.cid))) {
    const first = firstKey ?? '';
    const accelerator = accelerators.get(cid) ?? '';
    assert.equal(first, acceleratorSpec(accelerator), `${cid}: first key ${first} != native accelerator ${accelerator} (the menu owns that key; JS runs any other listed key)`);
  }
}

function bridgeMethod({ module, bridge }: NativeBridge, name: string): FunctionNode {
  const method = propertyNamed(bridge, name);
  assert.ok(method?.type === 'FunctionExpression', `${module.file}: window.__dkNative has a method ${name}`);
  return method;
}

function assertActionDispatchesThroughRunCommand(native: NativeBridge): void {
  const action = bridgeMethod(native, 'action');
  const param = identifierName(action.params[0]);
  assert.ok(param !== undefined && action.params.length === 1, 'window.__dkNative.action takes one id');
  const dispatches = callsWithin(native.module, action, 'runCommand').some(call => call.arguments.length === 1 && identifierName(call.arguments[0]) === param);
  assert.ok(dispatches, 'action(id) must dispatch through runCommand');
}

function assertTheBridgeMatchesRust(libSrc: string, native: NativeBridge): void {
  const rustBridgeCalls = new Set([...libSrc.matchAll(/window\.__dkNative\.([A-Za-z_$][\w$]*)\s*\(/g)].map(found => found[1] ?? ''));
  assert.ok(rustBridgeCalls.size > 0, 'expected at least one Rust->JS __dkNative call');
  assert.deepEqual(sorted(rustBridgeCalls), sorted(objectKeys(native.exposed)), '__dkNative bridge mismatch: Rust calls and JS definitions differ');
  assert.deepEqual(sorted(objectKeys(native.bridge)), sorted(objectKeys(native.exposed)), 'Studio handles every __dkNative call the desktop schema checks');
}

test('native menu ids and dk native bridge match studio js', () => {
  const libSrc = readRepoText(`${TAURI_SOURCES}/lib.rs`);
  const accelerators = nativeMenu().items;
  assert.ok(accelerators.has('app-quit'));
  assert.match(libSrc, /id\s*==\s*"app-quit"/, 'lib.rs must handle app-quit natively');
  const rows = commandRows();
  const jsMenuIds = assertMenuIdsMatchTheCommandsTable(new Set(accelerators.keys()), rows);
  const native = studioNativeBridge();
  assertActionDispatchesThroughRunCommand(native);
  assertFirstKeysMatchTheAccelerators(accelerators, rows, jsMenuIds);
  assertTheBridgeMatchesRust(libSrc, native);
});

const ignoredPathsReportedIn = (module: JsModule, functions: ReadonlyArray<FunctionNode>): string[] =>
  functions.flatMap(found => callsWithin(module, found, 'noteIgnoredPaths')).map(call => textOf(module, call.arguments[0] ?? call));

function initialTargetHandlers(module: JsModule): Array<FunctionNode> {
  const asks = callsTo(module, 'tauriInvoke').filter(call => stringValue(call.arguments[0]) === 'get_initial_target');
  assert.equal(asks.length, 1, 'Studio asks for the initial target once');
  const [ask] = asks;
  assert.ok(ask);
  const asker = enclosingFunctions(module, ask).at(-1);
  assert.ok(asker, 'a function asks for the initial target');
  const called = new Set(module.nodes.calls.filter(call => isWithin(asker, call)).map(call => identifierName(call.callee)));
  return [asker, ...module.nodes.functions.filter(found => found.type === 'FunctionDeclaration' && called.has(found.id?.name))];
}

function assertRustQueuesEveryOpenRequest(): void {
  const libSrc = readRepoText(`${TAURI_SOURCES}/lib.rs`);
  const cmdSrc = readRepoText(`${TAURI_SOURCES}/commands.rs`);
  assert.ok(cmdSrc.includes('launch_request_from_args(std::env::args_os())'));
  assert.ok(cmdSrc.includes('.take_on_ready()'), 'an open request is held until the frontend asks');
  assert.ok(!(libSrc + cmdSrc).includes('PendingOpen'), 'the pending slot is replaced by dockit_core::OpenQueue');
  assert.ok(libSrc.includes('.offer('));
  assert.doesNotMatch(libSrc, /paths\.first\(\)|\bbreak;/, 'extra dropped/opened paths must be counted, not skipped');
  assert.ok(libSrc.includes('OpenRequest::from_paths('));
  assert.match(libSrc, /__dkNative\.open(?:Folder|File)\(\{json\}, \{opts\}\)/, 'Rust passes the count of unopened paths along');
}

test('non unicode launch arguments and os open requests reach studio once and report extra paths issue 104', () => {
  assertRustQueuesEveryOpenRequest();
  const native = studioNativeBridge();
  const openFolder = bridgeMethod(native, 'openFolder');
  assert.deepEqual(openFolder.params.map(param => textOf(native.module, param)), ['payload', 'opts']);
  assert.ok(ignoredPathsReportedIn(native.module, [openFolder]).includes('opts.ignored'));
  const noteIgnoredPaths = functionNamed(native.openFiles, 'noteIgnoredPaths');
  assert.equal(noteIgnoredPaths.params.length, 1);
  assert.ok(callsWithin(native.openFiles, noteIgnoredPaths, 'showToast').length > 0, 'noteIgnoredPaths shows a toast');
  assert.ok(ignoredPathsReportedIn(native.module, initialTargetHandlers(native.module)).includes('init.ignored'), 'an initial target\'s extra paths are reported too');
});
