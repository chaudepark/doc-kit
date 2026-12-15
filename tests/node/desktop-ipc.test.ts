import assert from 'node:assert/strict';
import { test } from 'node:test';
import { STUDIO_JS, TAURI_SOURCES, escapeRegExp, i18nCatalogs, indexOrFail, listRepoFiles, matchOrFail, readRepoText, sorted } from './desktop-helpers.ts';
import {
  acceleratorSpec,
  ipcArgumentKeys,
  namesAPath,
  nativeMenu,
  tauriCommands,
  tauriInvokeCallsWithALiteralCommandName,
  webviewParams,
  type RustCommand,
} from './desktop-ipc-helpers.ts';
import { RUST_QUOTES, extractBalanced, parseJsObjectTopLevelMembers } from './desktop-js-scan.ts';

const FILE_IO = /\b(?:read_verified|write_verified|write_explicit_atomic|list_markdown|search_files)\(/;
const DK_NATIVE = /window\.__dkNative\s*=\s*\{/;

interface CommandRow {
  readonly cid: string;
  readonly rest: string;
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
  for (const command of commands) assert.doesNotMatch(command.body, /\b(?:std::)?fs::/, `${command.name}: file I/O goes through dockit_core, not std::fs`);
  for (const command of withAPath) assertTheGrantComesFirst(command);
});

function registeredCommands(): Set<string> {
  const libSrc = readRepoText(`${TAURI_SOURCES}/lib.rs`);
  const handler = matchOrFail(libSrc, /tauri::generate_handler!\s*\[/, 'missing tauri::generate_handler![] in apps/desktop/src-tauri/src/lib.rs');
  const handlerBody = extractBalanced(libSrc, handler.index + handler[0].length - 1, RUST_QUOTES);
  return new Set([...handlerBody.matchAll(/commands::([a-z_][a-z0-9_]*)/g)].map(found => found[1] ?? ''));
}

function studioInvokeCalls(): Map<string, Array<readonly [string, ReadonlySet<string>]>> {
  const calls = new Map<string, Array<readonly [string, ReadonlySet<string>]>>();
  for (const rel of listRepoFiles(STUDIO_JS, /\.[jt]s$/)) {
    for (const call of tauriInvokeCallsWithALiteralCommandName(readRepoText(rel))) {
      calls.set(call.command, [...(calls.get(call.command) ?? []), [rel, call.argumentKeys] as const]);
    }
  }
  return calls;
}

test('tauri commands and camelcase arguments match studio js', () => {
  const registered = registeredCommands();
  assert.ok(registered.size > 0, 'expected at least one registered Tauri command');
  const commands = tauriCommands(readRepoText(`${TAURI_SOURCES}/commands.rs`));
  const rustParams = new Map(commands.map(command => [command.name, ipcArgumentKeys(command.name, command.paramText)] as const));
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
  assert.ok(readRepoText(`${STUDIO_JS}/commands.js`).includes('const commandLabel = c => uiText(`command.${c.id}`);'), 'Studio labels each command from the catalog');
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

function commandRows(): CommandRow[] {
  const commandsJs = readRepoText(`${STUDIO_JS}/commands.js`);
  const tableStart = indexOrFail(commandsJs, 'const COMMANDS = [');
  const table = commandsJs.slice(tableStart, indexOrFail(commandsJs, '\n];', tableStart));
  return [...table.matchAll(/^\s*\{\s*id:\s*'([^']+)'(.*)$/gm)].map(found => ({ cid: found[1] ?? '', rest: found[2] ?? '' }));
}

function assertMenuIdsMatchTheCommandsTable(menuIds: ReadonlySet<string>, rows: readonly CommandRow[]): Set<string> {
  const expectedJsMenuIds = sorted(menuIds).filter(id => id !== 'app-quit');
  assert.ok(expectedJsMenuIds.length > 0, 'expected at least one JS-handled menu ID');
  const allIds = rows.map(row => row.cid);
  assert.equal(allIds.length, new Set(allIds).size, `duplicate command ids: ${sorted(allIds)}`);
  const jsMenuIds = new Set(rows.filter(row => /\bmenu:\s*true\b/.test(row.rest)).map(row => row.cid));
  assert.deepEqual(sorted(jsMenuIds), expectedJsMenuIds, 'menu IDs but app-quit must be the COMMANDS marked menu: true');
  return jsMenuIds;
}

function assertFirstKeysMatchTheAccelerators(accelerators: ReadonlyMap<string, string>, rows: readonly CommandRow[], jsMenuIds: ReadonlySet<string>): void {
  for (const { cid, rest } of rows.filter(row => jsMenuIds.has(row.cid))) {
    const firstKey = /keys:\s*\[\s*'((?:[^'\\]|\\.)*)'/.exec(rest);
    const first = (firstKey?.[1] ?? '').replaceAll('\\\\', '\\');
    const accelerator = accelerators.get(cid) ?? '';
    assert.equal(first, acceleratorSpec(accelerator), `${cid}: first key ${first} != native accelerator ${accelerator} (the menu owns that key; JS runs any other listed key)`);
  }
}

function assertActionDispatchesThroughRunCommand(bridgeBody: string): void {
  const action = matchOrFail(bridgeBody, /\baction\s*\(([^)]*)\)\s*\{/, 'missing action(id) handler in window.__dkNative');
  const actionBody = extractBalanced(bridgeBody, action.index + action[0].length - 1);
  const param = escapeRegExp((action[1] ?? '').trim());
  assert.match(actionBody, new RegExp(`\\brunCommand\\(\\s*${param}\\s*\\)`), 'action(id) must dispatch through runCommand');
}

function nativeBridgeBody(): string {
  const appJs = readRepoText(`${STUDIO_JS}/app.js`);
  const bridge = matchOrFail(appJs, DK_NATIVE, 'missing window.__dkNative definition in packages/cli/studio/js/app.js');
  return extractBalanced(appJs, bridge.index + bridge[0].length - 1);
}

function assertTheBridgeMatchesRust(libSrc: string, bridgeBody: string): void {
  const rustBridgeCalls = new Set([...libSrc.matchAll(/window\.__dkNative\.([A-Za-z_$][\w$]*)\s*\(/g)].map(found => found[1] ?? ''));
  assert.ok(rustBridgeCalls.size > 0, 'expected at least one Rust->JS __dkNative call');
  assert.deepEqual(sorted(rustBridgeCalls), sorted(parseJsObjectTopLevelMembers(bridgeBody)), '__dkNative bridge mismatch: Rust calls and JS definitions differ');
}

test('native menu ids and dk native bridge match studio js', () => {
  const libSrc = readRepoText(`${TAURI_SOURCES}/lib.rs`);
  const accelerators = nativeMenu().items;
  assert.ok(accelerators.has('app-quit'));
  assert.match(libSrc, /id\s*==\s*"app-quit"/, 'lib.rs must handle app-quit natively');
  const rows = commandRows();
  const jsMenuIds = assertMenuIdsMatchTheCommandsTable(new Set(accelerators.keys()), rows);
  const bridgeBody = nativeBridgeBody();
  assertActionDispatchesThroughRunCommand(bridgeBody);
  assertFirstKeysMatchTheAccelerators(accelerators, rows, jsMenuIds);
  assertTheBridgeMatchesRust(libSrc, bridgeBody);
});

function assertRustQueuesEveryOpenRequest(): void {
  const libSrc = readRepoText(`${TAURI_SOURCES}/lib.rs`);
  const cmdSrc = readRepoText(`${TAURI_SOURCES}/commands.rs`);
  assert.doesNotMatch(libSrc + cmdSrc, /\benv::args\(\)/, 'std::env::args() panics on a non-UTF-8 argument; use args_os()');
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
  const appJs = readRepoText(`${STUDIO_JS}/app.js`);
  const bridgeBody = nativeBridgeBody();
  assert.match(bridgeBody, /openFolder\(payload, opts = \{\}\)/);
  assert.ok(bridgeBody.includes('noteIgnoredPaths(opts.ignored)'));
  assert.match(appJs, /function noteIgnoredPaths\(n\)\s*\{[^}]*showToast\(/);
  const boot = appJs.slice(indexOrFail(appJs, 'get_initial_target'));
  assert.ok(boot.slice(0, 600).includes('noteIgnoredPaths(init.ignored)'), 'an initial target\'s extra paths are reported too');
});
