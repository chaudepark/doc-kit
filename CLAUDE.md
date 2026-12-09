# doc-kit

Run `make help` to see available build, lint, and test targets. Run `make ci` before finishing changes.

Run `make setup` once. Change behaviour test-first (RED → GREEN); the hooks enforce it and `make ci` runs before every push. Pure refactors: `touch "$(git rev-parse --git-path tdd-refactor)"` first. See CONTRIBUTING.md, Local gates and Test-first (TDD).

Keep Python CLI (`skills/doc-kit/scripts/dockit`) and Studio JS (`studio/js/compiler.js`) behavior in parity when changing Markdown, HTML, Confluence syntax, or sanitization.
