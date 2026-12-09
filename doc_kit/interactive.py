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
_LOCALE_VARIABLES_BY_PRIORITY = ("LC_ALL", "LC_MESSAGES", "LANG")
_YES_ANSWERS_INCLUDING_ENTER = ("", "y", "yes", "はい")
_NO_ANSWERS = ("n", "no", "いいえ")
_QUIT_ANSWERS_INCLUDING_ENTER = ("", "0", "q", "quit", "exit")
_EXIT_CODES_THAT_ARE_NOT_A_FAILURE = (0, 1)


def is_interactive() -> bool:
    if "CI" in os.environ:
        return False
    try:
        return sys.stdin.isatty() and sys.stdout.isatty()
    except (AttributeError, ValueError):
        return False


def ui_lang(env: Optional[Mapping[str, str]] = None) -> str:
    env = os.environ if env is None else env
    for key in _LOCALE_VARIABLES_BY_PRIORITY:
        value = env.get(key)
        if value:
            return "ja" if value.lower().startswith("ja") else "en"
    return "en"


class _Terminal:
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


def _fold_fullwidth_digits_and_case(text: str) -> str:
    return unicodedata.normalize("NFKC", text).strip().lower()


def _unquote_typed_or_dragged_path(text: str) -> str:
    text = text.strip()
    if len(text) >= 2 and text[0] == text[-1] and text[0] in "'\"":
        return text[1:-1]
    if "\\ " in text:
        return text.replace("\\ ", " ")
    return text


def _existing_file_at_typed_path(text: str, cwd: pathlib.Path) -> Optional[pathlib.Path]:
    text = _unquote_typed_or_dragged_path(text)
    if not text:
        return None
    p = pathlib.Path(text).expanduser()
    if not p.is_absolute():
        p = cwd / p
    return p if p.is_file() else None


def _newest_visible_files_first(cwd: pathlib.Path, exts: Sequence[str]) -> List[pathlib.Path]:
    try:
        found = [p for p in cwd.iterdir() if p.is_file() and p.suffix.lower() in exts and not p.name.startswith(".")]
    except OSError:
        found = []
    return sorted(found, key=lambda p: p.stat().st_mtime, reverse=True)[:_PICKER_LIMIT]


def pick_file(term: _Terminal, cwd: pathlib.Path, exts: Sequence[str]) -> Optional[pathlib.Path]:
    shown_exts = " / ".join(exts)
    files = _newest_visible_files_first(cwd, exts)
    if not files:
        term.say(term.t["none_here"].format(exts=shown_exts))
        return _ask_typed_path_until_found_or_back(term, cwd, exts)
    while True:
        answer = _show_numbered_files_and_ask(term, files, shown_exts)
        if not answer:
            return None
        chosen = _file_for_menu_answer(term, answer, files, cwd, exts)
        if chosen:
            return chosen


def _show_numbered_files_and_ask(term: _Terminal, files: List[pathlib.Path], shown_exts: str) -> str:
    t = term.t
    term.say(t["pick"].format(exts=shown_exts), bold=True)
    for i, f in enumerate(files, 1):
        term.say(f"  {i}) {f.name}")
    term.say(f"  p) {t['type_path']}")
    term.say(f"  Enter) {t['back']}")
    return term.ask(t["choose"])


def _file_for_menu_answer(
    term: _Terminal, answer: str, files: List[pathlib.Path], cwd: pathlib.Path, exts: Sequence[str]
) -> Optional[pathlib.Path]:
    pick = _fold_fullwidth_digits_and_case(answer)
    if pick == "p":
        return _ask_typed_path_until_found_or_back(term, cwd, exts)
    if not pick.isdigit():
        return _check_typed(term, answer, cwd, exts)
    if 1 <= int(pick) <= len(files):
        return files[int(pick) - 1]
    term.say(term.t["again"])
    return None


def _ask_typed_path_until_found_or_back(term: _Terminal, cwd: pathlib.Path, exts: Sequence[str]) -> Optional[pathlib.Path]:
    while True:
        answer = term.ask(term.t["path"])
        if not answer:
            return None
        chosen = _check_typed(term, answer, cwd, exts)
        if chosen:
            return chosen


def _check_typed(term: _Terminal, answer: str, cwd: pathlib.Path, exts: Sequence[str]) -> Optional[pathlib.Path]:
    p = _existing_file_at_typed_path(answer, cwd)
    if p is None:
        term.say(term.t["not_found"].format(path=answer))
        return None
    if p.suffix.lower() not in exts:
        term.say(term.t["wrong_kind"].format(exts=" / ".join(exts)))
        return None
    return p


