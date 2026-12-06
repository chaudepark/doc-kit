---
name: compact-pane
description: Compact Pane 1 (Claude Code reviewer) when its status line nears 40% context left (knee from 45% to 37%) or when the user asks — Pane 1 writes its focus text to /tmp/dockit-compact/pane1.md and asks Pane 0 via tools/dev/msg to run tools/dev/compact-pane and tools/dev/continue-pane. コンパクション, ctx が少ない, コンテキストの残り, ペインを圧縮.
---

# compact-pane

In the 2-pane `doc-kit` tmux session, Pane 0 runs Antigravity (Gemini, implementer) and Pane 1 runs Claude Code
(reviewer, `doc-kit:0.1`). When Pane 1's remaining context drops near 40%, Pane 1 writes its own focus text and asks
Pane 0 to trigger `/compact` and resume it via tmux, so the user never has to copy-paste by hand.

## When

- At each natural break (a review completed, a commit approved, a decision relayed), check remaining context with
  `tools/dev/pane-ctx 1` (`ctx NN% left`).
- Threshold: **40%** with a knee from **45% to 37%**:
  - Below 45%: request compaction at this break.
  - Below 37%: request compaction before starting the next review.
- Also run when the user asks (e.g., 「Pane1 をコンパクションして」).
- Only at a clean break: no unanswered message, no in-flight review.

## Steps for Pane 1 (Claude Code — target)

1. Compose a concise focus summary of the current review state (active feature/PR context, key invariants checked,
   open findings or pending follow-ups, next expected review) and write it with the Write tool to
   `/tmp/dockit-compact/pane1.md` (without `/compact ` prefix). Never pass multiline focus text as a shell argument.
2. Notify Pane 0 via `tools/dev/msg`:
   ```sh
   tools/dev/msg send 0 "pane1 の focus を /tmp/dockit-compact/pane1.md に書きました。コンパクションをお願いします（ctx NN%）"
   ```
3. Keep `tools/dev/msg watch 1` armed via Monitor and end your turn cleanly so your input box is empty and idle.

## Steps for Pane 0 (Gemini — helper)

1. Wait until `tools/dev/pane-ready 1` passes (Claude Code is running in `doc-kit:0.1`, input box is empty, no dialog).
2. Run `tools/dev/compact-pane 1 /tmp/dockit-compact/pane1.md`.
3. Wait until `tools/dev/pane-ready 1` passes again (compaction finished, prompt restored).
4. Run `tools/dev/continue-pane 1` to send 「続けましょう」.
5. Report before/after `tools/dev/pane-ctx 1` to the user in one line if helpful.

## Safety Limits

- Never type arbitrary instructions into Pane 1 via tmux — only `/compact <focus>` and 「続けましょう」. All normal
  communication uses `tools/dev/msg`.
- `tools/dev/pane-ready 1` refuses if the user is typing, a dialog is open, or Claude Code is not running in `doc-kit:0.1`.
- If `compact-pane` reports compaction did not start, inspect `tmux capture-pane -p -t doc-kit:0.1` and tell the user;
  do not retry blindly.
