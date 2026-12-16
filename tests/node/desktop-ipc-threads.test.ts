import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { test } from 'vitest';
import { SRC_TAURI, STUDIO_JS, TAURI_SOURCES, countOf, escapeRegExp, joinedRustSources, readRepoText, repoPath, sorted } from './desktop-helpers.ts';
import { studioNativeBridge, tauriCommands } from './desktop-ipc-helpers.ts';
import { rustFunction, type RustFunction } from './rust-syntax.ts';
import { bodyOf, callsWithin, functionNamed, propertyNamed, readJs } from './js-ast.ts';
import { pngWidth, tauriBundleIcons } from './schemas/desktop.ts';

const COMMANDS_THAT_ONLY_STORE_A_BOOL = new Set(['set_dirty_state']);
const BLOCKING_CALLS = ['read_verified(', 'write_verified(', 'open_target(', 'list_markdown(', 'search_files(', 'build_folder_payload('];

function assertRunsInABlockingTask(cmdSrc: string, position: number, blockingCall: string): void {
  const lineEnd = cmdSrc.indexOf('\n', position);
  const line = cmdSrc.slice(cmdSrc.lastIndexOf('\n', position) + 1, lineEnd === -1 ? cmdSrc.length - 1 : lineEnd);
  const preceding = cmdSrc.slice(Math.max(0, position - 400), position);
  assert.ok(
    preceding.includes('blocking(') || preceding.includes('spawn_blocking') || line.trimStart().startsWith('pub fn open_request_target'),
    `${blockingCall} outside a blocking task in commands.rs: ${line.trim()}`,
  );
}

function assertFileWorkLeavesTheMainThread(cmdSrc: string): void {
  const commands = tauriCommands(cmdSrc);
  assert.ok(commands.length > 0);
  for (const command of commands.filter(({ name }) => !COMMANDS_THAT_ONLY_STORE_A_BOOL.has(name))) {
    assert.ok(command.isAsync, `${command.name} must be an async command (plain fn commands run on the main thread)`);
  }
  for (const blockingCall of BLOCKING_CALLS) {
    for (const found of cmdSrc.matchAll(new RegExp(escapeRegExp(blockingCall), 'g'))) assertRunsInABlockingTask(cmdSrc, found.index, blockingCall);
  }
}

function assertOsOpensRunOffTheEventLoop(libSrc: string, cmdSrc: string): void {
  assert.ok(
    rustFunction(libSrc, 'dispatch_request').body.trimStart().startsWith('tauri::async_runtime::spawn_blocking(move ||'),
    'OS opens (drop, Finder) are dispatched from a blocking task, not the event loop',
  );
  assert.ok(!libSrc.includes('build_folder_payload('));
  assert.ok(!libSrc.includes('read_verified('));
  assert.ok(libSrc.includes('window.__dkNative.notice('), 'a failed OS open reaches the user');
  assert.ok(cmdSrc.includes('format!("{}: {}", request.path.display(), e.message(lang))'), 'a drive root or / has no file name: name the whole path');
}

test('file work runs off the main thread and studio shows limits issue 98', () => {
  const libSrc = readRepoText(`${TAURI_SOURCES}/lib.rs`);
  const cmdSrc = readRepoText(`${TAURI_SOURCES}/commands.rs`);
  assertFileWorkLeavesTheMainThread(cmdSrc);
  assertOsOpensRunOffTheEventLoop(libSrc, cmdSrc);
  assertStudioShowsFailuresAndLimits(readRepoText(`${STUDIO_JS}/app.ts`), readRepoText(`${STUDIO_JS}/project-search.ts`), readRepoText(`${STUDIO_JS}/open-files.ts`));
});

function assertStudioShowsFailuresAndLimits(appTs: string, projectSearchTs: string, openFilesTs: string): void {
  const { module, bridge } = studioNativeBridge();
  const notice = propertyNamed(bridge, 'notice');
  assert.ok(notice?.type === 'FunctionExpression' && callsWithin(module, notice, 'showToast').length > 0, 'a notice from Rust shows a toast');
  assert.match(appTs, /catch \(error\) \{\s*showToast\(uiText\('toast\.openFailed', \{ error: errorText\(error\) \}\)\);\s*\}/, 'Studio\'s own failed calls show a toast');
  assert.ok(projectSearchTs.includes('const seq = ++projSeq;'));
  assert.ok(projectSearchTs.includes('if (seq !== projSeq'), 'an answer to an older project search never overwrites a newer one');
  assert.ok(openFilesTs.includes('folder.truncated'), 'a capped project search listing says so');
}

