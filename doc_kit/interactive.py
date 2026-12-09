"""The two ways dockit runs: with a person at a terminal (it may ask), or from a script, CI or a skill (it never asks).

With a person there, plain `dockit` is a numbered menu and a command run without its file asks for one with
the same picker. Everything here reads and writes the streams it is given, so it is tested with fake ones.
"""

import os
import pathlib
import sys
import unicodedata
import webbrowser
from typing import Callable, List, Mapping, Optional, Sequence, TextIO

_TEXT = {
    "ja": {
        "title": "doc-kit — 何をしますか？（フォルダ: {folder}）",
        "items": (
            "Studio を開く（エディタで書く）",
            "HTML にする",
            "PDF にする",
            "Confluence と変換する",
            "新しい文書を作る",
            "文章をチェックする",
        ),
        "quit": "終わる",
        "choose": "番号を入れて Enter: ",
        "again": "その番号はありません。もう一度どうぞ。",
        "pick": "どのファイルにしますか？（{exts}、新しい順）",
        "type_path": "パスを入力する（ファイルをここにドラッグしても OK）",
        "back": "もどる",
        "none_here": "このフォルダには {exts} のファイルがありません。",
        "path": "ファイルのパス（Enter でもどる）: ",
        "not_found": "見つかりません: {path}",
        "wrong_kind": "このファイルは使えません。{exts} のファイルを選んでください。",
        "open": "できあがった {name} を開きますか？ [Y/n]: ",
        "yes_no": "y か n で答えてください。",
        "name": "ファイル名（Enter で doc.md）: ",
        "failed": "うまくいきませんでした（上のメッセージを見てください）。",
        "studio_stop": "Studio を止めるときは Ctrl+C を押します。",
        "done": "できました: {name}（{kb:.1f} KB）",
    },
    "en": {
        "title": "doc-kit — what would you like to do? (folder: {folder})",
        "items": (
            "Open Studio (write in the editor)",
            "Make HTML",
            "Make PDF",
            "Convert to / from Confluence",
            "Start a new document",
            "Check a document",
        ),
        "quit": "Quit",
        "choose": "Type a number and press Enter: ",
        "again": "There is no such choice. Please try again.",
        "pick": "Which file? ({exts}, newest first)",
        "type_path": "Type a path (or drag a file here)",
        "back": "Back",
        "none_here": "There are no {exts} files in this folder.",
        "path": "Path to the file (Enter to go back): ",
        "not_found": "Not found: {path}",
        "wrong_kind": "That file cannot be used here. Pick a {exts} file.",
        "open": "Open {name} now? [Y/n]: ",
        "yes_no": "Please answer y or n.",
        "name": "File name (Enter for doc.md): ",
        "failed": "That did not work (see the message above).",
        "studio_stop": "Press Ctrl+C to stop Studio.",
        "done": "Done: {name} ({kb:.1f} KB)",
    },
}

_MD = (".md", ".markdown")
_HTML = (".html", ".htm")
_PICKER_LIMIT = 20


def is_interactive() -> bool:
    """A person is there: stdin and stdout are terminals and `CI` is not set."""
    if "CI" in os.environ:
        return False
    try:
        return sys.stdin.isatty() and sys.stdout.isatty()
    except (AttributeError, ValueError):
        return False


def ui_lang(env: Optional[Mapping[str, str]] = None) -> str:
    """`ja` when the locale (LC_ALL, then LC_MESSAGES, then LANG) is Japanese, else `en`."""
    env = os.environ if env is None else env
    for key in ("LC_ALL", "LC_MESSAGES", "LANG"):
        value = env.get(key)
        if value:
            return "ja" if value.lower().startswith("ja") else "en"
    return "en"


class _Terminal:
    """Asks and tells on the given streams; end of input (Ctrl-D) raises EOFError."""

    def __init__(self, inp: TextIO, out: TextIO, lang: str) -> None:
        self.inp, self.out, self.t = inp, out, _TEXT[lang]
        try:
            self.color = out.isatty() and "NO_COLOR" not in os.environ
        except (AttributeError, ValueError):
            self.color = False

    def say(self, text: str = "", bold: bool = False) -> None:
        if bold and self.color:
            text = f"\033[1m{text}\033[0m"
        self.out.write(text + "\n")
        self.out.flush()

    def ask(self, prompt: str) -> str:
        self.out.write(prompt)
        self.out.flush()
        line = self.inp.readline()
        if not line:
            self.out.write("\n")
            raise EOFError
        return line.strip()


def _choice(text: str) -> str:
    """A menu answer as typed on any keyboard: full-width digits from a Japanese IME count."""
    return unicodedata.normalize("NFKC", text).strip().lower()


def _as_path(text: str, cwd: pathlib.Path) -> Optional[pathlib.Path]:
    """A typed or dragged path (quoted, or with shell-escaped spaces) to an existing file."""
    text = text.strip()
    if len(text) >= 2 and text[0] == text[-1] and text[0] in "'\"":
        text = text[1:-1]
    elif "\\ " in text:
        text = text.replace("\\ ", " ")
    if not text:
        return None
    p = pathlib.Path(text).expanduser()
    if not p.is_absolute():
        p = cwd / p
    return p if p.is_file() else None


