.PHONY: help setup deps check-hooks fmt lint lint-comments lint-py lint-js lint-rust lint-rustfmt lint-commit test test-py test-rust test-node bench build check-drift site smoke-installed ci studio app release check-release-tag promote-stable ci-plan dockit

PYTHON ?= python3
NODE ?= node
DOCKIT := $(NODE) packages/cli/bin/dockit.js
STUDIO_SRCS := $(wildcard packages/cli/studio/index.html packages/cli/studio/js/*.js packages/cli/studio/js/manifest.json packages/cli/studio/styles/*.css packages/cli/assets/* packages/cli/cli/*.js packages/cli/bin/*.js) packages/cli/src/kit.css
WEB := apps/web
SHOWCASE_SRCS := $(WEB)/showcase/index.md $(sort $(filter-out $(WEB)/showcase/index.md,$(wildcard $(WEB)/showcase/*.md)))
SHOWCASE_HTMLS := $(patsubst $(WEB)/showcase/%.md,_site/showcase/%.html,$(SHOWCASE_SRCS))

UV_RUN := uv run --locked --only-group dev
OXLINT := node_modules/.bin/oxlint
COMMENT_SCOPE ?=
PY_FILES ?=
JS_FILES ?= packages/cli/studio/js packages/cli/assets packages/cli/cli packages/cli/bin tests/node

apps/desktop/dist/index.html: $(STUDIO_SRCS)
	$(DOCKIT) playground -o $@

help: ## Show available targets and descriptions
	@awk 'BEGIN {FS = ":.*?## "} /^[a-zA-Z0-9_-]+:.*?## / {printf "  %-18s %s\n", $$1, $$2}' $(MAKEFILE_LIST)

setup: deps ## Install the dev tools and enable the repository's Git hooks (pre-commit, commit-msg, post-commit, pre-push)
	chmod +x .githooks/*
	git config core.hooksPath .githooks
	@echo "✓ Git hooks enabled: $$(ls .githooks | tr '\n' ' ')"

deps: ## Install the dev tools the lockfiles pin (uv.lock, pnpm-lock.yaml)
	uv sync --locked --only-group dev
	pnpm install --frozen-lockfile

check-hooks: ## Verify the Git hooks are enabled (make setup); skipped in CI, whose clones run none
	@if [ -n "$${CI:-}" ]; then echo "(skip) CI: Git hooks are local"; exit 0; fi; \
	hp=$$(git config core.hooksPath || true); \
	if [ "$$hp" != ".githooks" ]; then echo "error: Git hooks are off (core.hooksPath='$$hp'); run make setup" >&2; exit 1; fi; \
	for h in .githooks/*; do [ -x "$$h" ] || { echo "error: $$h is not executable; run make setup" >&2; exit 1; }; done; \
	echo "✓ Git hooks enabled"

fmt: ## Format Rust workspace (rustfmt) and Python files (ruff)
	cargo fmt --all
	$(UV_RUN) ruff format

lint-comments: ## No comments but TODO and tool directives (uncomment, .uncomment.toml; COMMENT_SCOPE=--staged: the staged files)
	$(UV_RUN) uncomment --check $(COMMENT_SCOPE) .

lint-py: ## Run ruff check (flat code: pyproject.toml) and format --check (PY_FILES= narrows it)
	$(UV_RUN) ruff check $(PY_FILES)
	$(UV_RUN) ruff format --check $(PY_FILES)

$(OXLINT): package.json pnpm-lock.yaml
	pnpm install --frozen-lockfile
	@touch $@

lint-js: $(OXLINT) ## Syntax-check the Studio, page and CLI scripts and the skill launcher (node --check) and hold them flat (oxlint, .oxlintrc.json; JS_FILES= narrows it)
	@for f in packages/cli/studio/js/*.js packages/cli/assets/*.js packages/cli/cli/*.js packages/cli/bin/*.js skills/doc-kit/scripts/dockit tests/node/*.js; do node --check "$$f" || exit 1; done
	$(OXLINT) --deny-warnings $(JS_FILES)

lint-rust: apps/desktop/dist/index.html lint-rustfmt ## Run rustfmt --check, clippy -D warnings (flat code: Cargo.toml, clippy.toml), and desktop air-gap crate check
	cargo clippy --workspace --all-targets -- -D warnings
	$(PYTHON) scripts/check-airgap-deps.py

lint-rustfmt: ## Run rustfmt --check only (no build, no system libraries)
	cargo fmt --all -- --check

COMMIT_RANGE ?= $(shell git rev-parse -q --verify '@{upstream}' >/dev/null 2>&1 && echo '@{upstream}..HEAD' || echo HEAD)

lint-commit: ## Validate every commit message in COMMIT_RANGE against Conventional Commits
	@if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then \
		$(PYTHON) .githooks/commit-msg --range "$(COMMIT_RANGE)"; \
	else \
		echo "(skip) not a git worktree — commit-msg lint skipped"; \
	fi

lint: lint-rust lint-comments lint-py lint-js lint-commit ## Run all comment, Rust, Python, JS and commit-message lints

test-rust: ## Run pure-Rust dockit-core unit tests
	cargo test -p dockit-core

test-py: ## Run the Python tests of the repository tooling (hooks, release, CI, desktop contracts)
	$(PYTHON) tests/test.py

test-node: ## Run the compiler, CLI, Studio and server tests (node --test tests/node/), with the golden outcomes of every corpus document
	node --test tests/node/

NODE_LTS ?= 22 24

test-node-lts: ## Run the Node tests on the other supported LTS lines ($(NODE_LTS)) through mise; CI's own Node is the newest LTS
	@command -v mise >/dev/null || { echo "test-node-lts needs mise (https://mise.jdx.dev) to run Node $(NODE_LTS)"; exit 1; }
	@for v in $(NODE_LTS); do echo "== Node $$v"; mise exec node@$$v -- node --test --test-reporter=dot tests/node/*.test.js || { echo "Node $$v: tests failed; rerun: mise exec node@$$v -- node --test tests/node/*.test.js"; exit 1; }; done

test: test-rust test-py test-node ## Run all Rust, Python and Node test suites

bench: ## Time compileMd (median, p90) and dockit html on the bench inputs (tests/fixtures/bench/) and print them against their budgets
	$(NODE) tests/node/bench.js

dockit: ## Run the dockit CLI of this checkout (usage: make dockit ARGS="html guide.md")
	$(DOCKIT) $(ARGS)

build: ## Rebuild minified kit.css and Studio bundle (apps/desktop/dist/index.html), and copy the syntax guides into the npm package (packages/cli/docs/)
	$(DOCKIT) minify
	$(DOCKIT) playground -o apps/desktop/dist/index.html
	mkdir -p packages/cli/docs
	cp docs/syntax.en.md docs/syntax.md packages/cli/docs/

check-drift: ## Verify make build changes no file in the working tree (your own uncommitted changes are left alone)
	$(PYTHON) scripts/check-drift.py $(MAKE) --no-print-directory build

site: ## Build and WCAG-verify static GitHub Pages site into _site/
	$(PYTHON) -c 'import shutil; shutil.rmtree("_site", ignore_errors=True)'
	mkdir -p _site/showcase
	$(DOCKIT) html $(WEB)/index.md -o _site/index.html
	$(DOCKIT) html $(WEB)/index.ja.md -o _site/ja.html
	$(DOCKIT) html $(WEB)/sample.md -o _site/sample.html
	$(DOCKIT) html docs/syntax.en.md -o _site/syntax.en.html
	$(DOCKIT) html docs/syntax.md -o _site/syntax.html
	$(DOCKIT) playground -o _site/playground.html
	$(DOCKIT) html $(SHOWCASE_SRCS) -o _site/showcase
	$(DOCKIT) check _site/index.html _site/ja.html _site/sample.html _site/syntax.en.html _site/syntax.html $(SHOWCASE_HTMLS)
	$(PYTHON) scripts/check-site-links.py _site

smoke-installed: ## Pack the npm tarball, install it into a fresh prefix, run its dockit outside the checkout (DIST_DIR=dist keeps it)
	$(PYTHON) scripts/smoke-installed.py $(if $(DIST_DIR),--dist-dir $(DIST_DIR))

ci: check-hooks lint test test-node-lts check-drift site smoke-installed ## Run everything CI checks (hooks + lint + test + check-drift + site + smoke-installed), and the Node tests on every supported LTS; pre-push runs it

ci-plan: ## Print which OSes CI lints Rust on for this change (rust_os=[...]; writes GITHUB_OUTPUT in CI)
	$(PYTHON) scripts/ci-plan.py

studio: apps/desktop/dist/index.html ## Build Studio frontend and launch Tauri desktop app in dev mode
	cargo run -p doc-kit-studio

app: apps/desktop/dist/index.html ## Build and ad-hoc sign local macOS release .app bundle
	cargo build --release -p doc-kit-studio --features tauri/custom-protocol
	$(PYTHON) scripts/bundle-macos-app.py

release: ## Prepare release commit and annotated tag (usage: make release V=1.0.0)
	@if [ -z "$(V)" ]; then echo "usage: make release V=x.y.z" >&2; exit 1; fi
	$(PYTHON) scripts/release.py "$(V)"

promote-stable: ## Fast-forward origin's stable branch (the plugin marketplace's ref) to tag vV after publishing it (usage: make promote-stable V=x.y.z)
	@if [ -z "$(V)" ]; then echo "usage: make promote-stable V=x.y.z" >&2; exit 1; fi
	$(PYTHON) scripts/release.py "$(V)" --promote-stable

check-release-tag: ## Verify the manifests say V and HEAD is on origin/main (usage: make check-release-tag V=x.y.z)
	@if [ -z "$(V)" ]; then echo "usage: make check-release-tag V=x.y.z" >&2; exit 1; fi
	$(PYTHON) scripts/release.py "$(V)" --check-tag
