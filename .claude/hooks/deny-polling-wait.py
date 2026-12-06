#!/usr/bin/env python3
"""PreToolUse Bash hook: deny file-polling loops (tail -f / while ... sleep) in Claude Code."""

from __future__ import annotations

import json
import re
import sys

FILE_CMDS = {"grep", "rg", "ls", "stat", "wc", "tail", "head", "cat", "find"}
TEST_CMDS = {"test", "[", "[["}
SEP = r"(?:^|[\s;&|()])"

HEREDOC_RE = re.compile(r"^<<(?!<)(-?)\s*(['\"]?)([^\s'\"<>;&|()]+)\2")
TAIL_RE = re.compile(SEP + r"tail\b([^;&|\n]*)")
LOOP_RE = re.compile(
    SEP + r"(?:while|until)\s([\s\S]*?)[;\n]\s*do\s([\s\S]*?)[;\n]\s*done(?=$|[\s;&|)])"
)
SLEEP_RE = re.compile(SEP + r"sleep\s")
TEST_FLAG_RE = re.compile(r"\s-[efsrdN](?:\s|$)")


def skeleton_of(cmd: str) -> str:
    """Blank quoted spans, comments, and heredoc bodies while preserving newlines."""
    out: list[str] = []
    mode = 0  # 0 unquoted, 1 single-quoted, 2 double-quoted, 3 comment
    pending: list[tuple[str, bool]] = []
    i = 0
    n = len(cmd)

    while i < n:
        c = cmd[i]
        if c == "\n" and mode not in (1, 2):
            mode = 0
            out.append(c)
            while pending and i < n:
                eol = cmd.find("\n", i + 1)
                nxt = n if eol == -1 else eol
                line = cmd[i + 1 : nxt]
                word, strip_tabs = pending[0]
                if (line.lstrip("\t") if strip_tabs else line) == word:
                    pending.pop(0)
                i = nxt
            i += 1
            continue

        if mode == 0:
            if c == "\\":
                out.append("  ")
                i += 2
                continue
            if c == "'":
                mode = 1
                out.append(" ")
                i += 1
                continue
            if c == '"':
                mode = 2
                out.append(" ")
                i += 1
                continue
            if c == "#" and (i == 0 or cmd[i - 1] in " \t\r\n;&|("):
                mode = 3
                out.append(" ")
                i += 1
                continue
            m = HEREDOC_RE.match(cmd[i:])
            if m and (i == 0 or cmd[i - 1] != "<"):
                pending.append((m.group(3), m.group(1) == "-"))
                span = len(m.group(0))
                out.append(" " * span)
                i += span
                continue
            out.append(c)
        elif mode == 1:
            out.append(c if c == "\n" else " ")
            if c == "'":
                mode = 0
        elif mode == 2:
            if c == "\\":
                out.append("  ")
                i += 2
                continue
            out.append(c if c == "\n" else " ")
            if c == '"':
                mode = 0
        else:
            out.append(" ")
        i += 1

    return "".join(out)


def follows_tail(sk: str) -> bool:
    for m in TAIL_RE.finditer(sk):
        for tok in m.group(1).strip().split():
            if re.match(r"^-[A-Za-z0-9]*[fF]", tok) or tok.startswith("--follow"):
                return True
    return False


def is_file_state(cond: str) -> bool:
    for seg in re.split(r"&&|\|\||;|\n", cond):
        stage = seg.split("|", 1)[0]
        stage = re.sub(r"^[\s!(]+", "", stage)
        stage = re.sub(r"^\w+=(?:\$\(|`)\s*", "", stage)
        parts = stage.split()
        if not parts:
            continue
        word = parts[0]
        if word in FILE_CMDS:
            return True
        if word in TEST_CMDS and TEST_FLAG_RE.search(stage):
            return True
    return False


def polling_loop(sk: str) -> bool:
    for m in LOOP_RE.finditer(sk):
        if is_file_state(m.group(1)) and SLEEP_RE.search(m.group(2)):
            return True
    return False


def detect_polling(command: str) -> str | None:
    if "sleep" not in command and "tail" not in command:
        return None
    sk = skeleton_of(command)
    if follows_tail(sk):
        return "tail -f"
    if polling_loop(sk):
        return "file-state loop with sleep"
    return None


def main() -> int:
    raw = sys.stdin.read()
    if not raw.strip():
        return 0
    try:
        payload = json.loads(raw)
    except json.JSONDecodeError:
        return 0
    if not isinstance(payload, dict) or payload.get("tool_name") != "Bash":
        return 0
    tool_input = payload.get("tool_input")
    if not isinstance(tool_input, dict):
        return 0
    command = tool_input.get("command")
    if not isinstance(command, str):
        return 0

    match = detect_polling(command)
    if not match:
        return 0

    response = {
        "hookSpecificOutput": {
            "hookEventName": "PreToolUse",
            "permissionDecision": "deny",
            "permissionDecisionReason": (
                f"Polling wait ({match}): Claude Code tells you when a run_in_background command or a subagent ends; "
                "wait for that notice instead of a shell that polls a file. "
                "To watch pane messages or other streams, use the Monitor tool (e.g., `tools/dev/msg watch 1`)."
            ),
        }
    }
    sys.stdout.write(json.dumps(response, ensure_ascii=False) + "\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
