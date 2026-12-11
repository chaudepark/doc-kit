import hmac
import html
import http.server
import itertools
import json
import os
import pathlib
import re
import secrets
import subprocess
import sys
import time
import urllib.parse
import webbrowser
from typing import Callable, Dict, Iterator, List, Optional, Tuple

from . import paths
from .css import load_kit_css, minify_css
from .files import _guard_output_not_input, _resolve_output_path
from .interactive import is_interactive
from .page import _ENHANCE_JS
from .pdf import _find_browser

_STUDIO_MANIFEST = pathlib.Path("js") / "manifest.json"
_STUDIO_PLACEHOLDER_RE = re.compile(r"__(STUDIO_TOKEN|STUDIO_CSS|STUDIO_JS|KIT_CSS|KIT_JS)__")


class StudioAssetError(Exception):
    pass


_STUDIO_MD_EXTS = frozenset({".md", ".markdown"})
_STUDIO_EXCLUDED_DIRS = frozenset({"node_modules", "target", "dist"})
_STUDIO_MAX_POST_BYTES = 16 * 1024 * 1024


def _is_repo_checkout() -> bool:
    return paths.SRC_CSS_PATH.is_file()


def _resolve_studio_dir() -> Optional[pathlib.Path]:
    if (paths.STUDIO_DIR / "index.html").is_file():
        return paths.STUDIO_DIR
    return None


def _studio_js_modules(studio_dir: pathlib.Path) -> List[str]:
    manifest = studio_dir / _STUDIO_MANIFEST
    try:
        data = json.loads(manifest.read_text(encoding="utf-8"))
    except FileNotFoundError:
        raise StudioAssetError(f"Studio JS manifest not found: {manifest}") from None
    except (OSError, ValueError) as exc:
        raise StudioAssetError(f"Studio JS manifest is unreadable: {manifest}: {exc}") from None
    modules = data.get("modules") if isinstance(data, dict) else None
    if (
        not isinstance(modules, list)
        or not modules
        or not all(isinstance(m, str) and re.fullmatch(r"[a-z][a-z0-9_-]*\.js", m) for m in modules)
        or len(set(modules)) != len(modules)
    ):
        raise StudioAssetError(f"Studio JS manifest must list unique plain *.js file names under 'modules': {manifest}")
    return modules


_MODULE_EXPORT_STATEMENT = re.compile(r"(?m)^export \{[^}]*\};\n?")


def classic_script_source(module_source: str) -> str:
    return _MODULE_EXPORT_STATEMENT.sub("", module_source)


def _bundle_studio_js_into_one_shared_scope(studio_dir: pathlib.Path) -> str:
    chunks = []
    for name in _studio_js_modules(studio_dir):
        mod_path = studio_dir / "js" / name
        if not mod_path.is_file():
            raise StudioAssetError(f"Studio JS asset not found: {mod_path}")
        chunks.append(f"// --- {name} ---\n" + classic_script_source(mod_path.read_text(encoding="utf-8")))
    return "(() => {\n" + "\n".join(chunks) + "\n})();"


def _build_playground_html(studio_token: str = "") -> str:
    studio_dir = _resolve_studio_dir()
    tpl_path = studio_dir / "index.html" if studio_dir else None
    if tpl_path is None or not tpl_path.is_file():
        raise StudioAssetError(f"Studio template not found: {tpl_path or 'studio/index.html'}")
    raw = tpl_path.read_text(encoding="utf-8")

    def studio_css() -> str:
        if studio_dir is None or not (studio_dir / "styles" / "studio.css").is_file():
            raise StudioAssetError("Studio stylesheet asset not found: studio/styles/studio.css")
        css = minify_css((studio_dir / "styles" / "studio.css").read_text(encoding="utf-8"))
        return re.sub(r"(?i)</style", r"<\/style", css)

    def studio_js() -> str:
        if studio_dir is None:
            raise StudioAssetError("Studio JS assets not found: studio/js/")
        return re.sub(r"(?i)</script", r"<\/script", _bundle_studio_js_into_one_shared_scope(studio_dir))

    def kit_css() -> str:
        if not (paths.KIT_CSS_PATH.exists() or paths.SRC_CSS_PATH.exists()):
            raise StudioAssetError("kit.css not found")
        return re.sub(r"(?i)</script", r"<\/script", load_kit_css())

    producers = {
        "STUDIO_TOKEN": lambda: html.escape(studio_token, quote=True),
        "STUDIO_CSS": studio_css,
        "STUDIO_JS": studio_js,
        "KIT_CSS": kit_css,
        "KIT_JS": lambda: re.sub(r"(?i)</script", r"<\/script", _ENHANCE_JS),
    }
    inlined_asset_by_placeholder = {name: producers[name]() for name in sorted(set(_STUDIO_PLACEHOLDER_RE.findall(raw)))}
    return _substitute_every_placeholder_in_one_pass(raw, inlined_asset_by_placeholder)