def ask_yes(term: _Terminal, question: str) -> bool:
    while True:
        answer = _fold_fullwidth_digits_and_case(term.ask(question))
        if answer in _YES_ANSWERS_INCLUDING_ENTER:
            return True
        if answer in _NO_ANSWERS:
            return False
        term.say(term.t["yes_no"])


def tell_written(plain: str, path: pathlib.Path, size: int) -> None:
    if is_interactive():
        print(_TEXT[ui_lang()]["done"].format(name=path.name, kb=size / 1024), flush=True)
    else:
        print(plain, flush=True)


def need_file(cmd: str, exts: Sequence[str], example: str) -> str:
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


def _exit_code_of(exc: SystemExit) -> int:
    if isinstance(exc.code, str):
        print(exc.code, file=sys.stderr)
        return 1
    return exc.code or 0


def _run_and_report_failure(term: _Terminal, run: Callable[[List[str]], int], argv: List[str]) -> int:
    try:
        rc = run(argv)
    except SystemExit as exc:
        rc = _exit_code_of(exc)
    if rc not in _EXIT_CODES_THAT_ARE_NOT_A_FAILURE:
        term.say(term.t["failed"])
    return rc


def _short(folder: pathlib.Path) -> str:
    home = pathlib.Path.home()
    try:
        return "~/" + str(folder.relative_to(home)) if folder != home else "~"
    except ValueError:
        return str(folder)


def _html_output_for_imported_late_because_cli_imports_this_module(src: pathlib.Path) -> pathlib.Path:
    from .cli import html_output_for

    return html_output_for(src)


class _MenuSession:
    def __init__(
        self,
        term: _Terminal,
        run: Callable[[List[str]], int],
        cwd: pathlib.Path,
        open_file: Callable[[pathlib.Path], None],
    ) -> None:
        self.term, self.run, self.cwd, self.open_file = term, run, cwd, open_file

    def _run(self, *argv: str) -> int:
        return _run_and_report_failure(self.term, self.run, list(argv))

    def _offer_to_open(self, rc: int, result: pathlib.Path) -> None:
        if rc not in _EXIT_CODES_THAT_ARE_NOT_A_FAILURE or not result.is_file():
            return
        if ask_yes(self.term, self.term.t["open"].format(name=result.name)):
            self.open_file(result)

    def open_studio(self) -> None:
        self.term.say(self.term.t["studio_stop"])
        self._run("studio", str(self.cwd))

    def make_html(self) -> None:
        src = pick_file(self.term, self.cwd, _MD)
        if src:
            self._offer_to_open(self._run("html", str(src)), _html_output_for_imported_late_because_cli_imports_this_module(src))

    def make_pdf(self) -> None:
        src = pick_file(self.term, self.cwd, _MD + _HTML)
        if src:
            self._offer_to_open(self._run("pdf", str(src)), src.with_suffix(".pdf"))

    def convert_confluence(self) -> None:
        src = pick_file(self.term, self.cwd, _MD + _HTML + (".xml",))
        if src:
            self._run("confluence", str(src))

    def start_new_document(self) -> None:
        name = self.term.ask(self.term.t["name"]) or "doc.md"
        self._run("new", str(self.cwd / name))

    def check_document(self) -> None:
        src = pick_file(self.term, self.cwd, _MD + _HTML)
        if src:
            self._run("check", str(src))


_MENU_ACTIONS_BY_NUMBER = {
    "1": _MenuSession.open_studio,
    "2": _MenuSession.make_html,
    "3": _MenuSession.make_pdf,
    "4": _MenuSession.convert_confluence,
    "5": _MenuSession.start_new_document,
    "6": _MenuSession.check_document,
}


def _show_menu_until_quit(session: _MenuSession) -> int:
    term, t = session.term, session.term.t
    while True:
        term.say(t["title"].format(folder=_short(session.cwd)), bold=True)
        for i, item in enumerate(t["items"], 1):
            term.say(f"  {i}) {item}")
        term.say(f"  0) {t['quit']}")
        choice = _fold_fullwidth_digits_and_case(term.ask(t["choose"]))
        if choice in _QUIT_ANSWERS_INCLUDING_ENTER:
            return 0
        action = _MENU_ACTIONS_BY_NUMBER.get(choice)
        if action is None:
            term.say(t["again"])
            continue
        action(session)
        term.say()


def run_menu(
    inp: TextIO,
    out: TextIO,
    run: Callable[[List[str]], int],
    cwd: Optional[pathlib.Path] = None,
    lang: Optional[str] = None,
    open_file: Callable[[pathlib.Path], None] = open_with_os,
) -> int:
    cwd = (cwd or pathlib.Path.cwd()).resolve()
    term = _Terminal(inp, out, lang or ui_lang())
    try:
        return _show_menu_until_quit(_MenuSession(term, run, cwd, open_file))
    except EOFError:
        return 0
