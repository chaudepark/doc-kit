.PHONY: help setup deps build package test lint fmt ci studio app dockit bench check-hooks lint-comments lint-js lint-css typecheck lint-rust lint-rustfmt lint-commit lint-workflows test-rust test-node test-node-lts update-snapshots check-drift site smoke-installed release check-release-tag promote-stable ci-plan

HELP_EVERYDAY := help setup deps build package test lint fmt ci studio app dockit bench
HELP_CHECKS := check-hooks lint-comments lint-js lint-css typecheck lint-rust lint-rustfmt lint-commit lint-workflows test-rust test-node test-node-lts update-snapshots check-drift site smoke-installed
HELP_RELEASE := release check-release-tag promote-stable ci-plan

NODE ?= node
DOCKIT := $(NODE) packages/cli/bin/dockit.ts
STUDIO_SRCS := $(wildcard packages/cli/studio/index.html packages/cli/studio/js/manifest.json packages/cli/studio/scripts.min.json packages/cli/studio/styles/*.css packages/cli/assets/* packages/cli/i18n/*.json packages/cli/cli/*.ts packages/cli/cli/schemas/*.ts packages/cli/bin/*.js packages/cli/bin/*.ts) packages/cli/src/kit.css
WEB := apps/web
SHOWCASE_SRCS := $(WEB)/showcase/index.md $(sort $(filter-out $(WEB)/showcase/index.md,$(wildcard $(WEB)/showcase/*.md)))
SHOWCASE_HTMLS := $(patsubst $(WEB)/showcase/%.md,_site/showcase/%.html,$(SHOWCASE_SRCS))

UNCOMMENT := node_modules/.bin/uncomment
OXLINT := node_modules/.bin/oxlint
ESLINT := node_modules/.bin/eslint
STYLELINT := node_modules/.bin/stylelint
ROLLDOWN := node_modules/rolldown/package.json
TSC := node_modules/.bin/tsc
VITEST := node_modules/.bin/vitest
CARGO_DENY_VERSION := 0.22.3
CARGO_NEXTEST_VERSION := 0.9.152
TS_SOURCES = $(shell git ls-files --cached --others --exclude-standard -- 'apps/web/*.ts' 'packages/cli/*.ts' 'scripts/*.ts' 'tests/node/*.ts' 'vitest.config.ts' 'stylelint.config.ts')
COMMENT_SCOPE ?=
JS_FILES ?= vitest.config.ts stylelint.config.ts apps/web packages/cli/studio/js packages/cli/src packages/cli/cli packages/cli/bin scripts tests/node
CSS_FILES ?= packages/cli/src/kit.css packages/cli/studio/styles/studio.css apps/web/site.css apps/web/tides.css

apps/desktop/dist/index.html: $(STUDIO_SRCS)
	$(DOCKIT) playground -o $@

help: ## Show the targets, grouped
	@awk -v groups='Everyday=$(HELP_EVERYDAY);Single checks=$(HELP_CHECKS);Release and CI=$(HELP_RELEASE)' '/^[a-zA-Z0-9_-]+:.*## / {split($$0, a, ":.*## "); desc[a[1]] = a[2]} END {n = split(groups, g, ";"); for (i = 1; i <= n; i++) {split(g[i], kv, "="); printf "\n%s\n", kv[1]; m = split(kv[2], t, " "); for (j = 1; j <= m; j++) printf "  %-18s %s\n", t[j], desc[t[j]]}}' $(MAKEFILE_LIST)

setup: deps ## Install the dev tools and enable the repository's Git hooks (pre-commit, commit-msg, post-commit, pre-push)
	chmod +x .githooks/*
	git config core.hooksPath .githooks
	@echo "✓ Git hooks enabled: $$(ls .githooks | tr '\n' ' ')"

deps: ## Install the dev tools the lockfile pins (pnpm-lock.yaml)
	pnpm install --frozen-lockfile

build: $(ROLLDOWN) ## Bundle the libraries the product imports into packages/cli/vendor/ (rolldown), rebuild minified kit.css, the page script (assets/enhance.js) and Studio scripts (studio/scripts.min.json) compiled by tsc and minified, the Studio bundle (apps/desktop/dist/index.html), copy the syntax guides into packages/cli/docs/ and the licence into packages/cli/, then make package
	$(NODE) scripts/vendor.ts
	$(DOCKIT) minify
	$(NODE) scripts/minify-js.ts
	$(DOCKIT) playground -o apps/desktop/dist/index.html
	mkdir -p packages/cli/docs
	cp docs/syntax.en.md docs/syntax.md packages/cli/docs/
	cp LICENSE packages/cli/LICENSE
	$(NODE) scripts/build-package.ts

package: $(TSC) ## Build the npm package into packages/cli/dist/ (gitignored): the JavaScript tsc emits from packages/cli (tsconfig.build.json) and the other files package.json's files list names; no .ts ships
	$(NODE) scripts/build-package.ts

test: test-rust test-node ## Run all Rust and Node test suites

lint: lint-rust lint-comments lint-js typecheck lint-css lint-commit lint-workflows ## Run all comment, Rust, JS/TS, type, CSS, commit-message and workflow lints

fmt: ## Format Rust workspace (rustfmt)
	cargo fmt --all

ci: check-hooks lint test check-drift site smoke-installed ## Run everything CI checks (hooks + lint + test + check-drift + site + smoke-installed); pre-push runs it

studio: build ## Build Studio frontend (make build) and launch Tauri desktop app in dev mode
	cargo run -p doc-kit-studio

app: build ## Build Studio frontend (make build), then build and ad-hoc sign local macOS release .app bundle
	cargo build --release -p doc-kit-studio --features tauri/custom-protocol
	$(NODE) scripts/bundle-macos-app.ts

dockit: ## Run the dockit CLI of this checkout (usage: make dockit ARGS="html guide.md")
	$(DOCKIT) $(ARGS)

bench: ## Time compileMd (median, p90) and dockit html on the bench inputs (tests/fixtures/bench/) and print them against their budgets
	$(NODE) tests/node/bench.ts

check-hooks: ## Verify the Git hooks are enabled (make setup); skipped in CI, whose clones run none
	@if [ -n "$${CI:-}" ]; then echo "(skip) CI: Git hooks are local"; exit 0; fi; \
	hp=$$(git config core.hooksPath || true); \
	if [ "$$hp" != ".githooks" ]; then echo "error: Git hooks are off (core.hooksPath='$$hp'); run make setup" >&2; exit 1; fi; \
	for h in .githooks/*; do [ -x "$$h" ] || { echo "error: $$h is not executable; run make setup" >&2; exit 1; }; done; \
	echo "✓ Git hooks enabled"

lint-comments: $(UNCOMMENT) ## No comments but TODO and tool directives (uncomment, .uncomment.toml; COMMENT_SCOPE=--staged: the staged files)
	$(UNCOMMENT) --check $(COMMENT_SCOPE) .

$(OXLINT) $(ESLINT) $(STYLELINT) $(ROLLDOWN) $(UNCOMMENT) $(TSC) $(VITEST): package.json pnpm-lock.yaml
	pnpm install --frozen-lockfile
	@touch $@

lint-js: $(OXLINT) $(ESLINT) ## Syntax-check the page and CLI scripts and the skill launcher (node --check) and hold JS and TS to the code rules: flat, small, typed, within their layer (oxlint --type-aware, .oxlintrc.json alone), then the syntax rules oxlint lacks (eslint, eslint.config.js alone); JS_FILES= narrows both
	@for f in packages/cli/src/*.js packages/cli/assets/*.js packages/cli/bin/*.js skills/doc-kit/scripts/dockit; do [ -e "$$f" ] || continue; node --check "$$f" || exit 1; done
	$(OXLINT) --type-aware --disable-nested-config --deny-warnings $(JS_FILES)
	$(ESLINT) --config eslint.config.js --max-warnings 0 --no-warn-ignored $(JS_FILES)

lint-css: $(STYLELINT) ## Hold the CSS to its rules (stylelint, stylelint.config.ts alone, inline disables ignored): names and headings wrap, no .is-active, no negative order, and the website takes every colour from tides.css; CSS_FILES= narrows it
	$(STYLELINT) --config stylelint.config.ts --ignore-disables --max-warnings 0 $(CSS_FILES)

typecheck: $(OXLINT) ## Type-check the TypeScript sources (tsc --noEmit, tsconfig.json: strict and more); passes while there are none
	@if [ -z "$(TS_SOURCES)" ]; then echo "(skip) no TypeScript sources yet (tsconfig.json include)"; exit 0; fi; \
	$(TSC) -p tsconfig.json

lint-rust: apps/desktop/dist/index.html lint-rustfmt ## Run rustfmt --check, clippy -D warnings (flat code and forbidden calls: Cargo.toml, clippy.toml, apps/desktop/src-tauri/clippy.toml), and cargo-deny's air-gap crate bans (deny.toml)
	cargo clippy --workspace --all-targets -- -D warnings
	@cargo deny --version 2>/dev/null | grep -qx 'cargo-deny $(CARGO_DENY_VERSION)' || { echo "error: make lint-rust needs cargo-deny $(CARGO_DENY_VERSION): cargo install --locked cargo-deny@$(CARGO_DENY_VERSION)" >&2; exit 1; }
	cargo deny --locked check bans

lint-rustfmt: ## Run rustfmt --check only (no build, no system libraries)
	cargo fmt --all -- --check

lint-workflows: ## Lint .github/workflows with actionlint (shellcheck on every run: script) and zizmor (pedantic persona, .github/zizmor.yml): release binaries pinned by SHA-256 in scripts/workflow-tools.ts, fetched on first use into node_modules/.cache/workflow-tools/; zizmor adds its online audits when GH_TOKEN is set, as CI sets it
	$(NODE) scripts/lint-workflows.ts

COMMIT_RANGE ?= $(shell git rev-parse -q --verify '@{upstream}' >/dev/null 2>&1 && echo '@{upstream}..HEAD' || echo HEAD)

lint-commit: ## Validate every commit message in COMMIT_RANGE against Conventional Commits
	@if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then \
		.githooks/commit-msg --range "$(COMMIT_RANGE)"; \
	else \
		echo "(skip) not a git worktree — commit-msg lint skipped"; \
	fi

test-rust: ## Run pure-Rust dockit-core unit tests (cargo-nextest, .config/nextest.toml: at most 4 test threads); the crate has no doctests, which nextest does not run
	@cargo nextest --version 2>/dev/null | grep -q '^cargo-nextest $(CARGO_NEXTEST_VERSION) ' || { echo "error: make test-rust needs cargo-nextest $(CARGO_NEXTEST_VERSION): cargo install --locked cargo-nextest@$(CARGO_NEXTEST_VERSION)" >&2; exit 1; }
	cargo nextest run -p dockit-core

test-node: $(VITEST) ## Run the compiler, CLI, Studio and server tests (Vitest: vitest.config.ts runs tests/node/*.test.ts in forked workers, at most half the cores, each with a capped heap; the timing budgets first, alone and one at a time, so no other test file shares the cores while they are timed), with the golden outcomes of every corpus document: a snapshot in tests/fixtures/golden/ that is missing, differs or no test reads fails the run
	$(VITEST) run --tagsFilter=timing-budget --maxWorkers=1
	$(VITEST) run --tagsFilter='!timing-budget'

update-snapshots: $(VITEST) ## Rewrite the golden snapshots (tests/fixtures/golden/) from what the code gives now and drop the ones no test reads (vitest --update=all); only with the compiler change that explains every difference
	$(VITEST) run --update=all

NODE_LTS ?= 22 24

test-node-lts: ## Run the Node tests on the other supported LTS lines (22, 24) through mise, by hand; the release workflow runs them on Node 22.24.0 and 24.24.0
	@command -v mise >/dev/null || { echo "test-node-lts needs mise (https://mise.jdx.dev) to run Node $(NODE_LTS)"; exit 1; }
	@for v in $(NODE_LTS); do echo "== Node $$v"; mise exec node@$$v -- $(VITEST) run --reporter=dot || { echo "Node $$v: tests failed; rerun: mise exec node@$$v -- $(VITEST) run"; exit 1; }; done

check-drift: ## Verify make build changes no file in the working tree (your own uncommitted changes are left alone)
	$(NODE) scripts/check-drift.ts $(MAKE) --no-print-directory build

site: ## Build and WCAG-verify static GitHub Pages site into _site/, its scripts joined from apps/web/*.ts with their types stripped by Node (scripts/build-site.ts)
	$(NODE) -e "require('node:fs').rmSync('_site', { recursive: true, force: true })"
	mkdir -p _site/showcase
	cp $(WEB)/index.html $(WEB)/tides.css $(WEB)/site.css _site/
	$(NODE) --disable-warning=ExperimentalWarning scripts/build-site.ts _site
	$(DOCKIT) html $(WEB)/sample.md -o _site/sample.html
	$(DOCKIT) html docs/syntax.en.md -o _site/syntax.en.html
	$(DOCKIT) html docs/syntax.md -o _site/syntax.html
	$(DOCKIT) playground -o _site/playground.html
	$(DOCKIT) html $(SHOWCASE_SRCS) -o _site/showcase
	$(DOCKIT) check _site/sample.html _site/syntax.en.html _site/syntax.html $(SHOWCASE_HTMLS)
	$(NODE) scripts/check-site-links.ts _site

smoke-installed: package ## Pack the npm tarball (from packages/cli/dist/), install it into a fresh prefix, run its dockit outside the checkout (DIST_DIR=dist keeps it)
	$(NODE) scripts/smoke-installed.ts $(if $(DIST_DIR),--dist-dir $(DIST_DIR))

release: ## Prepare release commit and annotated tag (usage: make release V=1.0.0)
	@if [ -z "$(V)" ]; then echo "usage: make release V=x.y.z" >&2; exit 1; fi
	$(NODE) scripts/release.ts "$(V)"

check-release-tag: ## Verify the manifests say V and HEAD is on origin/main (usage: make check-release-tag V=x.y.z)
	@if [ -z "$(V)" ]; then echo "usage: make check-release-tag V=x.y.z" >&2; exit 1; fi
	$(NODE) scripts/release.ts "$(V)" --check-tag

promote-stable: ## Fast-forward origin's stable branch (the plugin marketplace's ref) to tag vV after publishing it (usage: make promote-stable V=x.y.z)
	@if [ -z "$(V)" ]; then echo "usage: make promote-stable V=x.y.z" >&2; exit 1; fi
	$(NODE) scripts/release.ts "$(V)" --promote-stable

ci-plan: ## Print which OSes CI lints Rust on for this change (rust_os=[...]; writes GITHUB_OUTPUT in CI)
	$(NODE) scripts/ci-plan.ts