def _substitute_every_placeholder_in_one_pass(template: str, inlined_asset_by_placeholder: Dict[str, str]) -> str:
    return _STUDIO_PLACEHOLDER_RE.sub(lambda m: inlined_asset_by_placeholder[m.group(1)], template)


def _is_loopback_host(host_header: Optional[str], port: int) -> bool:
    if not host_header:
        return False
    h = host_header.strip().lower()
    allowed = {f"127.0.0.1:{port}", f"localhost:{port}"}
    if port == 80:
        allowed.update({"127.0.0.1", "localhost"})
    return h in allowed


def _is_allowed_origin(origin_header: Optional[str], port: int) -> bool:
    if origin_header is None:
        return True
    o = origin_header.strip().lower()
    allowed = {f"http://127.0.0.1:{port}", f"http://localhost:{port}"}
    if port == 80:
        allowed.update({"http://127.0.0.1", "http://localhost"})
    return o in allowed


def cmd_playground(args) -> int:
    t0 = time.perf_counter()
    if args.out:
        out = _resolve_output_path(args.out, pathlib.Path("playground.html"), "playground.html", "playground")
    elif _is_repo_checkout():
        out = paths.REPO_ROOT / "docs" / "playground.html"
    else:
        sys.exit("dockit playground: -o <out.html> is required outside a doc-kit checkout")
    studio_dir = _resolve_studio_dir()
    if studio_dir is not None:
        _guard_output_not_input(out, [studio_dir / "index.html"], "playground")
    try:
        out_html = _build_playground_html()
    except StudioAssetError as exc:
        sys.exit(f"dockit playground: {exc}")
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(out_html, encoding="utf-8")
    ms = (time.perf_counter() - t0) * 1000.0
    print(f"built playground {out} ({len(out_html.encode('utf-8')) / 1024:.1f} KB) in {ms:.2f}ms")
    return 0


class _RequestRejected(Exception):
    def __init__(self, status: int, reason: bytes) -> None:
        super().__init__(status, reason)
        self.status, self.reason = status, reason


_NOT_FOUND = (404, b"Not found")
_FORBIDDEN = (403, b"Forbidden")
_BAD_REQUEST = (400, b"Bad Request")
_UNSUPPORTED_MEDIA_TYPE = (415, b"Unsupported Media Type")
_PAYLOAD_TOO_LARGE = (413, b"Payload Too Large")
_MAX_CONTENT_LENGTH_DIGITS = 10
_STUDIO_MAX_LISTED_FILES = 300


def _is_absolute_path_text(raw_p: object) -> bool:
    if not isinstance(raw_p, str) or not raw_p or "\x00" in raw_p:
        return False
    return os.path.isabs(raw_p)


def _relative_to_root_unless_symlink(root_dir: pathlib.Path, raw_path: pathlib.Path) -> Optional[pathlib.Path]:
    try:
        if raw_path.is_symlink():
            return None
        return raw_path.relative_to(root_dir)
    except (OSError, ValueError):
        return None


def _has_symlinked_component(root_dir: pathlib.Path, relative_parts: Tuple[str, ...]) -> bool:
    cur = root_dir
    for part in relative_parts:
        cur = cur / part
        if cur.is_symlink():
            return True
    return False


