from __future__ import annotations

import datetime
import fcntl
import json
import os
import select
import sys
import time
from pathlib import Path
from typing import Any

VALID_PANES = ("0", "1")
HAS_KQUEUE = hasattr(select, "kqueue")
if HAS_KQUEUE:
    VNODE_FLAGS = (
        select.KQ_NOTE_WRITE
        | select.KQ_NOTE_EXTEND
        | select.KQ_NOTE_RENAME
        | select.KQ_NOTE_DELETE
        | select.KQ_NOTE_ATTRIB
    )
else:
    VNODE_FLAGS = 0


def msg_dir() -> Path:
    return Path(os.environ.get("DOCKIT_MSG_DIR", "/tmp/dockit-msg"))


def inbox_path(pane: str) -> Path:
    return msg_dir() / f"pane{pane}.jsonl"


def offset_path(pane: str) -> Path:
    return msg_dir() / f"pane{pane}.offset"


def box_lock_path(pane: str) -> Path:
    return msg_dir() / f"pane{pane}.lock"


def watch_lock_path(pane: str) -> Path:
    return msg_dir() / f"watch-{pane}.lock"


def conv_path(pane: str) -> Path:
    return msg_dir() / f"pane{pane}.conv"


def ensure_pane(pane: str | None) -> str:
    if pane in VALID_PANES:
        return pane
    raise ValueError(f"pane must be one of {', '.join(VALID_PANES)}, got: {pane!r}")


def registered_conversation(pane: str) -> str:
    try:
        return conv_path(pane).read_text(encoding="utf-8").strip()
    except OSError:
        return ""


def pane_for_conversation(conv_id: str) -> str | None:
    if not conv_id:
        return None
    for pane in VALID_PANES:
        if registered_conversation(pane) == conv_id:
            return pane
    return None


def register_conversation(pane: str) -> None:
    conv_id = os.environ.get("ANTIGRAVITY_CONVERSATION_ID", "").strip()
    if not conv_id:
        return
    msg_dir().mkdir(parents=True, exist_ok=True)
    conv_path(pane).write_text(f"{conv_id}\n", encoding="utf-8")


def resolve_self_pane(explicit: str | None = None) -> str | None:
    if explicit is not None:
        return ensure_pane(explicit)
    env_pane = os.environ.get("DOCKIT_PANE", "").strip()
    if env_pane in VALID_PANES:
        return env_pane
    return pane_for_conversation(os.environ.get("ANTIGRAVITY_CONVERSATION_ID", "").strip())


def append_message(to_pane: str, from_pane: str, text: str) -> None:
    msg_dir().mkdir(parents=True, exist_ok=True)
    lock_fd = os.open(box_lock_path(to_pane), os.O_CREAT | os.O_RDWR, 0o600)
    try:
        fcntl.flock(lock_fd, fcntl.LOCK_EX)
        record = {
            "ts": datetime.datetime.now().strftime("%H:%M:%S"),
            "from": from_pane,
            "to": to_pane,
            "text": text,
        }
        line = json.dumps(record, ensure_ascii=False) + "\n"
        with inbox_path(to_pane).open("a", encoding="utf-8") as fh:
            fh.write(line)
            fh.flush()
    finally:
        fcntl.flock(lock_fd, fcntl.LOCK_UN)
        os.close(lock_fd)


def consume_unread(pane: str) -> list[dict[str, str]]:
    msg_dir().mkdir(parents=True, exist_ok=True)
    inbox = inbox_path(pane)
    inbox.touch(exist_ok=True)
    lock_fd = os.open(box_lock_path(pane), os.O_CREAT | os.O_RDWR, 0o600)
    try:
        fcntl.flock(lock_fd, fcntl.LOCK_EX)
        off_file = offset_path(pane)
        try:
            offset = int(off_file.read_text(encoding="utf-8").strip())
        except (OSError, ValueError):
            offset = 0

        size = inbox.stat().st_size
        if size < offset:
            offset = 0
        if size == offset:
            return []

        with inbox.open("rb") as fh:
            fh.seek(offset)
            raw = fh.read()

        last_nl = raw.rfind(b"\n")
        if last_nl == -1:
            return []

        complete = raw[: last_nl + 1]
        new_offset = offset + len(complete)
        off_file.write_text(f"{new_offset}\n", encoding="utf-8")

        items: list[dict[str, str]] = []
        for raw_line in complete.decode("utf-8", errors="replace").splitlines():
            if not raw_line.strip():
                continue
            try:
                parsed = json.loads(raw_line)
            except json.JSONDecodeError:
                continue
            if isinstance(parsed, dict):
                items.append({str(k): str(v) for k, v in parsed.items()})
        return items
    finally:
        fcntl.flock(lock_fd, fcntl.LOCK_UN)
        os.close(lock_fd)


def format_messages(items: list[dict[str, str]]) -> str:
    blocks = [
        f"[from pane {item.get('from', '?')} @ {item.get('ts', '')}]\n{item.get('text', '')}"
        for item in items
    ]
    return "\n\n".join(blocks) + "\n"


