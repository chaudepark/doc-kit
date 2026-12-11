---
badge: Engineering Guide
lead: 「merge と rebase、結局どっちを使えばいいの？」を 3 分で解決する実践ガイド。履歴の形の違いを図で見比べ、チーム開発で事故を起こさない安全なルールだけをまとめました。
toc: true
---

# Git merge と rebase の使い分けガイド

:::tldr このページでわかること（3行まとめ）
- **基本ルールは 1 つ** --- ==共有済みのブランチは `merge`、自分だけの作業ブランチ整理は `rebase`== です。
- **見た目の違い** --- `merge` は合流の事実をそのまま残し、`rebase` は履歴を 1 本の直線に並べ替えます。
- **絶対の禁忌** --- 他の人がすでに pull したコミットを `rebase` して強制プッシュしてはいけません。
:::

## ひと目でわかる違い（Before → After）

`main` が先に進んだ状態で、自分の作業ブランチ `feature` に最新変更を取り込む場面を比べます。

:::analogy たとえるなら「川の合流」と「積み木の載せ替え」
- **merge（川の合流）**: 2 本の川がそのまま 1 つに合流するイメージ。いつ分岐していつ合流したか、歴史がそのまま残ります。
- **rebase（積み木の載せ替え）**: 自分が積んだ積み木をそっと持ち上げ、`main` の一番新しい土台の上へ載せ替えるイメージ。1 本のまっすぐな塔になります。
:::

:::ba git merge main（合流コミットを作る） | git rebase main（直線に並べ替える）
<svg viewBox="0 0 240 90" role="img" aria-label="merge の履歴グラフ: 分岐した枝が合流コミット M で結ばれる">
  <rect class="dk-svg-bg" width="240" height="90" rx="6"/>
  <line x1="24" y1="28" x2="210" y2="28" stroke="#939aa8" stroke-width="2"/>
  <path d="M74 28 C94 28, 94 62, 114 62 L154 62 C174 62, 174 28, 194 28" fill="none" stroke="#6eb4ff" stroke-width="2"/>
  <circle cx="34" cy="28" r="6" fill="#939aa8"/>
  <circle cx="74" cy="28" r="6" fill="#939aa8"/>
  <circle cx="134" cy="28" r="6" fill="#939aa8"/>
  <circle cx="114" cy="62" r="6" fill="#6eb4ff"/>
  <circle cx="154" cy="62" r="6" fill="#6eb4ff"/>
  <circle cx="194" cy="28" r="7" fill="#7bd8a4"/>
  <text x="194" y="16" text-anchor="middle" fill="#7bd8a4" font-size="9" font-family="sans-serif" font-weight="700">M</text>
</svg>

過去の コミット を一切書き換えないため安全。ただし枝分かれが増える。

---

<svg viewBox="0 0 240 90" role="img" aria-label="rebase の履歴グラフ: feature の変更が main の先頭に直線で並び直る">
  <rect class="dk-svg-bg" width="240" height="90" rx="6"/>
  <line x1="24" y1="45" x2="214" y2="45" stroke="#939aa8" stroke-width="2"/>
  <line x1="124" y1="45" x2="214" y2="45" stroke="#6eb4ff" stroke-width="2"/>
  <circle cx="34" cy="45" r="6" fill="#939aa8"/>
  <circle cx="78" cy="45" r="6" fill="#939aa8"/>
  <circle cx="122" cy="45" r="6" fill="#939aa8"/>
  <circle cx="166" cy="45" r="6" fill="#6eb4ff"/>
  <circle cx="206" cy="45" r="6" fill="#6eb4ff"/>
  <text x="166" y="31" text-anchor="middle" fill="#6eb4ff" font-size="9" font-family="sans-serif">F1'</text>
  <text x="206" y="31" text-anchor="middle" fill="#6eb4ff" font-size="9" font-family="sans-serif">F2'</text>
</svg>

履歴が 1 本の直線になり、後から `git log` を追いやすい。ただしコミット ID が新しく作り直される。
:::

## 迷わない使い分け表

:::simple かんたん版：迷ったら常に merge で大丈夫！
Git に慣れていないうちは、**全部 `merge` を使って問題ありません**。`merge` は履歴を壊さず、やり直しも簡単だからです。`rebase` は「PR を出す前に自分の細かいコミットを綺麗にしたいとき」だけ使えば十分です。
:::

| シーン | おすすめ | 理由 |
|---|---|---|
| 共有ブランチ（`main` / `develop`）へ統合する | **`merge`** | 履歴の改変が起きず、チーム全員の作業が壊れない |
| 自分のローカル ブランチ を最新の `main` に追従させる | **`rebase`** | 不要なマージコミットを防ぎ、レビュー差分が読みやすい |
| PR 前に「typo修正」などの細かいコミットをまとめる | **`rebase -i`** | 1 つの意味ある変更単位へ綺麗に整理できる |
| すでに他の人が参照しているブランチを更新する | **`merge`** | 強制プッシュによる他メンバーの履歴破壊を防ぐ |

## 安全な操作手順

:::steps
1. **最新の `main` を取得する** --- まずは `git fetch origin` でリモートの最新状態を手元へ持ってきます。
2. **自分の作業ブランチで実行する** --- `git rebase origin/main` を実行し、もし コンフリクト が起きたら修正して `git rebase --continue` します。
3. **途中で怖くなったら中止する** --- `git rebase --abort` を打てば、実行前の状態へ **100% 元通り** に戻せます。
:::

:::deep くわしい内部動作と安全コマンド（中〜上級者向け）
`rebase` は既存のコミットを移動しているのではなく、**差分（patch）を新しい親コミットへ適用し直して新しい SHA-1 ハッシュを生成**しています。そのためリモートにプッシュ済みの自分の PR ブランチを `rebase` した後は通常の `git push` が拒否されます。

```sh
# 安全な強制プッシュ：リモートに自分の知らない更新があれば拒否してくれる
git push --force-with-lease origin feature/my-branch

# 万が一 rebase で失敗して過去のコミットを見失ったときの救出
git reflog
git reset --hard HEAD@{2}
```

`git push --force` ではなく、必ず `--force-with-lease` を使う習慣をつけると事故をほぼ防げます。また、元のコミットは reflog に原則 30--90 日間残るため、落ち着いて戻せます。
:::

:::warn 絶対に避けるべき操作
`main` ブランチや複数人で共同作業しているブランチに対して `git rebase` と強制プッシュを行うと、他のメンバー全員の手元で大規模な履歴衝突が発生します。
:::

## 用語集

:::glossary
- コミット: ファイルの変更内容をひとまとまりにして記録したスナップショット。固有の ID（ハッシュ値）を持ちます。
- ブランチ: 開発の流れを枝分かれさせて独立して作業するための仕組み。
- コンフリクト: 2 つの変更が同じファイルの同じ行を別々に書き換えたときに起きる競合状態。人間がどちらを採用するか選びます。
- reflog: 自分のローカル環境で `HEAD` がどのコミットを指していたかの全移動履歴。操作ミスの「タイムマシン」として使えます。
:::