def _resolve_through_real_directories(
    root_dir: pathlib.Path, raw_path: pathlib.Path, raw_rel: pathlib.Path
) -> Optional[Tuple[pathlib.Path, pathlib.Path]]:
    try:
        if _has_symlinked_component(root_dir, raw_rel.parts):
            return None
        cand = raw_path.resolve(strict=True)
        return cand, cand.relative_to(root_dir)
    except (OSError, ValueError):
        return None


def _is_visible_markdown_file(cand: pathlib.Path, rel: pathlib.Path) -> bool:
    if not rel.parts:
        return False
    if any(part.startswith(".") or part.casefold() in _STUDIO_EXCLUDED_DIRS for part in rel.parts):
        return False
    if cand.suffix.lower() not in _STUDIO_MD_EXTS:
        return False
    return cand.is_file()


def _resolve_allowed_md(root_dir: pathlib.Path, raw_p: object) -> Optional[pathlib.Path]:
    if not _is_absolute_path_text(raw_p):
        return None
    raw_path = pathlib.Path(raw_p)
    raw_rel = _relative_to_root_unless_symlink(root_dir, raw_path)
    if raw_rel is None or not raw_rel.parts or ".." in raw_rel.parts:
        return None
    resolved = _resolve_through_real_directories(root_dir, raw_path, raw_rel)
    if resolved is None:
        return None
    cand, rel = resolved
    return cand if _is_visible_markdown_file(cand, rel) else None


def _visible_real_subdirectories(dirpath: str, dirnames: List[str]) -> List[str]:
    return sorted(
        d
        for d in dirnames
        if not d.startswith(".") and d.casefold() not in _STUDIO_EXCLUDED_DIRS and not (pathlib.Path(dirpath) / d).is_symlink()
    )


def _markdown_items_in_directory(root_dir: pathlib.Path, dirpath: str, filenames: List[str]) -> Iterator[Dict[str, str]]:
    for fname in sorted(filenames):
        if os.path.splitext(fname)[1].lower() not in _STUDIO_MD_EXTS:
            continue
        cand = _resolve_allowed_md(root_dir, os.path.join(dirpath, fname))
        if cand is not None:
            yield {"name": str(cand.relative_to(root_dir)), "path": str(cand)}


def _list_markdown_files(root_dir: pathlib.Path) -> List[Dict[str, str]]:
    items: List[Dict[str, str]] = []
    for dirpath, dirnames, filenames in os.walk(root_dir, followlinks=False):
        dirnames[:] = _visible_real_subdirectories(dirpath, dirnames)
        room_left = _STUDIO_MAX_LISTED_FILES - len(items)
        items.extend(itertools.islice(_markdown_items_in_directory(root_dir, dirpath, filenames), room_left))
        if len(items) >= _STUDIO_MAX_LISTED_FILES:
            return items
    return items


def _resolve_active_file(root_dir: pathlib.Path, active_file: Optional[pathlib.Path]) -> Optional[pathlib.Path]:
    if active_file is None:
        return None
    if active_file.is_symlink():
        raise ValueError(f"symlink files are not allowed: {active_file}")
    resolved_active = _resolve_allowed_md(root_dir, str(active_file.resolve()))
    if resolved_active is None:
        raise ValueError(f"unsupported or restricted file: {active_file}")
    return resolved_active


def _fail_at_startup_if_studio_assets_are_broken(api_token: str) -> None:
    _build_playground_html(studio_token=api_token)