def acquire_watch_lock(pane: str, *, wait_sec: float = 0.05) -> int | None:
    msg_dir().mkdir(parents=True, exist_ok=True)
    fd = os.open(watch_lock_path(pane), os.O_CREAT | os.O_RDWR, 0o600)
    deadline = time.monotonic() + wait_sec
    while True:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            break
        except BlockingIOError:
            if time.monotonic() >= deadline:
                os.close(fd)
                return None
            time.sleep(0.01)
    os.ftruncate(fd, 0)
    os.write(fd, f"{os.getpid()}\n".encode("ascii"))
    return fd


def is_watcher_alive(pane: str) -> bool:
    path = watch_lock_path(pane)
    if not path.exists():
        return False
    try:
        fd = os.open(path, os.O_RDONLY)
    except OSError:
        return False
    try:
        fcntl.flock(fd, fcntl.LOCK_SH | fcntl.LOCK_NB)
    except BlockingIOError:
        os.close(fd)
        return True
    fcntl.flock(fd, fcntl.LOCK_UN)
    os.close(fd)
    return False


def _report_superseded() -> int:
    sys.stdout.write("superseded by a newer conversation: do not start wait again\n")
    sys.stdout.flush()
    return 3


def _stat_sig(path: Path) -> tuple[int, int]:
    try:
        st = path.stat()
        return (st.st_mtime_ns, st.st_size)
    except OSError:
        return (0, 0)


def _watch_loop_kqueue(
    pane: str, *, my_conv: str, one_shot: bool, deadline: float | None
) -> int:
    inbox = inbox_path(pane)
    cpath = conv_path(pane)
    while True:
        if my_conv and registered_conversation(pane) != my_conv:
            return _report_superseded()
        inbox_fd = os.open(inbox, os.O_RDONLY)
        conv_fd = os.open(cpath, os.O_RDONLY) if my_conv and cpath.exists() else None
        kq = select.kqueue()
        try:
            changelist = [
                select.kevent(
                    inbox_fd,
                    filter=select.KQ_FILTER_VNODE,
                    flags=select.KQ_EV_ADD | select.KQ_EV_ENABLE | select.KQ_EV_CLEAR,
                    fflags=VNODE_FLAGS,
                )
            ]
            if conv_fd is not None:
                changelist.append(
                    select.kevent(
                        conv_fd,
                        filter=select.KQ_FILTER_VNODE,
                        flags=select.KQ_EV_ADD | select.KQ_EV_ENABLE | select.KQ_EV_CLEAR,
                        fflags=VNODE_FLAGS,
                    )
                )
            kq.control(changelist, 0, 0)

            if my_conv and registered_conversation(pane) != my_conv:
                return _report_superseded()

            items = consume_unread(pane)
            if items:
                sys.stdout.write(format_messages(items))
                sys.stdout.flush()
                if one_shot:
                    return 0

            remaining: float | None = None
            if deadline is not None:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    return 1

            events = kq.control(None, 1, remaining)
            if not events:
                return 1
        finally:
            kq.close()
            os.close(inbox_fd)
            if conv_fd is not None:
                os.close(conv_fd)


def _watch_loop_fallback(
    pane: str, *, my_conv: str, one_shot: bool, deadline: float | None
) -> int:
    inbox = inbox_path(pane)
    cpath = conv_path(pane)
    while True:
        if my_conv and registered_conversation(pane) != my_conv:
            return _report_superseded()
        sig_in = _stat_sig(inbox)
        sig_cv = _stat_sig(cpath) if my_conv else (0, 0)

        items = consume_unread(pane)
        if items:
            sys.stdout.write(format_messages(items))
            sys.stdout.flush()
            if one_shot:
                return 0
            continue

        while True:
            if deadline is not None and time.monotonic() >= deadline:
                return 1
            if _stat_sig(inbox) != sig_in or (my_conv and _stat_sig(cpath) != sig_cv):
                break
            sleep_for = 0.05
            if deadline is not None:
                sleep_for = min(sleep_for, max(0.0, deadline - time.monotonic()))
            time.sleep(sleep_for)


def _watch_loop(pane: str, *, one_shot: bool, timeout: float | None) -> int:
    my_conv = os.environ.get("ANTIGRAVITY_CONVERSATION_ID", "").strip()
    prev_conv = registered_conversation(pane)
    taking_over = bool(my_conv and prev_conv and my_conv != prev_conv)
    if taking_over:
        register_conversation(pane)

    lock_fd = acquire_watch_lock(pane, wait_sec=2.0 if taking_over else 0.05)
    if lock_fd is None:
        sys.stderr.write(f"msg: pane {pane} already has an active watcher\n")
        return 2

    if my_conv and not taking_over:
        register_conversation(pane)

    inbox = inbox_path(pane)
    inbox.touch(exist_ok=True)
    deadline = None if timeout is None else time.monotonic() + timeout
    try:
        if HAS_KQUEUE:
            return _watch_loop_kqueue(
                pane, my_conv=my_conv, one_shot=one_shot, deadline=deadline
            )
        return _watch_loop_fallback(
            pane, my_conv=my_conv, one_shot=one_shot, deadline=deadline
        )
    except KeyboardInterrupt:
        return 0
    finally:
        fcntl.flock(lock_fd, fcntl.LOCK_UN)
        os.close(lock_fd)


