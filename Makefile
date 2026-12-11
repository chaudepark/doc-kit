.PHONY: help setup deps check-hooks fmt lint lint-comments lint-py lint-js lint-rust lint-rustfmt lint-commit test test-py test-py-floor test-rust test-node test-formats dockit-node build check-drift site smoke-installed ci studio app release check-release-tag promote-stable ci-plan

PYTHON ?= python3
PYTHON_FLOOR := 3.9
STUDIO_SRCS := $(wildcard doc_kit/studio/index.html doc_kit/studio/js/*.js doc_kit/studio/js/manifest.json doc_kit/studio/styles/*.css doc_kit/assets/* doc_kit/*.py) src/kit.css skills/doc-kit/scripts/dockit
SHOWCASE_SRCS := showcase/index.md $(sort $(filter-out showcase/index.md,$(wildcard showcase/*.md)))
SHOWCASE_HTMLS := $(patsubst showcase/%.md,_site/showcase/%.html,$(SHOWCASE_SRCS))

UV_RUN := uv run --locked --only-group dev --python '>=3.11'
OXLINT := node_modules/.bin/oxlint
COMMENT_SCOPE ?=
PY_FILES ?=
JS_FILES ?= doc_kit/studio/js doc_kit/assets doc_kit/cli doc_kit/bin tests/node

desktop/dist/index.html: $(STUDIO_SRCS)
	$(PYTHON) skills/doc-kit/scripts/dockit playground -o $@

help: ## Show available targets and descriptions
	@awk 'BEGIN {FS = ":.*?## "} /^[a-zA-Z0-9_-]+:.*?## / {printf "  %-18s %s\n", $$1, $$2}' $(MAKEFILE_LIST)

setup: deps ## Install the dev tools and enable the repository's Git hooks (pre-commit, commit-msg, post-commit, pre-push)
	chmod +x .githooks/*
	git config core.hooksPath .githooks
	@echo "✓ Git hooks enabled: $$(ls .githooks | tr '\n' ' ')"

deps: ## Install the dev tools the lockfiles pin (uv.lock, pnpm-lock.yaml)
	uv sync --locked --only-group dev --python '>=3.11'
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

lint-js: $(OXLINT) ## Syntax-check the Studio, page and Node CLI scripts (node --check) and hold them flat (oxlint, .oxlintrc.json; JS_FILES= narrows it)
	@for f in doc_kit/studio/js/*.js doc_kit/assets/*.js doc_kit/cli/*.js doc_kit/bin/*.js tests/node/*.js; do node --check "$$f" || exit 1; done
	$(OXLINT) --deny-warnings $(JS_FILES)

lint-rust: desktop/dist/index.html lint-rustfmt ## Run rustfmt --check, clippy -D warnings (flat code: Cargo.toml, clippy.toml), and desktop air-gap crate check
	cargo clippy --workspace --all-targets -- -D warnings
	$(PYTHON) desktop/scripts/check-airgap-deps.py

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

test-py: ## Run Python WCAG/compiler/security and multi-format test suites
	$(PYTHON) tests/test.py
	$(PYTHON) tests/test_formats.py

test-py-floor: ## Run the Python suites on the oldest supported Python (PYTHON_FLOOR, found by uv); skipped in CI
	@if [ -n "$${CI:-}" ]; then echo "(skip) CI: the floor Python runs locally"; exit 0; fi; \
	py=$$(uv python find $(PYTHON_FLOOR) 2>/dev/null) || { echo "error: Python $(PYTHON_FLOOR) not found; run: uv python install $(PYTHON_FLOOR)" >&2; exit 1; }; \
	case "$$($$py -c 'import sys; print("%d.%d" % sys.version_info[:2])')" in $(PYTHON_FLOOR)) ;; *) echo "error: $$py is not Python $(PYTHON_FLOOR)" >&2; exit 1;; esac; \
	echo "Python $(PYTHON_FLOOR): $$py"; \
	$$py tests/test.py && $$py tests/test_formats.py

test-node: ## Run the Node CLI tests (node --test tests/node/), including its parity with the Python CLI on every tracked document
	PYTHON=$(PYTHON) node --test tests/node/

test: test-rust test-py test-node ## Run all Rust, Python and Node test suites

dockit-node: ## Run the Node dockit CLI beside the Python one (usage: make dockit-node ARGS="html guide.md")
	node doc_kit/bin/dockit.js $(ARGS)

test-formats: ## Run multi-format HTML/PDF/Studio runtime tests
	$(PYTHON) tests/test_formats.py

build: ## Rebuild minified kit.css and Studio bundle (desktop/dist/index.html)
	$(PYTHON) skills/doc-kit/scripts/dockit minify
	$(PYTHON) skills/doc-kit/scripts/dockit playground -o desktop/dist/index.html

check-drift: ## Verify make build changes no file in the working tree (your own uncommitted changes are left alone)
	$(PYTHON) scripts/check-drift.py $(MAKE) --no-print-directory build

site: ## Build and WCAG-verify static GitHub Pages site into _site/
	$(PYTHON) -c 'import shutil; shutil.rmtree("_site", ignore_errors=True)'
	mkdir -p _site/showcase
	$(PYTHON) skills/doc-kit/scripts/dockit html src/sample.md -o _site/index.html
	$(PYTHON) skills/doc-kit/scripts/dockit html docs/syntax.en.md -o _site/syntax.en.html
	$(PYTHON) skills/doc-kit/scripts/dockit html docs/syntax.md -o _site/syntax.html
	$(PYTHON) skills/doc-kit/scripts/dockit playground -o _site/playground.html
	$(PYTHON) skills/doc-kit/scripts/dockit html $(SHOWCASE_SRCS) -o _site/showcase
	$(PYTHON) skills/doc-kit/scripts/dockit check _site/index.html _site/syntax.en.html _site/syntax.html $(SHOWCASE_HTMLS)
	$(PYTHON) scripts/check-site-links.py _site

smoke-installed: ## Build the sdist and wheel, install the wheel in a fresh venv, run its dockit outside the checkout (DIST_DIR=dist keeps them)
	$(PYTHON) scripts/smoke-installed.py $(if $(DIST_DIR),--dist-dir $(DIST_DIR))

ci: check-hooks lint test test-py-floor check-drift site smoke-installed ## Run everything CI checks (hooks + lint + test + check-drift + site + smoke-installed); pre-push runs it

ci-plan: ## Print which OSes CI lints Rust on for this change (rust_os=[...]; writes GITHUB_OUTPUT in CI)
	$(PYTHON) scripts/ci-plan.py

studio: desktop/dist/index.html ## Build Studio frontend and launch Tauri desktop app in dev mode
	cargo run -p doc-kit-studio

app: desktop/dist/index.html ## Build and ad-hoc sign local macOS release .app bundle
	cargo build --release -p doc-kit-studio --features tauri/custom-protocol
	$(PYTHON) desktop/scripts/bundle-macos-app.py

release: ## Prepare release commit and annotated tag (usage: make release V=1.0.0)
	@if [ -z "$(V)" ]; then echo "usage: make release V=x.y.z" >&2; exit 1; fi
	$(PYTHON) scripts/release.py "$(V)"

promote-stable: ## Fast-forward origin's stable branch (the plugin marketplace's ref) to tag vV after publishing it (usage: make promote-stable V=x.y.z)
	@if [ -z "$(V)" ]; then echo "usage: make promote-stable V=x.y.z" >&2; exit 1; fi
	$(PYTHON) scripts/release.py "$(V)" --promote-stable

check-release-tag: ## Verify the manifests say V and HEAD is on origin/main (usage: make check-release-tag V=x.y.z)
	@if [ -z "$(V)" ]; then echo "usage: make check-release-tag V=x.y.z" >&2; exit 1; fi
	$(PYTHON) scripts/release.py "$(V)" --check-tag
