.PHONY: help setup fmt lint lint-py lint-rust lint-commit test test-py test-rust test-formats build check-drift site ci studio app release panes

PYTHON ?= python3
RUFF_VERSION := 0.17.6
STUDIO_SRCS := $(wildcard studio/index.html studio/js/*.js studio/styles/*.css) src/kit.css skills/doc-kit/kit.css skills/doc-kit/scripts/dockit
SHOWCASE_SRCS := showcase/index.md $(sort $(filter-out showcase/index.md,$(wildcard showcase/*.md)))
SHOWCASE_HTMLS := $(patsubst showcase/%.md,_site/showcase/%.html,$(SHOWCASE_SRCS))

define run_ruff
	@if command -v ruff >/dev/null 2>&1 && [ "$$(ruff --version)" = "ruff $(RUFF_VERSION)" ]; then \
		ruff $(1); \
	elif command -v uvx >/dev/null 2>&1; then \
		uvx ruff@$(RUFF_VERSION) $(1); \
	elif command -v ruff >/dev/null 2>&1; then \
		echo "error: expected ruff $(RUFF_VERSION), found $$(ruff --version). Install uv (for uvx ruff@$(RUFF_VERSION)) or ruff==$(RUFF_VERSION)." >&2; \
		exit 1; \
	else \
		echo "error: ruff $(RUFF_VERSION) (or uvx) is required. Install uv (https://docs.astral.sh/uv/) or ruff==$(RUFF_VERSION)." >&2; \
		exit 1; \
	fi
endef

desktop/dist/index.html: $(STUDIO_SRCS)
	$(PYTHON) skills/doc-kit/scripts/dockit playground -o $@

help: ## Show available targets and descriptions
	@awk 'BEGIN {FS = ":.*?## "} /^[a-zA-Z0-9_-]+:.*?## / {printf "  %-16s %s\n", $$1, $$2}' $(MAKEFILE_LIST)

setup: ## Enable local pre-commit and commit-msg Git hooks
	chmod +x .githooks/pre-commit .githooks/commit-msg
	git config core.hooksPath .githooks
	@echo "✓ Git hooks enabled (.githooks/pre-commit + .githooks/commit-msg)"

fmt: ## Format Rust workspace (rustfmt) and Python files (ruff 0.17.6)
	cargo fmt --all
	$(call run_ruff,format)

lint-py: ## Run pinned ruff check and format --check across all Python files
	$(call run_ruff,check)
	$(call run_ruff,format --check)

# Checks normal+build trees across all 4 shipping desktop targets (plus host via CI matrix)
lint-rust: desktop/dist/index.html ## Run rustfmt --check, clippy -D warnings, and desktop air-gap crate check
	cargo fmt --all -- --check
	cargo clippy --workspace --all-targets -- -D warnings
	@$(PYTHON) -c 'import subprocess, sys; banned = {"socket2", "mio", "rustls", "native-tls", "openssl", "openssl-sys", "schannel", "h2", "httparse", "curl", "curl-sys", "hyper", "reqwest", "ureq", "tauri-plugin-http", "tauri-plugin-updater", "tauri-plugin-shell"}; targets = ("aarch64-apple-darwin", "x86_64-apple-darwin", "x86_64-unknown-linux-gnu", "x86_64-pc-windows-msvc"); hits = []; [hits.append(f"{t}:{parts[0]}") if parts[0] in banned else (hits.append(f"{t}:tokio[net]") if parts[0] == "tokio" and len(parts) >= 3 and "net" in parts[-1].split(",") else None) for t in targets for line in subprocess.check_output(["cargo", "tree", "-p", "doc-kit-studio", "-e", "normal,build", "--target", t, "-f", "{p} {f}", "--prefix", "none"], text=True).splitlines() for parts in [line.split()] if parts]; sys.exit(f"error: forbidden network/TLS crate or tokio/net feature in desktop dependency tree: {sorted(set(hits))}") if hits else None'

lint-commit: ## Validate latest commit message against Conventional Commits
	@if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then \
		$(PYTHON) .githooks/commit-msg --message "$$(git log -1 --pretty=%B)"; \
	else \
		echo "(skip) not a git worktree — commit-msg lint skipped"; \
	fi

lint: lint-rust lint-py lint-commit ## Run all Rust, Python, and commit-message lints

test-rust: ## Run pure-Rust dockit-core unit tests
	cargo test -p dockit-core

test-py: ## Run Python WCAG/compiler/security, multi-format, and dev-messaging tests
	$(PYTHON) tests/test.py
	$(PYTHON) tests/test_formats.py
	$(PYTHON) tools/dev/msg_test.py

test: test-rust test-py ## Run all Rust and Python test suites

test-formats: ## Run multi-format HTML/Confluence/PDF/Studio runtime tests
	$(PYTHON) tests/test_formats.py

build: ## Rebuild minified kit.css and Studio bundle (desktop/dist/index.html)
	$(PYTHON) skills/doc-kit/scripts/dockit minify
	$(PYTHON) skills/doc-kit/scripts/dockit playground -o desktop/dist/index.html

check-drift: ## Verify make build leaves tracked kit.css unchanged and adds no untracked files
	@set -eu; \
	before=$$(git ls-files --others --exclude-standard | LC_ALL=C sort); \
	$(MAKE) build; \
	git diff --exit-code -- skills/doc-kit/kit.css || { echo "error: skills/doc-kit/kit.css drifted from src/kit.css — run make build and stage it" >&2; exit 1; }; \
	after=$$(git ls-files --others --exclude-standard | LC_ALL=C sort); \
	if [ "$$before" != "$$after" ]; then \
		echo "error: make build modified untracked files:" >&2; \
		printf '%s\n' "$$after" >&2; \
		exit 1; \
	fi

site: ## Build and WCAG-verify static GitHub Pages site into _site/
	$(PYTHON) -c 'import shutil; shutil.rmtree("_site", ignore_errors=True)'
	mkdir -p _site/showcase
	$(PYTHON) skills/doc-kit/scripts/dockit build src/sample.md -o _site/index.html
	$(PYTHON) skills/doc-kit/scripts/dockit build docs/syntax.en.md -o _site/syntax.en.html
	$(PYTHON) skills/doc-kit/scripts/dockit build docs/syntax.md -o _site/syntax.html
	$(PYTHON) skills/doc-kit/scripts/dockit playground -o _site/playground.html
	$(PYTHON) skills/doc-kit/scripts/dockit build $(SHOWCASE_SRCS) -o _site/showcase
	$(PYTHON) skills/doc-kit/scripts/dockit check _site/index.html _site/syntax.en.html _site/syntax.html $(SHOWCASE_HTMLS)

ci: lint test check-drift site ## Run full local CI suite (lint + test + check-drift + site)

studio: desktop/dist/index.html ## Build Studio frontend and launch Tauri desktop app in dev mode
	cargo run -p doc-kit-studio

app: desktop/dist/index.html ## Build and ad-hoc sign local macOS release .app bundle
	cargo build --release -p doc-kit-studio --features tauri/custom-protocol
	$(PYTHON) desktop/scripts/bundle-macos-app.py

release: ## Prepare release commit and annotated tag (usage: make release V=1.0.0)
	@if [ -z "$(V)" ]; then echo "usage: make release V=x.y.z" >&2; exit 1; fi
	$(PYTHON) scripts/release.py "$(V)"

panes: ## Start or attach to the 2-pane tmux workflow
	./tools/dev/dockit-dev