def pick_file(term: _Terminal, cwd: pathlib.Path, exts: Sequence[str]) -> Optional[pathlib.Path]:
    """A numbered list of the folder's matching files (newest first, at most 20), or a typed path; None to go back."""
    t = term.t
    shown_exts = " / ".join(exts)
    try:
        found = [p for p in cwd.iterdir() if p.is_file() and p.suffix.lower() in exts and not p.name.startswith(".")]
    except OSError:
        found = []
    files = sorted(found, key=lambda p: p.stat().st_mtime, reverse=True)[:_PICKER_LIMIT]
    while True:
        if files:
            term.say(t["pick"].format(exts=shown_exts), bold=True)
            for i, f in enumerate(files, 1):
                term.say(f"  {i}) {f.name}")
            term.say(f"  p) {t['type_path']}")
            term.say(f"  Enter) {t['back']}")
            answer = term.ask(t["choose"])
            if not answer:
                return None
            pick = _choice(answer)
            if pick.isdigit():
                if 1 <= int(pick) <= len(files):
                    return files[int(pick) - 1]
                term.say(t["again"])
                continue
            if pick != "p":
                chosen = _check_typed(term, answer, cwd, exts)
                if chosen:
                    return chosen
                continue
        else:
            term.say(t["none_here"].format(exts=shown_exts))
        while True:
            answer = term.ask(t["path"])
            if not answer:
                if files:
                    break
                return None
            chosen = _check_typed(term, answer, cwd, exts)
            if chosen:
                return chosen


def _check_typed(term: _Terminal, answer: str, cwd: pathlib.Path, exts: Sequence[str]) -> Optional[pathlib.Path]:
    p = _as_path(answer, cwd)
    if p is None:
        term.say(term.t["not_found"].format(path=answer))
        return None
    if p.suffix.lower() not in exts:
        term.say(term.t["wrong_kind"].format(exts=" / ".join(exts)))
        return None
    return p


def ask_yes(term: _Terminal, question: str) -> bool:
    """Yes unless the person says no; Enter means yes."""
    while True:
        answer = _choice(term.ask(question))
        if answer in ("", "y", "yes", "はい"):
            return True
        if answer in ("n", "no", "いいえ"):
            return False
        term.say(term.t["yes_no"])


def tell_written(plain: str, path: pathlib.Path, size: int) -> None:
    """One line per written file: in the person's language at a terminal, the stable `plain` line for scripts."""
    if is_interactive():
        print(_TEXT[ui_lang()]["done"].format(name=path.name, kb=size / 1024), flush=True)
    else:
        print(plain, flush=True)


def need_file(cmd: str, exts: Sequence[str], example: str) -> str:
    """The file a command was run without: asked for at a terminal, a usage error (exit 2) anywhere else."""
    if not is_interactive():
        print(f"dockit {cmd}: which file? e.g. dockit {cmd} {example}", file=sys.stderr)
        sys.exit(2)
    try:
        chosen = pick_file(_Terminal(sys.stdin, sys.stdout, ui_lang()), pathlib.Path.cwd(), exts)
    except EOFError:
        chosen = None
    if chosen is None:
        sys.exit(0)
    return str(chosen)


def open_with_os(path: pathlib.Path) -> None:
    webbrowser.open(path.resolve().as_uri())


def _run(term: _Terminal, run: Callable[[List[str]], int], argv: List[str]) -> int:
    """Run one command from the menu; its failure is reported and the menu goes on."""
    try:
        rc = run(argv)
    except SystemExit as exc:
        if isinstance(exc.code, str):
            print(exc.code, file=sys.stderr)
            rc = 1
        else:
            rc = exc.code or 0
    if rc not in (0, 1):
        term.say(term.t["failed"])
    return rc


def _short(folder: pathlib.Path) -> str:
    home = pathlib.Path.home()
    try:
        return "~/" + str(folder.relative_to(home)) if folder != home else "~"
    except ValueError:
        return str(folder)


def run_menu(
    inp: TextIO,
    out: TextIO,
    run: Callable[[List[str]], int],
    cwd: Optional[pathlib.Path] = None,
    lang: Optional[str] = None,
    open_file: Callable[[pathlib.Path], None] = open_with_os,
) -> int:
    """Plain `dockit` at a terminal: pick what to do by number, then the file; 0, q, Enter or Ctrl-D quits."""
    from .cli import html_output_for  # cli imports this module: import at call time

    cwd = (cwd or pathlib.Path.cwd()).resolve()
    term = _Terminal(inp, out, lang or ui_lang())
    t = term.t

    def offer_to_open(rc: int, result: pathlib.Path) -> None:
        if rc in (0, 1) and result.is_file() and ask_yes(term, t["open"].format(name=result.name)):
            open_file(result)

    try:
        while True:
            term.say(t["title"].format(folder=_short(cwd)), bold=True)
            for i, item in enumerate(t["items"], 1):
                term.say(f"  {i}) {item}")
            term.say(f"  0) {t['quit']}")
            choice = _choice(term.ask(t["choose"]))
            if choice in ("", "0", "q", "quit", "exit"):
                return 0
            if choice == "1":
                term.say(t["studio_stop"])
                _run(term, run, ["studio", str(cwd)])
            elif choice == "2":
                src = pick_file(term, cwd, _MD)
                if src:
                    offer_to_open(_run(term, run, ["html", str(src)]), html_output_for(src))
            elif choice == "3":
                src = pick_file(term, cwd, _MD + _HTML)
                if src:
                    offer_to_open(_run(term, run, ["pdf", str(src)]), src.with_suffix(".pdf"))
            elif choice == "4":
                src = pick_file(term, cwd, _MD + _HTML + (".xml",))
                if src:
                    _run(term, run, ["confluence", str(src)])
            elif choice == "5":
                name = term.ask(t["name"]) or "doc.md"
                _run(term, run, ["new", str(cwd / name)])
            elif choice == "6":
                src = pick_file(term, cwd, _MD + _HTML)
                if src:
                    _run(term, run, ["check", str(src)])
            else:
                term.say(t["again"])
                continue
            term.say()
    except EOFError:
        return 0