function searchInFolder(cmdSrc: string): RustFunction {
  const search = rustFunction(cmdSrc, 'search_in_folder');
  assert.ok(search.isAsync);
  assert.equal(search.returnType, 'Result<Vec<SearchHit>, String>');
  return search;
}

test('project search outside the grant is an error toast not an empty no matches result issue 87', () => {
  const cmdSrc = readRepoText(`${TAURI_SOURCES}/commands.rs`);
  const { body } = searchInFolder(cmdSrc);
  const grant = body.indexOf('.authorize_dir(&p)');
  const emptyQuery = body.indexOf('query.trim().is_empty()');
  assert.ok(grant !== -1 && emptyQuery !== -1);
  assert.ok(!body.slice(0, emptyQuery).includes('return Ok(Vec::new())'));
  assert.match(body.slice(grant), /^\.authorize_dir\(&p\)\)\s*\.ok_or_else\(\|\| ScopeError::AccessDenied\.message\(setting\.get\(\)\)\)\?;/);
  assert.match(readRepoText(`${STUDIO_JS}/project-search.ts`), /catch \(error\) \{\s*hits = \[\];\s*if \(seq === projSeq\) showToast\(/);
});

function assertOnlyOpenAfterConfirmDispatches(libSrc: string): void {
  const { body } = rustFunction(libSrc, 'open_after_confirm');
  assert.ok(body.includes('.is_dirty()'));
  assert.ok(body.includes('discard_prompt('));
  assert.ok(body.includes('dispatch_request('));
  assert.ok(body.indexOf('.is_dirty()') < body.indexOf('dispatch_request('));
  assert.equal(countOf(libSrc, 'dispatch_request('), 1 + countOf(body, 'dispatch_request('), 'only open_after_confirm dispatches');
  assert.ok(libSrc.includes('\\"skipConfirm\\":{}'), 'Studio does not ask a second time');
}

function assertRustAsksAndRefusesRoots(): void {
  const cmdSrc = readRepoText(`${TAURI_SOURCES}/commands.rs`);
  assert.ok(cmdSrc.includes('fn discard_prompt('));
  assert.ok(cmdSrc.includes('discard_prompt(language(&app), kind.as_deref())'));
  assert.ok(cmdSrc.includes('ScopeError::RefusedRoot'), 'a refused drive, volume or home folder is reported as such');
  assert.ok(cmdSrc.includes('is_refused_root('));
}

test('os opens ask about unsaved edits in rust once before replacing the workspace grant issue 96', () => {
  assertOnlyOpenAfterConfirmDispatches(readRepoText(`${TAURI_SOURCES}/lib.rs`));
  assertRustAsksAndRefusesRoots();
  const openFiles = readJs(repoPath(`${STUDIO_JS}/open-files.ts`));
  const applyOpened = functionNamed(openFiles, 'applyOpenedFolder');
  assert.ok(applyOpened.async, 'applyOpenedFolder is async');
  const folderBody = bodyOf(openFiles, applyOpened);
  assert.match(folderBody, /if \(pick && \(await openByPath\(/);
  assert.match(
    folderBody,
    /setDocument\(\{ name: 'untitled\.md', text: presetText\('blank'\) \}\)/,
    'a new folder that opens no document starts a blank one, not the replaced workspace\'s unsaveable path',
  );
});

test('desktop crate builds no mobile scaffolding no library and only the icons it uses issue 103', () => {
  assert.match(readRepoText(`${SRC_TAURI}/Cargo.toml`), /^crate-type\s*=\s*\["rlib"\]\s*$/m);
  const rustSrc = joinedRustSources(TAURI_SOURCES, '');
  for (const leftover of ['mobile_entry_point', 'target_os = "ios"', 'cfg(mobile)']) assert.ok(!rustSrc.includes(leftover), leftover);
  const listed = tauriBundleIcons(repoPath(`${SRC_TAURI}/tauri.conf.json`));
  const onDisk = sorted(readdirSync(repoPath(`${SRC_TAURI}/icons`)).map(name => `icons/${name}`));
  assert.deepEqual(sorted(listed), onDisk, 'an icon file nobody references, or a referenced one that is missing');
  const widths = listed.filter(icon => icon.endsWith('.png')).map(icon => pngWidth(repoPath(`${SRC_TAURI}/${icon}`)));
  assert.equal(widths[0], Math.max(...widths), 'Linux takes the window icon from the first PNG listed');
});
