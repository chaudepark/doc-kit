.PHONY: setup fmt lint test test-formats build studio app panes

setup:
	chmod +x .githooks/pre-commit .githooks/commit-msg
	git config core.hooksPath .githooks
	@echo "✓ Git hooks enabled (.githooks/pre-commit + .githooks/commit-msg)"

fmt:
	cargo fmt --all
	@if command -v ruff >/dev/null 2>&1; then ruff format tests/test.py tests/test_formats.py skills/doc-kit/__init__.py tools/dev/msg.py tools/dev/msg_test.py .claude/hooks/deny-polling-wait.py; fi

lint:
	cargo fmt --all -- --check
	cargo clippy --workspace --all-targets -- -D warnings
	@if command -v ruff >/dev/null 2>&1; then ruff check skills/doc-kit/scripts/dockit tests/test.py tests/test_formats.py skills/doc-kit/__init__.py .githooks/commit-msg tools/dev/msg.py tools/dev/msg_test.py .claude/hooks/deny-polling-wait.py; else echo "(skip) ruff not installed — CI runs ruff check"; fi
	python3 .githooks/commit-msg --message "$$(git log -1 --pretty=%B)"

test:
	cargo test -p dockit-core
	python3 tests/test.py
	python3 tests/test_formats.py
	python3 tools/dev/msg_test.py

test-formats:
	python3 tests/test_formats.py

build:
	python3 skills/doc-kit/scripts/dockit minify
	python3 skills/doc-kit/scripts/dockit build src/sample.md -o skills/doc-kit/sample.html
	python3 skills/doc-kit/scripts/dockit playground -o docs/playground.html
	python3 skills/doc-kit/scripts/dockit playground -o desktop/dist/index.html

studio:
	python3 skills/doc-kit/scripts/dockit playground -o desktop/dist/index.html
	cargo run -p doc-kit-studio

app:
	python3 skills/doc-kit/scripts/dockit playground -o desktop/dist/index.html
	cargo build --release -p doc-kit-studio
	python3 desktop/scripts/bundle-macos-app.py

panes:
	./tools/dev/dockit-dev
