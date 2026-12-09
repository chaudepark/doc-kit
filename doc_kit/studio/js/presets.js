// Starter document templates
const PRESETS = {
  ja: `---
badge: doc-kit Studio
lead: 左側で Markdown を書くと、右側に WCAG AA 準拠の自己完結 HTML がリアルタイム描画されます。⌘K コマンドパレット・行頭 / 挿入・⌘Z 元に戻すを標準装備。
toc: true
---

# はじめての doc-kit Studio

:::tldr このページの要点（3行まとめ）
- **記法を覚えなくてOK** --- 行頭で \`/\` を打つか、上部ツールバー・\`⌘K\` からブロックをすぐ挿入できます。
- **間違えても安心** --- テンプレート切替や挿入ボタンを押しても、\`⌘Z\` / \`⌘⇧Z\` ですぐ元に戻せます。
- **どこへでも出力** --- ローカル \`.md\` 保存に加え、単一 HTML・PDF・Confluence 形式へワンクリック変換できます。
:::

## しくみ（自動 SVG フロー）

:::flow 執筆から共有までの流れ
Markdown執筆 (行頭 / で挿入) -> *doc-kit Studio* (約 3ms) -> HTML / PDF / Confluence
:::

:::analogy たとえるなら「万能な組版スタジオ」
文章の中身を書くだけで、デザイナー・校正者・Web エンジニアの仕事を数ミリ秒で肩代わりしてくれます。
:::

## 公開前チェックリスト

- [x] 冒頭に \`lead\` または \`:::tldr\` を置いた
- [ ] 専門用語を \`:::glossary\` に登録した
- [ ] 細かい仕様を \`:::deep\` で囲んだ

:::deep くわしい仕様（かんたん切替で折りたたまれます）
右上の **かんたん** を押すとこのブロックが 1 行に収まり、初見の読み手の負担を減らせます。専門用語の WCAG AA や Optical Alignment にも \`?\` バルーンが付いています。
:::

## 用語集

:::glossary
- WCAG AA: 通常テキストで 4.5:1 以上のコントラスト比を求めるアクセシビリティ基準。
- Optical Alignment | 光学揃え: 数学的な座標ではなく、人間の目の見え方に合わせて微調整する配置手法。
:::
`,
  en: `---
badge: doc-kit Studio
lead: Write clean Markdown on the left to preview a live, WCAG AA verified page on the right — with / slash blocks, ⌘K command palette, full Undo/Redo, PDF, and Confluence export.
toc: true
---

# Welcome to doc-kit Studio

:::tldr Key takeaways
- **Zero syntax memorization** --- type \`/\` on any line or press [[⌘]] [[K]] to insert blocks.
- **Safe experimentation** --- every toolbar action, template, and import is reversible with [[⌘]] [[Z]].
- **Export everywhere** --- standalone offline HTML, executive PDF, or Atlassian Confluence macros.
:::

## How It Works

:::flow One source, every format
Write Markdown -> *doc-kit Studio* (~3ms) -> HTML / PDF / Confluence
:::

## Launch Checklist

- [x] Write a 1-sentence executive \`lead\`
- [ ] Add domain terms to \`:::glossary\`
- [ ] Wrap deep specs in \`:::deep\`

:::deep Technical internals
Toggle **Simple** in the top-right bar to fold technical blocks into a one-line bar. Notice how WCAG AA gets an automatic \`?\` balloon!
:::

## Glossary

:::glossary
- WCAG AA: International accessibility standard requiring at least 4.5:1 contrast for body text.
:::
`,
  runbook: `---
badge: Runbook
lead: 障害発生時の初動対応マニュアル。チェックリストで実施状況を管理しながら進められます。
toc: true
---

# 本番アラート初動対応チェックリスト

:::tldr 最初にやること（5分以内）
- **影響範囲の確認** --- ダッシュボードでエラー率と影響ユーザー数を確認します。
- **一次連絡** --- 5 分以内にインシデントチャンネルへ第一報を共有します。
- **切り戻し優先** --- 直近デプロイが疑わしい場合は調査より先にロールバックします。
:::

## 対応フロー

:::flow 初動対応の流れ
アラート検知 -> 影響確認 (3分) -> *一次連絡* -> ロールバック / 恒久対応
:::

## 実施チェックリスト

- [ ] 監視ダッシュボードで 5xx エラー率を確認した
- [ ] インシデントチャンネルに担当者と発生時刻を宣言した
- [ ] 直近 1 時間のデプロイ履歴を確認した
- [ ] 復旧確認後、ポストモーテムの作成チケットを切った

:::warn やってはいけないこと
原因が未確定のまま本番データベースへ直接 UPDATE / DELETE を流さないでください。
:::

:::deep ロールバック実行コマンド
\`\`\`sh
kubectl rollout undo deployment/api-server
kubectl rollout status deployment/api-server
\`\`\`
:::

## 用語集

:::glossary
- ポストモーテム: 障害後に「人を責めず、仕組みを改善する」目的で書く振り返り記録。
:::
`,
  blank: `---
badge: Draft
lead: このドキュメントで伝えたい結論を 1〜2 文で書きます。
toc: auto
---

# 新しいドキュメント

:::tldr 3行まとめ
- **要点 1** --- 最初に結論を書きます。
- **要点 2** --- 必要な手順や比較を整理します。
:::

## はじめに

行頭で \`/\` を入力するとブロックメニューが開きます。
`,
};
