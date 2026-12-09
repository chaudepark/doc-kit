# doc-kit

Run `make help` to see available build, lint, and test targets. Run `make ci` before finishing changes.

Change behaviour test-first (RED → GREEN); the pre-commit hook stops an agent's commit of implementation without its test. Pure refactors: `touch .claude/tdd-refactor` first. See CONTRIBUTING.md, Test-first (TDD).

Keep Python CLI (`skills/doc-kit/scripts/dockit`) and Studio JS (`studio/js/compiler.js`) behavior in parity when changing Markdown, HTML, Confluence syntax, or sanitization.
