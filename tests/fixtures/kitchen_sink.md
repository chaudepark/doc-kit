---
badge: Multi-Format Fixture
lead: HTML・PDF・Confluence の全出力形式を一括検証するためのフル機能テスト文書です。
toc: true
---

# 全形式レンダリング検証ドキュメント

:::tldr このテストで検証する要点（3行まとめ）
- **HTML 出力** --- 自己完結 HTML・WCAG AA・全ディレクティブ・XSS 対策を検証します。
- **Confluence 出力** --- 厳格な XHTML パース（XML 妥当性）とネイティブマクロ変換を検証します。
- **PDF 出力** --- 印刷用レイアウトと有効な PDF バイナリ生成を検証します。
:::

## フロー図・たとえ話・コールアウト

:::flow 変換パイプライン
Markdown入力 (UTF-8 & 特殊記号) -> *doc-kit* (約 3ms) -> HTML / PDF / Confluence
:::

:::analogy たとえるなら「自動品質検査ライン」
出荷前に全フォーマットを自動テストすることで、実機テストの手間を最小限にします。
:::

:::info 補足情報
URL の特殊文字（[検索リンク](https://example.com/search?a=1&b=2)）や [危険リンク](javascript:alert(1)) の無害化も確認します。
:::

:::warn 注意事項
特殊記号 `<tag>` & `"quote"` を含む文章でも XML パースが壊れないこと。
:::

:::ok ベストプラクティス
{漢字|かんじ} のルビ、==ハイライト==、[[⌘]] [[S]]、[ステータス]{.badge}、[単発ヒント]{tip="A & B の補足"} を網羅します。
:::

## チェックリスト・手順・表

:::steps
1. **Markdown を書く** --- 1 つのソースから全形式へ展開します。
2. **自動テストを実行する** --- `make test-formats` で全形式を一括検証します。
:::

- [x] HTML レンダリング検証
- [ ] Confluence 貼り付け実機確認

| 形式 | コマンド | 用途 | ステータス |
| --- | --- | --- | --- |
| HTML | `dockit build` | 単一オフライン HTML 配布（社内共有やブラウザ閲覧向け） | 完了 |
| Confluence | `dockit export --to confluence` | Atlassian Confluence Storage Format 貼り付け | 完了 |
| PDF | `dockit pdf` | 印刷・顧客配布用 PDF レポート生成 | 完了 |

## 詳細コード・比較・用語集

:::ba 従来 | doc-kit
手作業で各ツールへコピペして崩れを直す。

---

1 つの Markdown から HTML / PDF / Confluence へ自動変換。
:::

:::deep CDATA エスケープを含むコード例
```xml
<example attr="a &amp; b">CDATA end marker: ]]> must stay valid XML</example>
```
:::

:::details 折りたたみ補足
> 引用ブロックと水平線も厳格な XHTML (`<hr />`) で出力されます。

---
:::

## 用語集

:::glossary
- WCAG AA: コントラスト比 4.5:1 以上を求める国際アクセシビリティ基準。
- Storage Format | ストレージ形式: Atlassian Confluence が内部保存・インポートに使用する XHTML ベースの書式。
:::
