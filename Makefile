.PHONY: setup fmt lint test build studio

setup:
	chmod +x .githooks/pre-commit .githooks/commit-msg
	git config core.hooksPath .githooks
	@echo "✓ Git hooks enabled (.githooks/pre-commit + .githooks/commit-msg)"

fmt:
	cargo fmt --manifest-path desktop/src-tauri/Cargo.toml
	@if command -v ruff >/dev/null 2>&1; then ruff format tests/test.py skills/doc-kit/__init__.py; fi

lint:
	cargo fmt --manifest-path desktop/src-tauri/Cargo.toml -- --check
	cargo clippy --manifest-path desktop/src-tauri/Cargo.toml --all-targets -- -D warnings
	@if command -v ruff >/dev/null 2>&1; then ruff check skills/doc-kit/scripts/dockit tests/test.py skills/doc-kit/__init__.py; else echo "(skip) ruff not installed — CI runs ruff check"; fi
	python3 .githooks/commit-msg --message "$$(git log -1 --pretty=%B)"

test:
	python3 tests/test.py

build:
	python3 skills/doc-kit/scripts/dockit minify
	python3 skills/doc-kit/scripts/dockit build src/sample.md -o skills/doc-kit/sample.html
	python3 skills/doc-kit/scripts/dockit playground -o docs/playground.html
	python3 skills/doc-kit/scripts/dockit playground -o desktop/dist/index.html

studio:
	python3 skills/doc-kit/scripts/dockit playground -o desktop/dist/index.html
	cargo run --manifest-path desktop/src-tauri/Cargo.toml