def cmd_send(args: list[str]) -> int:
    from_explicit: str | None = None
    rest: list[str] = []
    i = 0
    while i < len(args):
        if args[i] == "--from" and i + 1 < len(args):
            from_explicit = args[i + 1]
            i += 2
        else:
            rest.append(args[i])
            i += 1

    if not rest:
        sys.stderr.write("usage: msg send [--from <0|1>] <to:0|1> [text...]\n")
        return 1

    to_pane = ensure_pane(rest[0])
    if len(rest) > 1:
        text = " ".join(rest[1:])
    elif not sys.stdin.isatty():
        text = sys.stdin.read()
    else:
        sys.stderr.write("msg send: message text is required (as arguments or stdin)\n")
        return 1

    text = text.strip("\r\n")
    if not text.strip():
        sys.stderr.write("msg send: refusing empty message\n")
        return 1

    from_pane = resolve_self_pane(from_explicit) or "?"
    append_message(to_pane, from_pane, text)
    sys.stdout.write(f"sent to pane {to_pane} (from pane {from_pane})\n")
    return 0


def cmd_read(args: list[str]) -> int:
    pane = ensure_pane(args[0] if args else resolve_self_pane())
    register_conversation(pane)
    items = consume_unread(pane)
    if items:
        sys.stdout.write(format_messages(items))
    return 0


def cmd_wait_or_watch(args: list[str], *, one_shot: bool) -> int:
    timeout: float | None = None
    positional: list[str] = []
    i = 0
    while i < len(args):
        if args[i] == "--timeout" and i + 1 < len(args):
            timeout = float(args[i + 1])
            i += 2
        else:
            positional.append(args[i])
            i += 1
    pane = ensure_pane(positional[0] if positional else resolve_self_pane())
    return _watch_loop(pane, one_shot=one_shot, timeout=timeout)


def cmd_alive(args: list[str]) -> int:
    pane = ensure_pane(args[0] if args else resolve_self_pane())
    if is_watcher_alive(pane):
        sys.stdout.write("alive\n")
        return 0
    sys.stdout.write("not watching\n")
    return 1


def _read_json_stdin() -> dict[str, Any]:
    raw = sys.stdin.read()
    if not raw.strip():
        return {}
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        return {}
    return parsed if isinstance(parsed, dict) else {}


def cmd_hook_stop_agy() -> int:
    payload = _read_json_stdin()
    payload_conv = str(payload.get("conversationId", "")).strip()
    env_pane = os.environ.get("DOCKIT_PANE", "").strip()
    if env_pane in VALID_PANES:
        reg = registered_conversation(env_pane)
        pane = None if (reg and payload_conv and reg != payload_conv) else env_pane
    else:
        pane = pane_for_conversation(payload_conv)

    if (
        pane is None
        or payload.get("terminationReason") != "NO_TOOL_CALL"
        or bool(payload.get("continuationActive"))
        or is_watcher_alive(pane)
        or not bool(payload.get("fullyIdle", True))
    ):
        sys.stdout.write("{}\n")
        return 0

    reason = (
        "dockit-msg の着信待機が止まっています。他ペインからの連絡を取りこぼさないよう、"
        f"`tools/dev/msg wait {pane}` をバックグラウンド（WaitMsBeforeAsync: 500）で起動してからターンを終了してください。"
    )
    sys.stdout.write(json.dumps({"decision": "continue", "reason": reason}, ensure_ascii=False) + "\n")
    return 0


def cmd_hook_stop_claude() -> int:
    payload = _read_json_stdin()
    pane = os.environ.get("DOCKIT_PANE", "").strip()
    if pane not in VALID_PANES or bool(payload.get("stop_hook_active")) or is_watcher_alive(pane):
        return 0

    reason = (
        "dockit-msg の着信監視が止まっています。"
        f"Monitor ツールで `tools/dev/msg watch {pane}` を起動してから終了してください。"
    )
    sys.stdout.write(json.dumps({"decision": "block", "reason": reason}, ensure_ascii=False) + "\n")
    return 0


def main(argv: list[str]) -> int:
    if not argv:
        sys.stderr.write("usage: msg <send|read|wait|watch|alive|hook-stop-agy|hook-stop-claude> ...\n")
        return 1
    cmd, rest = argv[0], argv[1:]
    try:
        if cmd == "send":
            return cmd_send(rest)
        if cmd == "read":
            return cmd_read(rest)
        if cmd == "wait":
            return cmd_wait_or_watch(rest, one_shot=True)
        if cmd == "watch":
            return cmd_wait_or_watch(rest, one_shot=False)
        if cmd == "alive":
            return cmd_alive(rest)
        if cmd == "hook-stop-agy":
            return cmd_hook_stop_agy()
        if cmd == "hook-stop-claude":
            return cmd_hook_stop_claude()
    except ValueError as err:
        sys.stderr.write(f"msg: {err}\n")
        return 1
    sys.stderr.write(f"msg: unknown subcommand: {cmd}\n")
    return 1


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
