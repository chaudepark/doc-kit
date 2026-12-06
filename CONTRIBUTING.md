# Contributing to doc-kit

Contributions are warmly welcome — whether it is a typography refinement, an accessibility improvement, a directive enhancement, or a new showcase example.

## Design Guardrails

Before changing `src/kit.css` or `skills/doc-kit/scripts/dockit`, keep these principles intact:

1. **Zero external dependencies** — Python 3.9+ standard library only; no `node_modules` or CSS frameworks.
2. **WCAG AA (≥ 4.5:1) mathematically verified** — every text/surface token on both dark and light themes must pass `dockit minify`.
3. **Neutral surfaces + action-only accent** — accent colors belong strictly to interactive UI elements.
4. **4px / 8px relative spacing & optical alignment** — keep all spacing tokens as multiples of `0.25rem` (`4px`).

## Local Workflow

```sh
# 1. Edit src/kit.css or skills/doc-kit/scripts/dockit
# 2. Rebuild minified CSS and sample HTML
python3 skills/doc-kit/scripts/dockit minify
python3 skills/doc-kit/scripts/dockit build src/sample.md -o skills/doc-kit/sample.html

# 3. Run the full test suite (< 1s)
python3 tests/test.py
```

Open a pull request with a brief summary (and a before/after screenshot if you changed visuals).
