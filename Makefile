.PHONY: setup fmt lint lint-py lint-rust lint-commit test test-py test-rust test-formats build check-drift site ci studio app release panes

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

setup:
	chmod +x .githooks/pre-commit .githooks/commit-msg
	git config core.hooksPath .githooks
	@echo "✓ Git hooks enabled (.githooks/pre-commit + .githooks/commit-msg)"

fmt:
	cargo fmt --all
	$(call run_ruff,format)

lint-py:
	$(call run_ruff,check)
	$(call run_ruff,format --check)

lint-rust: desktop/dist/index.html
	cargo fmt --all -- --check
	cargo clippy --workspace --all-targets -- -D warnings

lint-commit:
	@if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then \
		$(PYTHON) .githooks/commit-msg --message "$$(git log -1 --pretty=%B)"; \
	else \
		echo "(skip) not a git worktree — commit-msg lint skipped"; \
	fi

lint: lint-rust lint-py lint-commit

test-rust:
	cargo test -p dockit-core

test-py:
	$(PYTHON) tests/test.py
	$(PYTHON) tests/test_formats.py
	$(PYTHON) tools/dev/msg_test.py

test: test-rust test-py

test-formats:
	$(PYTHON) tests/test_formats.py

build:
	$(PYTHON) skills/doc-kit/scripts/dockit minify
	$(PYTHON) skills/doc-kit/scripts/dockit playground -o desktop/dist/index.html

check-drift:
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

site:
	$(PYTHON) -c 'import shutil; shutil.rmtree("_site", ignore_errors=True)'
	mkdir -p _site/showcase
	$(PYTHON) skills/doc-kit/scripts/dockit build src/sample.md -o _site/index.html
	$(PYTHON) skills/doc-kit/scripts/dockit build docs/syntax.en.md -o _site/syntax.en.html
	$(PYTHON) skills/doc-kit/scripts/dockit build docs/syntax.md -o _site/syntax.html
	$(PYTHON) skills/doc-kit/scripts/dockit playground -o _site/playground.html
	$(PYTHON) skills/doc-kit/scripts/dockit build $(SHOWCASE_SRCS) -o _site/showcase
	$(PYTHON) skills/doc-kit/scripts/dockit check _site/index.html _site/syntax.en.html _site/syntax.html $(SHOWCASE_HTMLS)

ci: lint test check-drift site

studio: desktop/dist/index.html
	cargo run -p doc-kit-studio

app: desktop/dist/index.html
	cargo build --release -p doc-kit-studio --features tauri/custom-protocol
	$(PYTHON) desktop/scripts/bundle-macos-app.py

release:
	@if [ -z "$(V)" ]; then echo "usage: make release V=x.y.z" >&2; exit 1; fi
	$(PYTHON) scripts/release.py "$(V)"

panes:
	./tools/dev/dockit-dev
