import fs from 'node:fs';
import { tellWritten, uiLang } from './interactive.js';
import { absolutePath, baseName, parentOf, pyPath, suffixOf, withName } from './paths.js';
import { freePath } from './files.js';
import { MD_EXTS } from './html.js';

const TEMPLATE_JA = `---
badge: v1.0
lead: このドキュメントで伝えたい結論を 1〜2 文で書きます。
toc: auto
---

# ドキュメントのタイトル

:::tldr このページでわかること（3行まとめ）
- **結論 1** --- 最初に要点を示すと読む負荷が下がります。
- **結論 2** --- 専門用語は末尾の \`:::glossary\` に書くと \`?\` バルーンが自動で付きます。
- **結論 3** --- 細かい仕様は \`:::deep\` に入れると \`かんたん / くわしく\` で切り替えられます。
:::

## はじめに

:::analogy たとえるなら「地図つきのガイドブック」
全体像を先に見せてから細部に入ると、読み手は迷わずに進めます。
:::

:::steps
1. **手順 1** --- まず行う操作を短く書きます。
2. **手順 2** --- 次のステップを書きます（例：[[⌘]] [[S]] で保存）。
:::

:::deep くわしい仕様・技術詳細
ここは「かんたん」モードでは 1 行に折りたたまれます。
:::

## 用語集

:::glossary
- 用語例: 専門知識がない人にも伝わるやさしい説明を 1〜2 文で書きます。
:::
`;

const TEMPLATE_EN = `---
badge: v1.0
lead: State the main takeaway in one or two crisp sentences right under the title.
toc: auto
---

# Document Title

:::tldr Key takeaways
- **Lead with the answer** --- readers decide in seconds whether this page helps them.
- **Zero-memory jargon** --- define terms once in \`:::glossary\` to auto-attach \`?\` speech balloons.
- **Layered depth** --- wrap specs in \`:::deep\` to enable the \`Simple | Full\` toggle.
:::

## Getting Started

:::analogy Think of it like a map before a hike
Showing the route first makes every detail along the trail effortless to follow.
:::

:::steps
1. **Write clean Markdown** --- use plain headings, lists, tables, and \`:::directives\`.
2. **Preview live** --- run \`dockit preview\` and press [[⌘]] [[S]] to see instant updates.
:::

:::deep Technical details
In \`Simple\` mode this block folds into a clean one-line bar; readers can still peek anytime.
:::

## Glossary

:::glossary
- Progressive Disclosure: Revealing complex details only when the reader asks for them, keeping the main flow calm and scannable.
:::
`;

function writeFileThatMustNotExistYet(file, text) {
  try {
    fs.writeFileSync(file, text, { encoding: 'utf-8', flag: 'wx' });
    return true;
  } catch (error) {
    if (error.code === 'EEXIST') return false;
    throw error;
  }
}

function writeToFirstFreePath(file, text) {
  for (;;) {
    const free = freePath(file);
    if (writeFileThatMustNotExistYet(free, text)) return free;
  }
}

export function cmdNew(args) {
  const named = pyPath(args.name || 'doc.md');
  const out = MD_EXTS.includes(suffixOf(named).toLowerCase()) ? named : withName(named, baseName(named) + '.md');
  const template = uiLang() === 'ja' ? TEMPLATE_JA : TEMPLATE_EN;
  fs.mkdirSync(parentOf(out), { recursive: true });
  const written = writeToFirstFreePath(out, template);
  tellWritten(`created ${written} — preview it while you edit: dockit preview ${written}`, written, Buffer.byteLength(template, 'utf-8'));
  return 0;
}
