from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path

MSG_PY = Path(__file__).with_name("msg.py")
MSG_BIN = Path(__file__).with_name("msg")
DENY_POLLING_PY = Path(__file__).resolve().parents[2] / ".claude" / "hooks" / "deny-polling-wait.py"


def run_msg(
    args: list[str],
    *,
    msg_dir: Path,
    stdin: str | None = None,
    env_extra: dict[str, str] | None = None,
    timeout: float = 5.0,
) -> subprocess.CompletedProcess[str]:
    env = os.environ.copy()
    env.pop("DOCKIT_PANE", None)
    env.pop("ANTIGRAVITY_CONVERSATION_ID", None)
    env["DOCKIT_MSG_DIR"] = str(msg_dir)
    if env_extra:
        env.update(env_extra)
    return subprocess.run(
        [sys.executable, str(MSG_PY), *args],
        input=stdin,
        text=True,
        capture_output=True,
        env=env,
        timeout=timeout,
        check=False,
    )


class DockitMsgTest(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.msg_dir = Path(self._tmp.name)

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_send_and_read_advances_cursor(self) -> None:
        res = run_msg(
            ["send", "1", "please", "review", "diff"],
            msg_dir=self.msg_dir,
            env_extra={"DOCKIT_PANE": "0"},
        )
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertIn("pane 1", res.stdout)

        read1 = run_msg(["read", "1"], msg_dir=self.msg_dir)
        self.assertEqual(read1.returncode, 0, read1.stderr)
        self.assertIn("from pane 0", read1.stdout)
        self.assertIn("please review diff", read1.stdout)

        read2 = run_msg(["read", "1"], msg_dir=self.msg_dir)
        self.assertEqual(read2.returncode, 0, read2.stderr)
        self.assertEqual(read2.stdout.strip(), "")

    def test_send_reads_multiline_stdin_and_rejects_empty(self) -> None:
        res = run_msg(
            ["send", "0"],
            msg_dir=self.msg_dir,
            stdin="finding 1\nfinding 2\n",
            env_extra={"DOCKIT_PANE": "1"},
        )
        self.assertEqual(res.returncode, 0, res.stderr)

        read = run_msg(["read", "0"], msg_dir=self.msg_dir)
        self.assertIn("finding 1\nfinding 2", read.stdout)

        empty = run_msg(["send", "0"], msg_dir=self.msg_dir, stdin="   \n")
        self.assertNotEqual(empty.returncode, 0)

    def test_send_rejects_invalid_pane(self) -> None:
        res = run_msg(["send", "2", "hi"], msg_dir=self.msg_dir)
        self.assertNotEqual(res.returncode, 0)

    def test_wait_returns_existing_unread_immediately(self) -> None:
        run_msg(["send", "0", "OK to commit"], msg_dir=self.msg_dir, env_extra={"DOCKIT_PANE": "1"})
        t0 = time.monotonic()
        res = run_msg(
            ["wait", "0", "--timeout", "3"],
            msg_dir=self.msg_dir,
            env_extra={"ANTIGRAVITY_CONVERSATION_ID": "conv-abc"},
        )
        elapsed = time.monotonic() - t0
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertLess(elapsed, 1.0)
        self.assertIn("OK to commit", res.stdout)
        self.assertEqual((self.msg_dir / "pane0.conv").read_text(encoding="utf-8").strip(), "conv-abc")

    def test_wait_wakes_on_new_message_and_tracks_alive(self) -> None:
        env = os.environ.copy()
        env.pop("DOCKIT_PANE", None)
        env["DOCKIT_MSG_DIR"] = str(self.msg_dir)
        env["ANTIGRAVITY_CONVERSATION_ID"] = "conv-live"

        with subprocess.Popen(
            [sys.executable, str(MSG_PY), "wait", "0", "--timeout", "5"],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            env=env,
        ) as proc:
            try:
                deadline = time.monotonic() + 2.0
                alive = False
                while time.monotonic() < deadline:
                    chk = run_msg(["alive", "0"], msg_dir=self.msg_dir)
                    if chk.returncode == 0:
                        alive = True
                        break
                    time.sleep(0.05)
                self.assertTrue(alive, "watcher did not become alive")

                dup = run_msg(["wait", "0", "--timeout", "1"], msg_dir=self.msg_dir)
                self.assertEqual(dup.returncode, 2)

                send = run_msg(["send", "0", "wake up"], msg_dir=self.msg_dir, env_extra={"DOCKIT_PANE": "1"})
                self.assertEqual(send.returncode, 0, send.stderr)

                out, err = proc.communicate(timeout=3.0)
                self.assertEqual(proc.returncode, 0, err)
                self.assertIn("wake up", out)
                self.assertIn("from pane 1", out)
            finally:
                if proc.poll() is None:
                    proc.kill()
                    proc.wait()

        chk_after = run_msg(["alive", "0"], msg_dir=self.msg_dir)
        self.assertNotEqual(chk_after.returncode, 0)

    def test_send_infers_sender_from_conversation_id(self) -> None:
        (self.msg_dir / "pane0.conv").write_text("conv-pane0\n", encoding="utf-8")
        res = run_msg(
            ["send", "1", "ping from agy"],
            msg_dir=self.msg_dir,
            env_extra={"ANTIGRAVITY_CONVERSATION_ID": "conv-pane0"},
        )
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertIn("from pane 0", res.stdout)

        read = run_msg(["read", "1"], msg_dir=self.msg_dir)
        self.assertIn("from pane 0", read.stdout)
        self.assertIn("ping from agy", read.stdout)

    def test_watch_streams_multiple_messages(self) -> None:
        env = os.environ.copy()
        env.pop("DOCKIT_PANE", None)
        env["DOCKIT_MSG_DIR"] = str(self.msg_dir)
        with subprocess.Popen(
            [sys.executable, str(MSG_PY), "watch", "1"],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            bufsize=1,
            env=env,
        ) as proc:
            lines: list[str] = []

            def reader() -> None:
                assert proc.stdout is not None
                lines.extend(proc.stdout)

            t = threading.Thread(target=reader, daemon=True)
            t.start()
            try:
                deadline = time.monotonic() + 2.0
                while time.monotonic() < deadline and run_msg(["alive", "1"], msg_dir=self.msg_dir).returncode != 0:
                    time.sleep(0.05)

                run_msg(["send", "1", "first"], msg_dir=self.msg_dir, env_extra={"DOCKIT_PANE": "0"})
                time.sleep(0.15)
                run_msg(["send", "1", "second"], msg_dir=self.msg_dir, env_extra={"DOCKIT_PANE": "0"})

                deadline = time.monotonic() + 2.0
                while time.monotonic() < deadline and not any("second" in ln for ln in lines):
                    time.sleep(0.05)

                joined = "".join(lines)
                self.assertIn("first", joined)
                self.assertIn("second", joined)
            finally:
                proc.terminate()
                proc.wait(timeout=3.0)

    def test_hook_stop_agy_blocks_only_registered_or_dockit_pane_when_not_watching(self) -> None:
        payload_other = json.dumps(
            {
                "conversationId": "other-conv",
                "terminationReason": "NO_TOOL_CALL",
                "fullyIdle": True,
                "continuationActive": False,
            }
        )
        res_other = run_msg(["hook-stop-agy"], msg_dir=self.msg_dir, stdin=payload_other)
        self.assertEqual(res_other.returncode, 0, res_other.stderr)
        self.assertEqual(json.loads(res_other.stdout), {})

        (self.msg_dir / "pane0.conv").write_text("conv-pane0\n", encoding="utf-8")
        payload_p0 = json.dumps(
            {
                "conversationId": "conv-pane0",
                "terminationReason": "NO_TOOL_CALL",
                "fullyIdle": True,
                "continuationActive": False,
            }
        )
        res_block = run_msg(["hook-stop-agy"], msg_dir=self.msg_dir, stdin=payload_p0)
        self.assertEqual(res_block.returncode, 0, res_block.stderr)
        body = json.loads(res_block.stdout)
        self.assertEqual(body.get("decision"), "continue")
        self.assertIn("tools/dev/msg wait 0", body.get("reason", ""))

        payload_loop = json.dumps(
            {
                "conversationId": "conv-pane0",
                "terminationReason": "NO_TOOL_CALL",
                "fullyIdle": True,
                "continuationActive": True,
            }
        )
        res_loop = run_msg(["hook-stop-agy"], msg_dir=self.msg_dir, stdin=payload_loop)
        self.assertEqual(json.loads(res_loop.stdout), {})

        payload_cancel = json.dumps(
            {
                "conversationId": "conv-pane0",
                "terminationReason": "USER_CANCELED",
                "fullyIdle": True,
                "continuationActive": False,
            }
        )
        res_cancel = run_msg(["hook-stop-agy"], msg_dir=self.msg_dir, stdin=payload_cancel)
        self.assertEqual(json.loads(res_cancel.stdout), {})

        env = os.environ.copy()
        env["DOCKIT_MSG_DIR"] = str(self.msg_dir)
        with subprocess.Popen(
            [sys.executable, str(MSG_PY), "wait", "0", "--timeout", "5"],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            env=env,
        ) as watcher:
            try:
                deadline = time.monotonic() + 2.0
                while time.monotonic() < deadline and run_msg(["alive", "0"], msg_dir=self.msg_dir).returncode != 0:
                    time.sleep(0.05)
                res_alive = run_msg(["hook-stop-agy"], msg_dir=self.msg_dir, stdin=payload_p0)
                self.assertEqual(json.loads(res_alive.stdout), {})
            finally:
                watcher.terminate()
                watcher.wait(timeout=3.0)

        payload_old = json.dumps(
            {
                "conversationId": "conv-old",
                "terminationReason": "NO_TOOL_CALL",
                "fullyIdle": True,
                "continuationActive": False,
            }
        )
        res_superseded = run_msg(
            ["hook-stop-agy"],
            msg_dir=self.msg_dir,
            stdin=payload_old,
            env_extra={"DOCKIT_PANE": "0"},
        )
        self.assertEqual(res_superseded.returncode, 0, res_superseded.stderr)
        self.assertEqual(json.loads(res_superseded.stdout), {})

    def test_wait_takes_over_when_newer_conversation_starts(self) -> None:
        env_a = os.environ.copy()
        env_a.pop("DOCKIT_PANE", None)
        env_a["DOCKIT_MSG_DIR"] = str(self.msg_dir)
        env_a["ANTIGRAVITY_CONVERSATION_ID"] = "conv-A"

        env_b = env_a.copy()
        env_b["ANTIGRAVITY_CONVERSATION_ID"] = "conv-B"

        with subprocess.Popen(
            [sys.executable, str(MSG_PY), "wait", "0", "--timeout", "5"],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            env=env_a,
        ) as proc_a:
            try:
                deadline = time.monotonic() + 2.0
                while time.monotonic() < deadline and run_msg(["alive", "0"], msg_dir=self.msg_dir).returncode != 0:
                    time.sleep(0.05)

                with subprocess.Popen(
                    [sys.executable, str(MSG_PY), "wait", "0", "--timeout", "5"],
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                    text=True,
                    env=env_b,
                ) as proc_b:
                    try:
                        out_a, err_a = proc_a.communicate(timeout=2.0)
                        self.assertEqual(proc_a.returncode, 3, err_a)
                        self.assertIn("superseded by a newer conversation", out_a)

                        send = run_msg(
                            ["send", "0", "for B only"],
                            msg_dir=self.msg_dir,
                            env_extra={"DOCKIT_PANE": "1"},
                        )
                        self.assertEqual(send.returncode, 0, send.stderr)

                        out_b, err_b = proc_b.communicate(timeout=3.0)
                        self.assertEqual(proc_b.returncode, 0, err_b)
                        self.assertIn("for B only", out_b)
                        self.assertEqual((self.msg_dir / "pane0.conv").read_text(encoding="utf-8").strip(), "conv-B")
                    finally:
                        if proc_b.poll() is None:
                            proc_b.kill()
                            proc_b.wait()
            finally:
                if proc_a.poll() is None:
                    proc_a.kill()
                    proc_a.wait()

    def test_hook_stop_claude_blocks_when_dockit_pane_not_watching(self) -> None:
        res_out = run_msg(["hook-stop-claude"], msg_dir=self.msg_dir, stdin=json.dumps({"stop_hook_active": False}))
        self.assertEqual(res_out.returncode, 0)
        self.assertEqual(res_out.stdout.strip(), "")

        res_blk = run_msg(
            ["hook-stop-claude"],
            msg_dir=self.msg_dir,
            stdin=json.dumps({"stop_hook_active": False}),
            env_extra={"DOCKIT_PANE": "1"},
        )
        self.assertEqual(res_blk.returncode, 0)
        body = json.loads(res_blk.stdout)
        self.assertEqual(body.get("decision"), "block")
        self.assertIn("tools/dev/msg watch 1", body.get("reason", ""))

        res_loop = run_msg(
            ["hook-stop-claude"],
            msg_dir=self.msg_dir,
            stdin=json.dumps({"stop_hook_active": True}),
            env_extra={"DOCKIT_PANE": "1"},
        )
        self.assertEqual(res_loop.stdout.strip(), "")

    def test_shell_wrapper_executes(self) -> None:
        env = os.environ.copy()
        env["DOCKIT_MSG_DIR"] = str(self.msg_dir)
        env["DOCKIT_PANE"] = "0"
        res = subprocess.run(
            [str(MSG_BIN), "send", "1", "via wrapper"],
            text=True,
            capture_output=True,
            env=env,
            check=False,
        )
        self.assertEqual(res.returncode, 0, res.stderr)


class DenyPollingHookTest(unittest.TestCase):
    def _run_hook(self, command: str) -> subprocess.CompletedProcess[str]:
        payload = json.dumps({"tool_name": "Bash", "tool_input": {"command": command}})
        return subprocess.run(
            [sys.executable, str(DENY_POLLING_PY)],
            input=payload,
            text=True,
            capture_output=True,
            timeout=5.0,
            check=False,
        )

    def test_denies_tail_follow_and_file_polling_loop(self) -> None:
        res_tail = self._run_hook("tail -f /tmp/foo.log")
        self.assertEqual(res_tail.returncode, 0)
        body = json.loads(res_tail.stdout)
        self.assertEqual(body["hookSpecificOutput"]["permissionDecision"], "deny")

        res_loop = self._run_hook("while [ ! -f /tmp/done ]; do sleep 1; done")
        self.assertEqual(res_loop.returncode, 0)
        body = json.loads(res_loop.stdout)
        self.assertEqual(body["hookSpecificOutput"]["permissionDecision"], "deny")

    def test_allows_normal_commands_and_quoted_strings(self) -> None:
        for cmd in [
            "git diff",
            "python3 tests/test.py",
            "echo 'tail -f /tmp/x'",
            "tail -n 20 /tmp/foo.log",
            "tools/dev/msg watch 1",
        ]:
            res = self._run_hook(cmd)
            self.assertEqual(res.returncode, 0, cmd)
            self.assertEqual(res.stdout.strip(), "", f"unexpected deny for {cmd!r}")


if __name__ == "__main__":
    unittest.main()