class _StudioRequestHandler(http.server.BaseHTTPRequestHandler):
    timeout = 10
    studio_root: pathlib.Path
    studio_active_file: Optional[pathlib.Path]
    studio_api_token: str

    def log_message(self, fmt, *a):
        pass

    def _send(self, code: int, body: bytes, ctype: str, extra_headers: Optional[Dict[str, str]] = None):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        for k, v in (extra_headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def _check_origin_and_token(self, require_token: bool) -> bool:
        actual_port = self.server.server_address[1]
        if not _is_loopback_host(self.headers.get("Host"), actual_port):
            self._send(403, b"Forbidden", "text/plain")
            return False
        if not _is_allowed_origin(self.headers.get("Origin"), actual_port):
            self._send(403, b"Forbidden", "text/plain")
            return False
        if require_token and not self._has_api_token():
            self._send(403, b"Forbidden", "text/plain")
            return False
        return True

    def _has_api_token(self) -> bool:
        got = self.headers.get("X-Dockit-Token")
        return bool(got) and hmac.compare_digest(got.encode("latin-1", "replace"), self.studio_api_token.encode("ascii"))

    def _send_internal_server_error_unless_disconnected(self) -> None:
        try:
            self._send(500, b"Internal Server Error", "text/plain")
        except OSError:
            pass

    def _respond_or_send_rejection(self, respond: Callable[[], None]) -> None:
        try:
            respond()
        except _RequestRejected as rejection:
            self._send(rejection.status, rejection.reason, "text/plain")

    def _respond_reporting_unexpected_errors(self, respond: Callable[[], None]) -> None:
        try:
            self._respond_or_send_rejection(respond)
        except (BrokenPipeError, ConnectionResetError):
            return
        except Exception:
            self._send_internal_server_error_unless_disconnected()

    def do_OPTIONS(self):
        self._send(405, b"Method Not Allowed", "text/plain")

    def do_GET(self):
        self._respond_reporting_unexpected_errors(self._respond_to_get)

    def do_POST(self):
        self._respond_reporting_unexpected_errors(self._respond_to_post)

    def _respond_to_get(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        is_api = parsed.path.startswith("/__api/")
        if not self._check_origin_and_token(require_token=is_api):
            return
        if parsed.path == "/__api/files":
            self._send_file_list()
            return
        if parsed.path == "/__api/file":
            self._send_file_content(parsed.query)
            return
        if is_api:
            raise _RequestRejected(*_NOT_FOUND)
        self._send_freshly_built_studio_page()

    def _send_file_list(self) -> None:
        root_dir, resolved_active = self.studio_root, self.studio_active_file
        files = _list_markdown_files(root_dir)
        if resolved_active:
            act = {"name": str(resolved_active.relative_to(root_dir)), "path": str(resolved_active)}
        else:
            act = files[0] if files else None
        payload = json.dumps({"root": root_dir.name, "files": files, "active": act}, ensure_ascii=False).encode("utf-8")
        self._send(200, payload, "application/json; charset=utf-8")

    def _send_file_content(self, query: str) -> None:
        q = urllib.parse.parse_qs(query)
        p = _resolve_allowed_md(self.studio_root, q.get("path", [""])[0])
        if not p:
            raise _RequestRejected(*_FORBIDDEN)
        self._send(200, p.read_bytes(), "text/plain; charset=utf-8")

    def _send_freshly_built_studio_page(self) -> None:
        try:
            page = _build_playground_html(studio_token=self.studio_api_token).encode("utf-8")
        except StudioAssetError as exc:
            self._send(500, f"doc-kit Studio assets are broken: {exc}".encode("utf-8"), "text/plain; charset=utf-8")
            return
        self._send(
            200,
            page,
            "text/html; charset=utf-8",
            extra_headers={
                "Content-Security-Policy": "frame-ancestors 'none'",
                "X-Frame-Options": "DENY",
            },
        )

    def _respond_to_post(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        if not self._check_origin_and_token(require_token=True):
            return
        if parsed.path != "/__api/file":
            raise _RequestRejected(*_NOT_FOUND)
        if self.headers.get_content_type() != "application/json":
            raise _RequestRejected(*_UNSUPPORTED_MEDIA_TYPE)
        data = self._read_json_object(self._declared_content_length())
        raw_path, content = _path_and_utf8_content(data)
        p = _resolve_allowed_md(self.studio_root, raw_path)
        if not p:
            raise _RequestRejected(*_FORBIDDEN)
        p.write_text(content, encoding="utf-8")
        self._send(200, b'{"ok":true}', "application/json; charset=utf-8")

    def _declared_content_length(self) -> int:
        raw_len = self.headers.get("Content-Length")
        if raw_len is None:
            raise _RequestRejected(*_BAD_REQUEST)
        len_str = raw_len.strip()
        if not (len_str.isascii() and len_str.isdigit()):
            raise _RequestRejected(*_BAD_REQUEST)
        len_str = len_str.lstrip("0") or "0"
        if len(len_str) > _MAX_CONTENT_LENGTH_DIGITS:
            raise _RequestRejected(*_PAYLOAD_TOO_LARGE)
        length = int(len_str)
        if length > _STUDIO_MAX_POST_BYTES:
            raise _RequestRejected(*_PAYLOAD_TOO_LARGE)
        return length

    def _read_json_object(self, length: int) -> Dict[str, object]:
        try:
            raw_body = self.rfile.read(length)
            if len(raw_body) != length:
                raise _RequestRejected(*_BAD_REQUEST)
            data = json.loads(raw_body.decode("utf-8"))
        except (OSError, UnicodeDecodeError, json.JSONDecodeError):
            raise _RequestRejected(*_BAD_REQUEST) from None
        if not isinstance(data, dict):
            raise _RequestRejected(*_BAD_REQUEST)
        return data


def _path_and_utf8_content(data: Dict[str, object]) -> Tuple[str, str]:
    raw_path = data.get("path")
    content = data.get("content")
    if not isinstance(raw_path, str) or not isinstance(content, str):
        raise _RequestRejected(*_BAD_REQUEST)
    try:
        content.encode("utf-8")
    except UnicodeEncodeError:
        raise _RequestRejected(*_BAD_REQUEST) from None
    return raw_path, content


def make_studio_server(
    root_dir: pathlib.Path,
    active_file: Optional[pathlib.Path] = None,
    port: int = 0,
) -> Tuple[http.server.ThreadingHTTPServer, str]:
    root_dir = root_dir.resolve()
    api_token = secrets.token_urlsafe(32)
    _fail_at_startup_if_studio_assets_are_broken(api_token)
    resolved_active = _resolve_active_file(root_dir, active_file)

    class StudioHandler(_StudioRequestHandler):
        studio_root = root_dir
        studio_active_file = resolved_active
        studio_api_token = api_token

    server = http.server.ThreadingHTTPServer(("127.0.0.1", port), StudioHandler)
    return server, api_token


_PORTS_TRIED_BEFORE_ANY_FREE_PORT = 50
_ANY_FREE_PORT = 0


def serve_on_free_port(make, first: int):
    for port in range(first, first + _PORTS_TRIED_BEFORE_ANY_FREE_PORT):
        try:
            return make(port)
        except OSError:
            continue
    return make(_ANY_FREE_PORT)


def open_in_browser(url: str, app_window: bool = False) -> None:
    browser = _find_browser() if app_window else None
    if browser:
        subprocess.Popen([browser, f"--app={url}"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    else:
        webbrowser.open(url)


def cmd_studio(args) -> int:
    raw_target = pathlib.Path(args.target) if args.target else pathlib.Path.cwd()
    if not raw_target.exists():
        sys.exit(f"dockit studio: path not found: {raw_target}")
    if raw_target.is_symlink() and raw_target.is_file():
        sys.exit(f"dockit studio: symlink files are not allowed: {raw_target}")
    target = raw_target.resolve()
    root_dir = target.parent if target.is_file() else target
    active_file = target if target.is_file() else None
    try:
        server, _token = serve_on_free_port(lambda port: make_studio_server(root_dir, active_file=active_file, port=port), 4174)
    except (ValueError, StudioAssetError) as exc:
        sys.exit(f"dockit studio: {exc}")
    actual_port = server.server_address[1]
    url = f"http://127.0.0.1:{actual_port}"
    print(f"[studio] editing {root_dir} at {url} (Ctrl+C to stop)", flush=True)
    if is_interactive():
        open_in_browser(url, app_window=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n[studio] stopped")
    finally:
        server.server_close()
    return 0
