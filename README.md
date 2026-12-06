# doc-kit v2

English | [日本語](README.ja.md)

Zero-dependency Markdown-to-HTML document generator built for speed (**~3ms/page**) and minimal cognitive load (Python 3.9+ stdlib only — no `node_modules`).

## Highlights

- **Calm, Accessible Design**: Neutral dark-gray base (+ optional low-glare light mode), action-only accent color, and mathematical **WCAG AA (≥ 4.5:1)** checks on every build.
- **Typographic & Spatial Rhythm**: 4/8px relative spacing (`≥ 2lh` section breaks), optical alignment, concentric radii, and `150ms ease-out` micro-interactions.
- **Universal Readability**: Auto `?` speech-balloons via `:::glossary`, `{ruby|furigana}`, `:::tldr`, `:::analogy`, `:::deep` (`Simple | Full` toggle), `A/A+/A++` scaling, and zero-network Web Speech read-aloud.

## Usage

```sh
# Build standalone HTML (includes WCAG AA & integrity checks)
python3 skills/doc-kit/scripts/dockit build src/sample.md -o skills/doc-kit/sample.html

# Live-reload dev server
python3 skills/doc-kit/scripts/dockit dev src/sample.md

# Test & benchmark
python3 tests/test.py
python3 skills/doc-kit/scripts/dockit bench src/sample.md
```

## Docs & Examples

- **Authoring & UI Syntax Guide (with screenshots)**: [docs/syntax.md](docs/syntax.md) (HTML: `docs/syntax.html`)
- **Component Showcase HTML**: `skills/doc-kit/sample.html`
- **Multi-Genre Showcase**: `showcase/dist/index.html`

## License

[MIT](LICENSE)
