# Changelog

All notable changes to **doc-kit** are documented in this file.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/).

## [0.14.2] - 2026-12-18

doc-kit 0.14.2 names the Node.js releases `dockit` should run on. If you run it on Node.js 26, update Node.js to 26.15.1 or later.

```sh
npm install -g doc-kit-studio
```

What's changed:

- **Node.js 22.24.0, 24.24.0, 26.15.1 or later on each LTS line.** Node.js 26 before 26.15.1 can corrupt memory when `JSON.parse` fails on deeply nested input: the input string reads back wrong, and the process may abort ([nodejs/node#67287](https://github.com/nodejs/node/issues/67287)). The package's `engines` field now asks for `^22.24.0 || ^24.24.0 || >=26.15.1`, so npm warns on an older release of any line; before, it let any 24.x and 26.x through. npm only warns: nothing that installs today stops installing.
  - `dockit` parses JSON from the files it ships and from Studio's save requests, which only Studio's own page can send (loopback, its origin and its per-run token). We know of no way to reach the bug from a document.
- **The releases are built and tested on Node.js 26.15.1.**

`dockit` itself is the same as in 0.14.1.

### Fixes
- **npm**: ask for Node 22.24.0, 24.24.0 or 26.15.1 on each LTS line (`acd5d16`)

### Documentation
- **release**: write the 0.14.2 notes (`32b8fa1`)
- **contributing**: deprecate npm's 0.0.0-stage placeholder too (`0c31529`)

### CI & Build
- **deps**: pin upload-pages-artifact to v5.0.1 (`c4e11a0`)
- **deps**: move Node to 26.15.1 (`47b7907`)

## [0.14.1] - 2026-12-16

doc-kit 0.14.1 gives the npm package a page: npmjs.com showed nothing for `doc-kit-studio`.

```sh
npm install -g doc-kit-studio
```

What's fixed:

- **A page on npmjs.com.** The package now ships a README: what `dockit` does, how to install it, the four steps, the commands, a prompt for AI agents, and the desktop app.
- **The licence ships with the package.** doc-kit's MIT `LICENSE` is now in the package, next to the licences of the libraries bundled into it.

`dockit` itself is the same as in 0.14.0.

### Features
- **npm**: give the package a page on npmjs.com, and ship its licence (`c2a9d19`)

### Documentation
- **release**: write the 0.14.1 notes (`50af440`)

## [0.14.0] - 2026-12-16

doc-kit 0.14.0 gives Studio's editor Markdown colouring, keeps Japanese input from setting off commands, and tightens the checks on links and files.

```sh
npm install -g doc-kit-studio
```

What's new:

- **A colouring editor.** Studio and the desktop app colour headings, lists, links and code as you type. Undo, search and highlights work as before.
- **Japanese input stays text.** The Enter that commits a word typed through an input method no longer continues a list, runs a search or fires a shortcut.
- **Smaller pages.** The script each page carries is 14 KB, down from 25 KB in 0.13.2, so a short page is 58 KB, down from 69 KB.
- **Linked cards stay whole.** A `### [Title](url)` card whose text has a link of its own is now a card with a linked title, not a card broken in two below the grid, and `dockit check` reports any link inside a link with its line.
- **Plainer command line.** Errors read plainly (`option -o/--out: needs a value`, `unknown command: "htm", maybe you meant "html"?`) and keep their exit code 2. Options must be spelt out in full (`--ou` no longer means `--out`), and files may follow `-o` (`dockit html a.md -o out b.md` builds both).

What's fixed:

- **Invisible characters in links.** The external-link check refuses every invisible formatting character in a link, by Unicode's own list. Twelve it missed before let `https://exa`+U+1D173+`mple.com/` pass as `https://example.com/`.
- **Search in the desktop app** reads only files inside the open folder, even when a folder inside it is swapped for a link to somewhere else while the search runs.
- **Windows:** the desktop app follows the system language, shows plain `C:\` paths, and checks that the file it reads or saves is still the one it checked, as it does on macOS and Linux.

Also:

- **Publishing to npm takes the maintainer's 2FA.** The release workflow only stages a version on npm; it goes live when the maintainer approves it with two-factor authentication, so a compromised GitHub account or workflow cannot publish on its own.

### Features
- **studio**: run the editor on prism-code-editor, and keep IME commit keys from commands (`8cdd6d7`)
- **cli**: read pages, CSS and colours with libraries, no more Python imitation (`288ea7b`)
- **cli**: standard option parsing and plain messages, no more Python imitation (`32d30ee`)
- **release**: stage the npm package; the maintainer approves it with 2FA (#162) (`a91a571`)

### Fixes
- **release**: install the packages a release job's scripts import before running them (`27dc403`)
- **studio**: keep NUL placeholders escaped in the minified scripts (`13a2577`)
- **desktop**: read the OS language on Windows too, through sys-locale (`e18bd7e`)
- **core**: check file identity on Windows too, and canonicalize with dunce (`1f78e79`)
- **core**: read search previews only through the verified reader (`891e3cd`)
- **core**: refuse every default-ignorable and format code point in a link (`185b313`)
- **cards**: keep a linked card whole when its text has a link of its own (#160) (`468fffc`)

### Performance
- **page**: trim the page script from 15,296 to 13,255 bytes, and hold it to a byte budget (`2ce8edb`)

### Refactoring
- **tests**: port the shared test helpers to TypeScript (`48d433e`)
- **web**: port the website's scripts to TypeScript, built into _site by make site (`93514a4`)
- **studio**: port the last Studio scripts to TypeScript (`d0705a2`)
- **scripts**: run the dev scripts as TypeScript, values from outside parsed in scripts/schemas (`fecc2ba`)
- **cli**: port the CLI commands and servers to TypeScript (`149102e`)
- **tests**: read Cargo and Info.plist with smol-toml and plist (`9365459`)
- **scripts**: read and write plist, tar and TOML with libraries (`5405fa9`)
- **scripts**: parse arguments with node:util parseArgs, quote with JSON (`63fd179`)
- **core**: embed the en and ja catalogs from a fixed table (`8744dc8`)
- **core**: write a save's temp file with tempfile (`8eecf9f`)
- **core**: call the URL text as typed `typed`, not `raw` (`aaf8ceb`)
- **page**: port the page script to TypeScript, its outside values read in page schemas (`5e113da`)
- **cli**: port the CLI leaf modules to TypeScript (`f4722ba`)
- **studio**: port the compiler to TypeScript (`4a8841f`)
- **studio**: port the leaf Studio modules to TypeScript, with schema modules (`bb0851c`)
- **cli**: port the dockit launcher to TypeScript (`36cb7e4`)
- **cli**: check the Studio manifest with a vendored Zod schema (`e3bcfec`)
- **cli**: port paths to TypeScript (`afc957e`)

### Documentation
- **release**: write the 0.14.0 notes (`cdf36ed`)
- drop the "zero dependencies" wording (`0cf4fd6`)
- scripts/ is Node now; Python is left in the hooks and tests/test.py (`803fcb9`)

### CI & Build
- run and gate only the TypeScript tests now no test is JavaScript (`3c6fc77`)
- drop the Studio glob from the node --check loop (`26ee0a4`)
- drop the globs for JavaScript that scripts/ and packages/cli/cli/ no longer hold (`3d425f2`)
- **lint**: write the stylelint config in TypeScript, keep the ESLint config in JavaScript (`97802c0`)
- **deps**: rebuild bundled libraries on update pull requests, merge every minor and patch (`56630dd`)
- **deps**: let Renovate merge safe updates itself and group the rest (`6d56a65`)
- vendor any library with rolldown, and use it for the compiler's entities and SHA-256 (`772e83d`)
- **lint**: ban std canonicalize in Rust, tests included (`72c3c63`)
- **lint**: refuse top-level state in a Studio schema module with an ESLint selector (`f97018e`)
- **lint**: hold the air gap, markup and CSS rules with oxlint, ESLint and stylelint (`266383d`)
- **workflows**: lint the workflows with pinned actionlint and zizmor, and fix every finding (`c4acf2c`)
- **lint**: hold the Rust rules with clippy, cargo-deny and a Rust parser (`ba8dff0`)
- **lint**: add ESLint for the forms oxlint misses, and fix what it finds (`1f10790`)
- **deps**: bundle only the Zod functions the schemas import, minified (`7027379`)
- build the npm package with tsc into packages/cli/dist (`03db206`)
- **deps**: leave out the comment linter's unused tar and adm-zip (`2d22380`)
- drop Python, uv and ruff from the repository tooling (`cc3c856`)
- **hooks**: check what is committed, not the working tree (`76009f2`)
- **make**: make test-node runs TypeScript tests as well (`7cc29d1`)
- **lint**: code that runs in the browser reads no Node global (`7cc5f8e`)
- **hooks**: move the Git hooks to TypeScript (`8600d3c`)
- **lint**: `i` and `j` only in a for header, `_` only as an unread parameter (`2e78cc6`)
- **lint**: TypeScript names are 3 characters or more and no common abbreviation (`6620ec3`)
- **lint**: every input boundary of TypeScript code goes through a schema module (`ab797da`)
- **lint**: machine-check the TypeScript and JavaScript code rules (`cdae5cf`)
- ship minified page and Studio scripts (`b815267`)
- **scripts**: move smoke-installed and release to Node (`d401923`)
- **hooks**: the TDD gate judges the Node dev scripts as it did the Python ones (`8b24415`)
- **scripts**: move check-airgap-deps, bundle-macos-app and collect-release-assets to Node (`d691e27`)
- **scripts**: move check-drift, check-site-links and ci-plan to Node (`d751238`)

### Tests
- time the budgets alone before the rest of the suite runs in parallel (`1fa92af`)
- port the compiler, studio runtime and design tests to TypeScript (`8a0a9b1`)
- import the loopback server type once in studio-server.test.ts (`b25766d`)
- port the cli, gates and website tests to TypeScript (`b1789e5`)
- port the server, release, lint-rule and CLI-side tests to TypeScript (`40fd6b4`)
- **node**: retry the 250 ms Studio termination check like the other timing budgets (`3dc17a1`)
- **core**: expect dunce's canonical paths in the scope tests (`ef9a390`)
- **node**: run Studio and the page script in happy-dom, not hand-made DOMs (`f41b1ef`)
- wait with vi.waitFor and expect.poll, not hand-written loops (`b351f80`)
- record the goldens as Vitest snapshots, failing on an obsolete one (`c42a25c`)
- **rust**: run the dockit-core tests in cargo-nextest (`1c35e58`)
- **node**: run the Node tests in Vitest, capped by its own config (`1fdc702`)
- **servers**: hold port 4173 before checking that the preview skips it (`26bb574`)
- drop the hand-written JS and Rust scanner nothing reads any more (`2f6aba4`)
- read JavaScript and TypeScript in tests with rolldown's parser, not hand scanners (`0b977f5`)
- **gates**: find style attributes in Studio's page with the HTML parser (`019c4b2`)
- **workflows**: read the workflows with the yaml package, not a hand parser (`f2a06db`)
- resolve a Studio module's source whether it is .js or .ts (`0bf0416`)
- move repository, make-target and flat-code tests from tests/test.py to TypeScript (`66f01ae`)
- move the architecture and desktop IPC tests from tests/test.py to TypeScript (`3629beb`)
- move version, desktop, release, website and Makefile tests from tests/test.py to TS (`6277c12`)
- move the TDD gate and local gate tests from tests/test.py to TypeScript (`5a3f9c5`)
- the rules index and SECURITY.md may cite TypeScript tests (`bceb0fd`)
- drop the helpers the script tests left behind in tests/test.py (`52ac483`)
- **gates**: skip the 50 ms build budget on CI, as the other timing budgets do (#161) (`0165cb5`)

### Maintenance
- **lint**: keep uncomment out of .git/ (`28b2c6e`)

## [0.13.2] - 2026-12-15

doc-kit 0.13.2 is a security release. Update if you build pages from Markdown you did not write yourself, such as files from other people or from an AI agent.

```sh
npm install -g doc-kit-studio
```

What's fixed:

- **Pages run only their own scripts.** A page built from untrusted Markdown could run script when its reader opened the glossary or used search: raw HTML could take the id of the page's data island, and the reader script put that data into the page as markup. Pages built by `dockit html` and by Studio's Export HTML (browser and desktop) were affected; Studio's own preview was not.
  - Each page's Content-Security-Policy now names its own scripts by SHA-256 hash, and `'unsafe-inline'` is gone.
  - Raw HTML that takes an id the reader script looks up (`dk-data`, `dk-search`, …) is shown as text, and a `:::view` named after one gets `-2`, as a heading does.
  - The reader script builds glossary and search items with DOM methods and never reads page data as markup.
- **Wrapped HTML fragments** (`dockit html fragment.html`) still run their plain `<script>` blocks, but no longer run inline event handlers or `javascript:` URLs. `dockit check` already refused both.

Also:

- **0.13.1 was tagged but never released**: its release run stopped before publishing, because the Node 22 and 24 test jobs could not start. 0.13.2 carries everything 0.13.1 was meant to ship, and the test jobs now run on every supported Node.js line.

- **The README shows Studio first**, explains how doc-kit's syntax reads on GitHub and in Obsidian, and quotes the same speed figures as the website: about 3 ms to build and check a page, about 80 ms for one `dockit html` run with Node.js start-up.
- **doc-kit.app** has a new landing page.

### Fixes
- **make**: give node --test the test files, which Node 22 and 24 need (#159) (`cdc3d51`)

### Documentation
- **release-notes**: introduce 0.13.2, which ships what 0.13.1 was meant to (`22b7948`)

## [0.13.1] - 2026-12-15

doc-kit 0.13.1 is a security release. Update if you build pages from Markdown you did not write yourself, such as files from other people or from an AI agent.

```sh
npm install -g doc-kit-studio
```

What's fixed:

- **Pages run only their own scripts.** A page built from untrusted Markdown could run script when its reader opened the glossary or used search: raw HTML could take the id of the page's data island, and the reader script put that data into the page as markup. Pages built by `dockit html` and by Studio's Export HTML (browser and desktop) were affected; Studio's own preview was not.
  - Each page's Content-Security-Policy now names its own scripts by SHA-256 hash, and `'unsafe-inline'` is gone.
  - Raw HTML that takes an id the reader script looks up (`dk-data`, `dk-search`, …) is shown as text, and a `:::view` named after one gets `-2`, as a heading does.
  - The reader script builds glossary and search items with DOM methods and never reads page data as markup.
- **Wrapped HTML fragments** (`dockit html fragment.html`) still run their plain `<script>` blocks, but no longer run inline event handlers or `javascript:` URLs. `dockit check` already refused both.

Also:

- **The README shows Studio first**, explains how doc-kit's syntax reads on GitHub and in Obsidian, and quotes the same speed figures as the website: about 3 ms to build and check a page, about 80 ms for one `dockit html` run with Node.js start-up.
- **doc-kit.app** has a new landing page.

### Features
- **web**: Tides design system and a WebGL tide hero for doc-kit.app (#154) (`c2cb52b`)
- **web**: add original doc-kit.app landing page with interactive preview (#153) (`f901cc0`)
- **web**: serve a landing page at doc-kit.app (`0b69151`)

### Fixes
- run only hashed scripts in built pages; keep raw HTML from spoofing the data island (#157) (`6a2cfc0`)

### Refactoring
- **desktop**: move desktop/ to apps/desktop/ and its scripts into scripts/ (#150) (`978e376`)
- **web**: move src/sample.md and showcase/ into apps/web/ (#150) (`0a88b37`)
- **cli**: move doc_kit/ and src/kit.css into packages/cli/ (#150) (`503bcde`)

### Documentation
- **release-notes**: introduce 0.13.1 (`c6e6127`)
- **readme**: show Studio up front and answer the third-party review (#158) (`973fc9b`)

### CI & Build
- **make**: run make ci without mise and group make help (`20fbf3b`)

### Maintenance
- **deps**: update dev tools (#156) (`389faad`)

## [0.13.0] - 2026-12-12

doc-kit now speaks your language, runs on every supported Node.js LTS line, and installs into more coding agents.

```sh
npm install -g doc-kit-studio
```

What's new:

- **Your language.** Studio, the desktop app and `dockit` on a terminal follow your system or browser language (English and Japanese today; a new language is one catalog file). Scripts, CI and coding agents still get English.
- **Node.js 22, 24 and 26.** `dockit` runs on Node.js 22.24.0 or later.
- **Files open as a page.** Studio and the desktop app open an existing file in the reading view; `⌘E` (`Ctrl+E`) brings the editor.
- **A folder tree in the sidebar.** Folders nest, collapse, and show icons and file counts; the open file's folder is expanded.
- **`dockit guide`** prints the full syntax guide, in your language on a terminal. It also works without an install: `npx -y doc-kit-studio guide`.
- **Flow diagrams share boxes.** In `:::flow`, boxes with the same label are one box, and arrows from every line meet there.
- **Commands in tables stay whole.** Inline code in a table gets the width it needs and wraps only at spaces, `/`, `-` and `=`.
- **Better findings.** A broken `#anchor` names the closest heading id; an abbreviation used with two meanings is flagged with both lines; abbreviations used once in the lead, a TL;DR or a heading count as terms to explain. The brief for coding agents is printed only while a document still lacks a summary, a glossary or `:::deep`.
- **More agents.** Codex, GitHub Copilot CLI and Gemini CLI install the doc-kit skill from this repository, and `gh skill install chaudepark/doc-kit doc-kit` copies it into others. The README lists the commands.
- **Faster.** A 5,000-line document compiles in about 8 ms on an Apple M3, half of what it took in 0.12.0.
- **`dockit preview`** builds once at start even when its first port is taken, and rebuilds only when the file's content changes.

### Features
- **plugin**: install doc-kit from Codex, Copilot CLI, Cursor and Gemini CLI (#139) (`8f25743`)
- **skill**: run the skill outside Claude Code through npx (#139) (`179998b`)
- **cli**: print the agent brief only while the document lacks its structure (#145) (`a4524ec`)
- **studio**: show the sidebar as a folder tree with icons, collapsed but for the open file (`f63be30`)
- **doctor**: flag abbreviations used once in the lead, a TL;DR or a heading (#144) (`9dfb391`)
- **glossary**: count and balloon known terms inside compound words (#144) (`629a042`)
- **doctor**: name one abbreviation used with two meanings, and both its lines (#144) (`40f9a0f`)
- **flow**: boxes with the same label are one node, and arrows from every line meet there (`9f2f656`)
- **check**: name the closest id when an internal #anchor matches none (`9bc422b`)
- **smoke**: install the tarball with pnpm, yarn 1 and bun, and list them in the README (`6073974`)
- **cli**: add dockit guide, which prints the syntax guide in the user's language (`044f272`)
- **package**: ship the syntax guides in the npm package as copies of docs/ (`5eddb23`)
- **cli**: read LANGUAGE first, in the gettext order the desktop app uses (`fc88795`)
- **desktop**: native menus, dialogs and errors follow the OS language from the catalogs (`dfff1ea`)
- **studio**: follow the browser language with a saved override, all text from the catalogs (`05ced15`)
- **cli**: show findings on a terminal in a layout for people, in their language (`76073c5`)
- **cli**: speak the terminal's language from the catalogs, English for scripts and CI (`f8e0f0e`)
- **i18n**: add en and ja catalogs and take generated-page text from them (`15ce6e2`)
- **cli**: run on every supported Node.js LTS line (22, 24 and 26) (`8796ad9`)
- **branding**: add SVG logo and update Studio and desktop app icons (#140) (`dcc014f`)
- **studio**: open existing files in the reading view, mod+E toggles the editor (#129) (`cb3d6fe`)

### Fixes
- **compiler**: give inline code in a table its width, and break it only at natural points (`c0cfdfb`)
- **preview**: build the page once when the first port is taken (`86c6a46`)
- **preview**: rebuild only when the content changes, not on a new timestamp alone (`41f3735`)
- **branding**: convert doc-kit logo wordmark from text to SVG paths (#146) (`c7a6705`)
- **skill**: run dockit from PATH and keep the document inside the user's project (`f1fbebc`)

### Performance
- **compiler**: compile a 5,000-line document in half a frame, output byte-identical (`f365e22`)

### Documentation
- **release-notes**: introduce 0.13.0 (`4896d50`)
- **readme**: give the Codex and Gemini install lines that ran end to end (`7656412`)
- **syntax**: state how a heading becomes its anchor, with examples a test compiles (`1d7fe84`)
- **readme**: streamline flow from story to quick start and drop banner image (#148) (`897c7e7`)
- add a language as a catalog; the UI follows the user's language, English for scripts (`8b5e261`)
- **readme**: tell the AI agent section as the onboarding guide from the story (`703f1f5`)
- **readme**: rewrite the "When it helps" story around the reader (`bd7f87c`)
- **readme**: add a "When it helps" story before the feature list (`899a539`)
- **readme**: add a Command line walkthrough and a prompt for AI agents (`609f840`)
- state what doc-kit does in the guides, skill and policies; a test holds the wording (`7699fed`)
- **readme**: state features positively and drop the PyPI note; a test holds the wording (`17d9209`)
- **readme**: say Studio opens files as a page first and mod+E brings the editor (#129) (`9bd6207`)
- install from npm now that doc-kit-studio 0.12.0 is published (`f3b49ea`)

### Tests
- stop pinning the wording of the docs (`a2d180c`)
- **bench**: add make bench and one-frame compileMd budgets on fixed inputs (`ac7b3c9`)

### Maintenance
- **package**: copy the anchor rule into the packaged syntax guides (`7e83740`)

## [0.12.0] - 2026-12-11

doc-kit is now one JavaScript program. The `dockit` command runs on Node.js 26.15 or later and is installed from npm:

```sh
npm install -g doc-kit-studio
```

The npm package has no dependencies and no install scripts, and it is published from GitHub Actions with provenance. The Python package on PyPI (`doc-kit-studio` 0.11.0) stays available but is no longer developed.

What changes for you:

- **Confluence support is gone.** `dockit confluence` stops with a one-line message, and Studio no longer imports or copies Confluence formats. doc-kit makes HTML pages and PDFs.
- **Doctor gives findings, not a score.** Each finding names its line: `dockit` prints `file.md:12: …` with a snippet to paste, and Studio underlines the line and shows the reason when you hover it or move the cursor onto it.
- **`dockit check file.md` exits 1 while any finding remains.** `dockit html` and `dockit pdf` still build, and now list the findings too.
- **The command line speaks English** for findings, warnings and errors. When another program (such as a coding agent) runs `dockit` and the document has findings, the output starts with a short brief on what doc-kit pages are expected to use: a summary first, a glossary, and `:::deep` for the Simple | Full switch.
- **Long headings wrap in the table of contents** instead of being cut off.
- **A workspace folder in the desktop app opens only `.md`, `.markdown` and `.txt` files** without asking.

If a script reads `dockit check`'s exit code or its score line, update it: the score is gone and findings now fail the check.

### Breaking Changes
- **check**: dockit check exits 1 while any Doctor finding remains in a Markdown file (`978978e`)
- delete the Python package and release the npm tarball instead of PyPI packages (`0861e58`)
- **cli**: remove dockit confluence and the Python Confluence converter (`73e45d7`)
- **desktop**: a workspace folder grants only .md, .markdown and .txt files (`29ae4a1`)
- **studio**: remove Confluence import and copy from Studio and the desktop menus (`ce340da`)

### Features
- **cli**: print the findings with a snippet to paste after dockit html and pdf, and an agent brief (`dc1bc8c`)
- **doctor**: name every frequent unexplained term, leftover dockit new text and long list items (`7088a6a`)
- **studio**: underline Doctor findings in the editor, with the reason by hover or by keyboard (`a666ee3`)
- **doctor**: give every finding a code and a source line, and drop the readability score (`3993812`)
- **release**: publish doc-kit-studio to npm through trusted publishing, then smoke-test it (`0ce7fb6`)
- **npm**: make doc_kit/package.json the dockit package, with a files allowlist and no scripts (`8bc5832`)
- **cli**: add a Node dockit CLI over the Studio compiler, proven equal to the Python CLI (`aef8686`)
- **studio**: make the compiler an ES module with the CLI's page options (`95b099b`)

### Fixes
- **css**: wrap long table-of-contents entries inside the column (#130) (`0cc5c8b`)

### Refactoring
- **cli**: run the plugin skill, make build and make site on the Node dockit CLI (`9056bc8`)
- drop the lazy pair matcher's attribute filter only the importers used (`9e14cce`)
- with one block syntax left, inline it in both compilers (`27fa714`)
- **studio**: drop the Confluence converters from the Studio compiler (`30634ca`)

### Documentation
- **release**: write the 0.12.0 release notes intro (`5dde026`)
- **release**: name npm's publishing-access option as npmjs.com shows it now (`f0fce1b`)
- **cli**: name the features in dockit --help, and describe check as findings by line (`011124a`)
- install dockit from npm on Node.js 26.15+, and retire the Python package in the docs (`365bc90`)
- describe doc-kit as Markdown to HTML and PDF, without Confluence (`1672a12`)

### CI & Build
- **hooks**: count tests/node/*.test.js as the test of the Node CLI sources (`b5ce3ef`)
- **deps**: move setup-python to v7, pages artifact to v5, artifacts to v7/v8, and Node to 26.15.0 (`0270982`)
- **deps**: move checkout to v7, cache to v6, attest to v4, configure-pages to v6, deploy-pages to v5 (`003e719`)

### Tests
- collide two paths to one file instead of a.md/A.md, which differs by file system (`bee3294`)
- make the a.md/A.md collision case collide on case-sensitive file systems too (`4341f29`)
- move the product tests to node --test, against goldens frozen from the Python CLI (`7271199`)
- drop the Confluence import, export and parity tests (`094cd92`)

## [0.11.0] - 2026-12-11

The command line is on PyPI as **`doc-kit-studio`**; the command is still `dockit`. v0.10.1 was prepared for that but never published, so this is the first release on PyPI:

```sh
uv tool install doc-kit-studio
```

What changes for you:

- **Warnings point at the line.** `dockit` now prints `file.md:12: …`. In Studio, the line gets a wavy underline, and hovering it shows why.
- **Studio shows exactly what `dockit html` makes.** That covers the header, reading time, table of contents, search and all HTML character references such as `&eacute;`. The status bar shows the same reading time as the page.
- **Confluence pages mean what the HTML page means.** `:::lead`, `:::how` and `:::abstract` stay one paragraph. Raw HTML tags are no longer shown as text, and a raw SVG or image is named by its label or alt text. `:::ba` gets Before / After labels, and an image on its own line gets its own paragraph.
- **Code blocks inside `:::cards`, `:::picker`, `:::steps` and `:::ba` stay whole.**
- **Odd input can no longer crash or stall doc-kit.** Lists, quotes and `:::` blocks nest at most 50 deep, and deeper levels are shown as text with a warning. Importing Confluence pages takes linear time.

If a script reads `dockit`'s warnings, note the new `file:line:` prefix.

### Features
- give every warning its source line, print it as file:line, underline it in Studio (`513819b`)
- **check**: refuse purple in a page's <style> and audit the translucent backgrounds (`2b61ca1`)
- **release**: make promote-stable fast-forwards stable to a release tag (`5280989`)

### Fixes
- **release**: bump the project's version in uv.lock with the other manifests (`7d27db5`)
- **studio**: show the page header's reading time in the status bar (`2580b4f`)
- **confluence**: name raw svg and img graphics by their accessible name, not their drawn letters (`d840f95`)
- **confluence**: give lead, raw HTML, :::ba and lone images the meaning they have in HTML (`2922902`)
- **studio**: strip and split the whitespace Python's str methods do (`ba7dd77`)
- **studio**: import tag names with the word boundary and case folding of Python's re (`4f99e8d`)
- **studio**: an empty blockquote imports as nothing, as in Python (`2351f16`)
- **blocks**: a code fence inside :::cards, :::picker, :::steps or :::ba stays one code block (`1d27ae6`)
- **import**: cap nesting at 50 levels and import deeper levels as text (`0725758`)
- **import**: the code macro's language and CDATA searches are linear (`9914e05`)
- **confluence**: callout divs nested past 50 stay divs instead of overflowing the stack (#123) (`fb4ccc0`)
- **compiler**: lists nest at most 50 deep like blockquotes and ::: blocks (#123) (`257555a`)
- **studio**: only the first level-one heading is the page title, even with no text (`1aba7c9`)
- **studio**: build the page around the body exactly as dockit html does (`ddf795f`)
- block images and search snippets decode only the references the page text keeps (`d5d6855`)
- **studio**: decode every HTML5 character reference as Python's html.unescape does (`d5e366b`)
- **page**: the reading-progress bar reaches full at the bottom at any zoom (`f3cf8e3`)
- **compiler**: blockquotes and ::: blocks nest at most 50 deep, the rest is text (#113) (`442c32f`)
- **cli**: --help says exit 1 also means an error, and Ctrl+C on studio or preview exits 0 (`29dd4de`)

### Performance
- **import**: a fragment without "<" skips the element passes (`4adaa0d`)
- **confluence**: unclosed tags and tags without a tag end import in linear time (#123) (`4d2d602`)
- **compiler**: runs of unclosed inline and Confluence tags take linear time (#113) (`110eb07`)

### Refactoring
- **markdown**: the HTML compiler renders the same block tree as Confluence (`4a761b0`)
- **confluence**: the Confluence writer renders a block tree that blocks.py parses (`8ba2f0d`)
- **blocks**: the block syntax both compilers read lives in doc_kit/blocks.py (`6c8474e`)
- **studio**: boot through startStudio(); kit.css and Info.plist without comments (`c6561b0`)
- **studio**: flatten workspace.js and drop its comments (`1da4d5a`)
- **studio**: flatten preview.js and drop its comments (`8918b67`)
- **studio**: flatten links.js and drop its comments (`1a8c361`)
- **studio**: flatten history.js and drop its comments (`18c7078`)
- **studio**: flatten find.js and drop its comments (`a80dedb`)
- **studio**: flatten commands.js and drop its comments (`abff6cd`)
- **studio**: drop the comments from state, presets, palette and resizer (`298ae52`)
- **studio**: flatten compiler.js and drop its comments (`2b0b38f`)
- **page**: flatten enhance.js and drop its comments (`ddbceb9`)
- **studio**: drop the comments from index.html and its preview bridge (`7cd4dfc`)
- **studio**: drop the comments from studio.css (`6add095`)
- **desktop**: flatten the dialog callbacks, drag-drop and initial open (`eb1272d`)
- **core**: turn the scope's security comments into named checks and tests (`48e2af3`)
- **core**: flatten the folder walk and project search into small named steps (`5eb8664`)
- **core**: drop the crate docs and name the root API test module for its contract (`8b7df52`)
- **core**: split the external URL check into named steps (`ead603b`)
- **core**: let names and test names carry the close guard and open queue (`5484838`)
- **core**: name the navigation allowlist instead of describing it (`79ac561`)
- **tests**: anchor the boot and reader-scale tests on code, not comments (`7dff17c`)
- **launcher**: drop the comments in the dockit launcher and .gitignore (`0f3b677`)
- **githooks**: drop the comments and flatten pre-push and tdd-gate (`4c48805`)
- **desktop**: drop the comments and flatten the desktop scripts (`6e33cc9`)
- **scripts**: drop the comments and flatten the maintainer scripts (`3bc6056`)
- **core**: drop the comments in the small doc_kit modules (`85f2d23`)
- **css**: drop the comments and flatten the CSS minifier and audit (`6566b7d`)
- **page**: drop the comments and flatten page assembly (`9c36a25`)
- **doctor**: drop the comments and flatten the readability report (`70688e2`)
- **dev**: drop the comments and flatten the live preview server (`6931d1c`)
- **cli**: drop the comments and flatten the CLI (`1f7e7c1`)
- **check**: drop the comments and flatten the page check (`2ed7460`)
- **interactive**: drop the comments and flatten the terminal menu (`ea9ac8c`)
- **studio**: drop the comments and flatten the Studio server (`767dc05`)
- **confluence**: drop the comments and flatten the Confluence converter (`be4c990`)
- **markdown**: drop the comments and flatten the Markdown compiler (`d1f98b9`)
- **tests**: drop the comments in tests/test_formats.py and anchor the boot test on code (`a8bfcaf`)
- **tests**: drop the comments in tests/test.py and flatten its nested blocks (`e733b53`)

### Documentation
- **release**: write the 0.11.0 release notes intro (`17c921e`)
- **syntax**: show the :::flow spellings that only the spec corpus used (`906ae1a`)
- **syntax**: drop the `filter` argument of :::cards, which nothing reads (`c6a894c`)
- **syntax**: the card example links to headings it has, so it passes the check pasted alone (`758a64c`)
- **plugin**: plain descriptions for the plugin, the marketplace and the desktop crate (`847203d`)
- **skill**: a trigger-shaped description and the syntax an agent needs (`024cc09`)
- **syntax**: correct the escape, page-language and depth-toggle claims (`d752c8a`)
- **desktop**: the installer range tops out at 1.9 MB (the .deb is 1.86 MB) (`57a82e0`)
- **desktop**: keep what a user of the app needs; point at CONTRIBUTING for releases (`0cb97d2`)
- **readme**: keep measured claims, drop counts and slogans that drift (`dff5170`)
- **claude**: keep only make setup and the two-compiler rule (`51ca5bc`)
- **contributing**: keep the rules index and what no hook or make help says (`c8a50a1`)
- **security**: state each guarantee once and point at the check that holds it (`d3e4e6e`)

### CI & Build
- spend runners only where a change needs them (`b801409`)
- **uv**: keep the 7-day release cutoff in pyproject so uv.lock holds on every machine (`2539d5e`)
- gate comments (uncomment) and nesting (ruff, oxlint, clippy) in make, pre-commit and CI (`27dfcc0`)
- run dev tools from uv.lock and pnpm-lock.yaml, and drop the zero-dependency rules (`feca6fb`)

### Tests
- **import**: hold the two Confluence importers to a random corpus with a ratchet (`dc7a224`)
- **blocks**: both compilers read one block tree and differ only where its syntax says (`94db814`)
- **spec**: the list nesting-depth case is spec 42, after 39-41 taken on main (#123) (`99a3d89`)
- **parity**: a spec case needs a ratchet row only while Studio differs on it (`b5b7def`)
- **parity**: hold the page around the body and the spec cases to the parity ratchet (`dc978cc`)
- **spec**: hold :::warning, :::summary, :::abstract and :::simple to one output in both compilers (`a20c923`)
- **release**: the dry-run repo signs no tags, whatever the user's git config (`1d0a3e2`)
- no test starts a real browser (`024e304`)
- **docs**: no table row in the repository's documents splits into more cells than its header (`4460121`)
- **release**: only publish-draft and publish-pypi get a write scope in release.yml (`7e8af27`)
- **desktop**: every command that takes a WebView path authorizes it through AuthorizedScope (`535add3`)

### Maintenance
- drop CLAUDE.md and GEMINI.md; the checks already hold both rules (`93bab67`)
- **deps**: update dependency python to 3.15 (#115) (`c9a7437`)
- configure Renovate again (`c58f145`)

## [0.10.1] - 2026-12-09

The command line is now on PyPI, as **`doc-kit-studio`** (PyPI refuses `doc-kit`, which it reads as the unrelated `dockit`). The command is still `dockit`:

```sh
uv tool install doc-kit-studio
```

Nothing else changes for people using doc-kit. v0.10.0 never reached PyPI: the step that checks a published release's tag failed in the release's own checkout.

### Fixes
- **release**: publish to PyPI as doc-kit-studio, and check a published tag in its own checkout (`1f6b1e3`)

### Documentation
- open CONTRIBUTING and README with make setup and make ci (`da859d2`)

### CI & Build
- run every CI check through a make target that also runs locally (`f392a93`)

## [0.10.0] - 2026-12-09

First public release (beta). doc-kit turns Markdown into one self-contained, accessible HTML page — or a PDF, or a Confluence page — with no network, no dependencies and no build step. Most people will want the **Studio** desktop app; the `dockit` command is for terminals, scripts and AI agents.

### Highlights
- **Studio** (macOS / Windows / Linux): write on the left, see the page on the right. The preview is a real sandbox; opening a folder never grants access to your home folder or a whole disk; links to the web open only after you confirm the full URL.
- **`dockit` for everyone**: type `dockit` in a terminal and pick from a numbered menu. `dockit guide.md` makes `guide.html` next to it. One option (`-o`) in the whole CLI; scripts get no questions and clear exit codes (0 / 1 / 2 / 130).
- **Same output everywhere**: the Studio and the CLI compile Markdown, check readability and convert to and from Confluence identically, checked by a shared spec corpus.
- **Safe by default**: generated pages carry an offline CSP; raw HTML that could run script is shown as text; images are embedded only from the document's own folder; Markdown is never overwritten.

### Moving from the unreleased 0.9 commands
| Before | Now |
|---|---|
| `dockit init [--ja]` | `dockit new` (language follows your locale) |
| `dockit build …`, `dockit wrap …` | `dockit html …` (or just `dockit file.md`) |
| `dockit export --to confluence`, `dockit import` | `dockit confluence` (direction from the file type) |
| `dockit doctor file.md` | `dockit check file.md` |
| `dockit dev` | `dockit preview` |
| `-f`, `-q`, `--no-check`, `--no-toc`, `--port`, `--no-open` | gone: safe defaults; `toc: false` in frontmatter |

### Breaking Changes
- **cli**: seven user commands and one flag; safe defaults instead of switches (#106) (`d76a9f7`)

### Features
- **release**: open the notes with a hand-written intro from docs/release-notes (`d613ee2`)
- **studio**: open external preview links in the browser after a confirmation (#109) (`76c1baf`)
- **core**: check external link URLs strictly before they can be offered (#109) (`a092f4f`)
- **cli**: tell a person at the terminal what was written, in their language (#106) (`c5dc395`)
- **cli**: plain dockit at a terminal opens a numbered menu (#106) (`5b31ca8`)
- **css**: follow the OS colour scheme until the reader picks a theme (#92) (`d105f57`)
- **studio**: open workspace Markdown links from the preview; glide to headings (#109) (`5a678cc`)
- **release**: require release notes, never re-release a tag, smoke-test PyPI (`3f7fb6f`)

### Fixes
- **desktop**: give the native menus the Studio's Japanese labels (#90) (`2ca798c`)
- **css**: print closed details and one light, audited palette (#91) (`151f5ac`)
- **desktop**: read BOM-marked UTF-16, refuse other non-UTF-8, and report out-of-scope search (#87) (`2af6e5d`)
- **studio**: copy by hand when the clipboard is refused; explain folder drops (#88) (`3224e84`)
- **a11y**: make the Studio UI work from the keyboard (#89) (`54302be`)
- **studio**: tell the user when saving, opening or exporting fails (#87) (`37d8f74`)
- **studio**: place find, line jump and slash menu by measured wrapped lines (#85) (`bd86379`)
- **studio**: group undo steps by the typed text, not the document's end (#82) (`0c26543`)
- **studio**: keep the preview's page script current after live edits (#84) (`6eab91b`)
- **security**: make the Studio preview an opaque-origin sandbox (#79) (`263fc34`)
- **compiler**: link titles, parentheses in URLs, ***both***, table pipes; document the subset (#59) (`3234956`)
- **confluence**: keep lists, nesting, images, links, tasks and cells on import (#71) (`64d4d00`)
- **confluence**: export images, nested lists, tables after text and more (#70) (`4a9e746`)
- **check**: audit every theme token, fail on nothing found, widen the offline gate (#73) (`24a4bea`)
- **cli**: one-line errors, honest pdf results, strings safe from the minifier (#76) (`e40c552`)
- **dev**: keep live reload going after a save that does not build (#75) (`57c9174`)
- **compiler**: keep everything inside :::steps, :::cards and :::picker (#69) (`a23b0af`)
- **compiler**: split glossary entries at the first colon of either width (#68) (`67e7c8a`)
- **compiler**: h5/h6, closing hashes, one h1, no id clashes with the page (#67) (`efc0af3`)
- **compiler**: read code fences inside directives; warn on directive mistakes (#66) (`8473434`)
- **compiler**: keep a list across blank lines, honour its start number (#65) (`d7620aa`)
- **compiler**: read documented frontmatter comments; only a whole --- line closes it (#63) (`c91b2c8`)
- **security**: keep escaped Confluence text as text through import (#64) (`a6506f6`)
- **compiler**: escape document text exactly once on every path (#61) (`aa50a81`)
- **security**: read local images only inside the document's folder (#74) (`8aa681c`)
- **security**: close markup injection paths in generated pages (#64) (`20e7eeb`)
- **desktop**: name the whole path when an OS open fails (#98) (`a4d3b25`)
- **security**: narrow and replace desktop workspace grants (#96) (`7a58bc7`)
- **desktop**: walk and search folders off the main thread, within bounds (#98) (`de34bc6`)
- **desktop**: open OS-sent paths once, survive non-UTF-8 arguments (#104) (`ad94821`)
- **build**: link sibling .md files as pages when built elsewhere; check _site links (#54) (`78cb04d`)
- **studio**: export to and import from Confluence like the CLI (#52) (`5b5d4a1`)
- **studio**: give the same Doctor score and findings as dockit doctor (#52) (`b6771e9`)
- read headings with & correctly in their aria-labels (#52) (`b2590fe`)
- keep & in link and inline image URLs instead of escaping it twice (#52) (`3176252`)
- **studio**: match the CLI's directive nesting, language detection and frontmatter (#52) (`5df2702`)
- **studio**: pass raw HTML blocks through like the CLI, unless they can run script (#52) (`e57c60e`)
- **studio**: render picker, cards, lead, how, vals, home, view and section like the CLI (#52) (`e379ede`)
- **studio**: lay out tables like the CLI (#52) (`88d0d74`)
- **studio**: nest lists and join continuation lines like the CLI (#52) (`4946fbe`)
- **studio**: render ~~~ fences and fence closing like the CLI (#52) (`8ff0419`)
- **studio**: render horizontal rules and blockquotes like the CLI (#52) (`1544931`)
- **studio**: render inline markup and images like the CLI (#52) (`30293cc`)
- **studio**: render directive titles, landmarks and flow diagrams like the CLI (#52) (`e9fe75b`)
- **studio**: render headings, the h1 and the page title like the CLI (#52) (`a2b3483`)
- **security**: enforce loopback Host and Origin checks in dockit dev server (#111) (`4e8c433`)
- **compiler**: normalize NUL, UTF-8 BOM, and CR/CRLF across CLI and Studio JS (`e196a02`)
- **security**: deny hidden subdirectories in AuthorizedScope::authorize_dir (`4c5a4be`)
- **studio**: prevent infinite loop on stray ::: lines and align CLI parity (#107) (`eb3749f`)
- **security**: block nested Studio preview navigation via CSP, JS, and Tauri guard (#97) (`2eda95f`)
- **ci**: isolate TestReleaseAutomation from Cargo registry cache and validate --since (`b91a5fe`)

### Performance
- **compiler**: keep long runs of "[" and unclosed tags linear in both compilers (#110) (`ec508a3`)

### Refactoring
- **studio**: share one link check and one entity decoder in the compiler (#52) (`78ebfce`)
- **cli**: split dockit into the doc_kit package (`65a8ecd`)
- **studio**: drive buttons, menus, shortcuts and palette from one command table (#53) (`0605b48`)

### Documentation
- **release**: write the intro to the v0.10.0 release notes (`3dd734b`)
- lead with Studio and the dockit menu; seven commands, one flag (#106) (`37e9c89`)
- say what the millisecond figures measure; bench times a whole run (#58) (`16eb4b4`)
- **contributing**: list every tool make ci needs; fix desktop README drift (#57) (`f3abffa`)
- **security**: say where to report, and claim only what checks hold (#56) (`58481aa`)
- **syntax**: bring the English guide up to the Japanese one (#55) (`8b9e4a5`)
- point the repository map and references at doc_kit/ (`a6042f3`)
- **contributing**: keep one list of rules, each held by a named check (`5e5bb0a`)

### CI & Build
- drop the benchmark nobody asserts on, and hold the CI tidy-ups (#48) (`ca32799`)
- pin every action in every workflow to a commit SHA (#46) (`59682b0`)
- **python**: require setuptools>=77 for the SPDX license string (#47) (`8a0f1f7`)
- **make**: run the Python suites on the floor Python in make ci (`1979567`)
- **release**: build releases only for a tag, a published release or by hand (`9db1ddd`)

### Tests
- **studio**: ratchet the Studio JS gap from the Python compiler (#52) (`b2ead0b`)
- **cli**: tighten assertions, cover missing CLI/unit paths, and add shared spec corpus (#77) (`d1d6299`)
- **desktop**: expand dockit-core unit tests and add JS-Rust IPC contract checks (#102) (`d009780`)
- **invariants**: enforce clippy env-guard, CLI docstring parity, and airgap script (`1988b08`)
- **security**: enforce zero-dep, air-gap, and storage invariants in CI (`7274a06`)

### Maintenance
- remove dead CSS and Python leftovers; document what stays (#50) (`a573bce`)
- **desktop**: drop mobile scaffolding, unused deps, permissions and icon (#103) (`6de25a8`)
- **gitignore**: list only what this repo generates (#49) (`f578398`)
- **hooks**: refuse unsigned commits before they are pushed (`966761b`)
- **hooks**: gate every commit and push locally, for everyone (`5fe31ea`)
- **hooks**: enforce test-first commits for AI agents with a TDD gate (`c06670c`)
- **context**: trim CLAUDE.md to 291B and move 2-pane dev tools out of repo (`4e46f39`)
- **plugin**: pin Claude Code marketplace source to stable ref (`f612d7e`)

## [0.9.0] - 2026-12-07 (Pre-release)

Pre-release working baseline ahead of the public `v1.0.0` OSS release.

### Breaking Changes
- **Consolidated Claude Code skills**: Removed 7 legacy standalone skills (`d2-diagram`, `d2-slides`, `explainer`, `explainer-book`, `first-reader`, `picture-manual`, `yomiyasu`) in favor of the unified `doc-kit` skill (`skills/doc-kit/`). Users upgrading from pre-v1 installs should reinstall the `doc-kit` plugin.
- **Version reset (`3.0.0` → `0.9.0`)**: Reset unpublished pre-OSS working version to `0.9.0` across `Cargo.toml`, `pyproject.toml`, `.claude-plugin/plugin.json`, and `Cargo.lock` ahead of `v1.0.0`.

### Security & Stability
- Hardened `dockit studio` loopback HTTP server (`X-Dockit-Token`, `Host`/`Origin` checks, `frame-ancestors 'none'`, `.md`/`.markdown` symlink-free scope, UTF-8 surrogate validation).
- Hardened compiler against NUL placeholder forgery and nested URL attribute injection across Python and Studio JS compilers.
- Hardened Rust `AuthorizedScope` (`AuthorizedPath` newtype, symlink write rejection, parent canonicalization + Unix `(dev, ino)` verification, atomic `tmp + sync_all + rename` saves with permission and `birthtime` preservation).
- Fixed desktop WebView CSP inline preview rendering while retaining `script-src` SHA-256 hash protection.
- Added unsaved-changes guards (`DirtyGuard`, `CloseRequested`, `Cmd+Q`, browser `beforeunload`), IME composition guards across all Studio shortcuts, save-target isolation (`setDocument`), CLI input-overwrite and book-collision guards, and mixed/ordered task list parity.

### Release & CI Infrastructure
- Packaged `studio/` into the Python wheel (`dockit_pkg._studio`) and added outside-checkout CLI smoke tests.
- Stopped tracking ~2.5 MB of generated HTML artifacts; unified local, pre-commit, and CI gates in `Makefile` (`make ci`) with pinned Rust (`1.100.1`) and Ruff (`0.17.6`).
- Added 3-OS Rust CI matrix (Ubuntu / macOS / Windows), CI-gated GitHub Pages deploys with automatic retry, and hardened unified `release.yml` (crates.io-verified `tauri-cli 2.13.0`, SHA-pinned Actions, `SHA256SUMS.txt`, SLSA build provenance, PyPI Trusted Publishing, and `stable` ref advancement).
