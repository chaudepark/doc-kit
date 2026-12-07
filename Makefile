.PHONY: setup fmt lint lint-py lint-rust lint-commit test test-py test-rust test-formats build check-drift site ci studio app panes

RUFF_VERSION := 0.17.6
STUDIO_SRCS := $(wildcard studio/index.html studio/js/*.js studio/styles/*.css) src/kit.css skills/doc-kit/kit.css skills/doc-kit/scripts/dockit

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
	python3 skills/doc-kit/scripts/dockit playground -o $@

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
		python3 .githooks/commit-msg --message "$$(git log -1 --pretty=%B)"; \
	else \
		echo "(skip) not a git worktree — commit-msg lint skipped"; \
	fi

lint: lint-rust lint-py lint-commit

test-rust:
	cargo test -p dockit-core

test-py:
	python3 tests/test.py
	python3 tests/test_formats.py
	python3 tools/dev/msg_test.py

test: test-rust test-py

test-formats:
	python3 tests/test_formats.py

build:
	python3 skills/doc-kit/scripts/dockit minify
	python3 skills/doc-kit/scripts/dockit playground -o desktop/dist/index.html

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
	mkdir -p _site/showcase
	python3 skills/doc-kit/scripts/dockit build src/sample.md -o _site/index.html
	python3 skills/doc-kit/scripts/dockit build docs/syntax.en.md -o _site/syntax.en.html
	python3 skills/doc-kit/scripts/dockit build docs/syntax.md -o _site/syntax.html
	python3 skills/doc-kit/scripts/dockit playground -o _site/playground.html
	python3 skills/doc-kit/scripts/dockit build showcase/index.md showcase/ipod-classic.md showcase/git-rebase.md showcase/dashi-miso-soup.md -o _site/showcase
	python3 skills/doc-kit/scripts/dockit check _site/index.html _site/syntax.en.html _site/syntax.html _site/showcase/index.html _site/showcase/ipod-classic.html _site/showcase/git-rebase.html _site/showcase/dashi-miso-soup.html

ci: lint test check-drift site

studio: desktop/dist/index.html
	cargo run -p doc-kit-studio

app: desktop/dist/index.html
	cargo build --release -p doc-kit-studio
	python3 desktop/scripts/bundle-macos-app.py

panes:
	./tools/dev/dockit-dev
