"""doc-kit Studio: the Playground bundler and the local editor server (dockit playground / dockit studio)."""

import hmac
import html
import http.server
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
from typing import Dict, List, Optional, Tuple

from . import paths
from .css import load_kit_css, minify_css
from .files import _guard_output_not_input, _resolve_output_path
from .interactive import is_interactive
from .page import _ENHANCE_JS
from .pdf import _find_browser

_STUDIO_MANIFEST = pathlib.Path("js") / "manifest.json"
_STUDIO_PLACEHOLDER_RE = re.compile(r"__(STUDIO_TOKEN|STUDIO_CSS|STUDIO_JS|KIT_CSS|KIT_JS)__")


class StudioAssetError(Exception):
    """A Studio template, stylesheet, script or manifest is missing or malformed."""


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
    """Return the Studio script load order from studio/js/manifest.json."""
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


def _bundle_studio_js(studio_dir: pathlib.Path) -> str:
    """Concatenate the Studio scripts in manifest order into one IIFE (they share one scope)."""
    chunks = []
    for name in _studio_js_modules(studio_dir):
        mod_path = studio_dir / "js" / name
        if not mod_path.is_file():
            raise StudioAssetError(f"Studio JS asset not found: {mod_path}")
        chunks.append(f"// --- {name} ---\n" + mod_path.read_text(encoding="utf-8"))
    return "(() => {\n" + "\n".join(chunks) + "\n})();"


def _build_playground_html(studio_token: str = "") -> str:
    """Inline kit.css, the kit JS, Studio CSS/JS and the API token into the Studio template.

    Every placeholder is substituted in a single pass over the template, so text that an
    inlined asset happens to contain is never treated as another placeholder.
    Raises StudioAssetError when an asset the template asks for is missing.
    """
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
        return re.sub(r"(?i)</script", r"<\/script", _bundle_studio_js(studio_dir))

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
    values = {name: producers[name]() for name in sorted(set(_STUDIO_PLACEHOLDER_RE.findall(raw)))}
    return _STUDIO_PLACEHOLDER_RE.sub(lambda m: values[m.group(1)], raw)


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


def make_studio_server(
    root_dir: pathlib.Path,
    active_file: Optional[pathlib.Path] = None,
    port: int = 0,
) -> Tuple[http.server.ThreadingHTTPServer, str]:
    """Create a hardened loopback-only HTTP server for local doc-kit Studio."""
    root_dir = root_dir.resolve()
    api_token = secrets.token_urlsafe(32)
    api_token_bytes = api_token.encode("ascii")
    # Built once up front so a broken checkout fails at startup, then rebuilt on every page
    # request (about 3 ms) so edits to studio/ show up on reload without restarting the server.
    _build_playground_html(studio_token=api_token)

    def resolve_allowed_md(raw_p: object) -> Optional[pathlib.Path]:
        if not isinstance(raw_p, str) or not raw_p or "\x00" in raw_p:
            return None
        if not os.path.isabs(raw_p):
            return None
        raw_path = pathlib.Path(raw_p)
        try:
            if raw_path.is_symlink():
                return None
            raw_rel = raw_path.relative_to(root_dir)
        except (OSError, ValueError):
            return None
        if not raw_rel.parts or any(part == ".." for part in raw_rel.parts):
            return None
        cur = root_dir
        try:
            for part in raw_rel.parts:
                cur = cur / part
                if cur.is_symlink():
                    return None
            cand = raw_path.resolve(strict=True)
            rel = cand.relative_to(root_dir)
        except (OSError, ValueError):
            return None
        if not rel.parts:
            return None
        if any(part.startswith(".") or part.casefold() in _STUDIO_EXCLUDED_DIRS for part in rel.parts):
            return None
        if cand.suffix.lower() not in _STUDIO_MD_EXTS:
            return None
        if not cand.is_file():
            return None
        return cand

    resolved_active: Optional[pathlib.Path] = None
    if active_file is not None:
        if active_file.is_symlink():
            raise ValueError(f"symlink files are not allowed: {active_file}")
        resolved_active = resolve_allowed_md(str(active_file.resolve()))
        if resolved_active is None:
            raise ValueError(f"unsupported or restricted file: {active_file}")

    def list_md() -> List[Dict[str, str]]:
        items: List[Dict[str, str]] = []
        for dirpath, dirnames, filenames in os.walk(root_dir, followlinks=False):
            dirnames[:] = sorted(
                d
                for d in dirnames
                if not d.startswith(".") and d.casefold() not in _STUDIO_EXCLUDED_DIRS and not (pathlib.Path(dirpath) / d).is_symlink()
            )
            for fname in sorted(filenames):
                if os.path.splitext(fname)[1].lower() not in _STUDIO_MD_EXTS:
                    continue
                cand = resolve_allowed_md(os.path.join(dirpath, fname))
                if cand is not None:
                    items.append({"name": str(cand.relative_to(root_dir)), "path": str(cand)})
                    if len(items) >= 300:
                        return items
        return items

    class StudioHandler(http.server.BaseHTTPRequestHandler):
        timeout = 10

        def log_message(self, fmt, *a):
            pass

        def _send(self, code: int, body: bytes, ctype: str, extra_headers: Optional[Dict[str, str]] = None):
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            if extra_headers:
                for k, v in extra_headers.items():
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
            if require_token:
                got = self.headers.get("X-Dockit-Token")
                if not got or not hmac.compare_digest(got.encode("latin-1", "replace"), api_token_bytes):
                    self._send(403, b"Forbidden", "text/plain")
                    return False
            return True

        def do_OPTIONS(self):
            self._send(405, b"Method Not Allowed", "text/plain")

        def do_GET(self):
            try:
                parsed = urllib.parse.urlparse(self.path)
                is_api = parsed.path.startswith("/__api/")
                if not self._check_origin_and_token(require_token=is_api):
                    return
                if parsed.path == "/__api/files":
                    files = list_md()
                    act = (
                        {"name": str(resolved_active.relative_to(root_dir)), "path": str(resolved_active)}
                        if resolved_active
                        else (files[0] if files else None)
                    )
                    payload = json.dumps({"root": root_dir.name, "files": files, "active": act}, ensure_ascii=False).encode("utf-8")
                    self._send(200, payload, "application/json; charset=utf-8")
                elif parsed.path == "/__api/file":
                    q = urllib.parse.parse_qs(parsed.query)
                    p = resolve_allowed_md(q.get("path", [""])[0])
                    if not p:
                        self._send(403, b"Forbidden", "text/plain")
                        return
                    self._send(200, p.read_bytes(), "text/plain; charset=utf-8")
                elif is_api:
                    self._send(404, b"Not found", "text/plain")
                else:
                    try:
                        page = _build_playground_html(studio_token=api_token).encode("utf-8")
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
            except (BrokenPipeError, ConnectionResetError):
                return
            except Exception:
                try:
                    self._send(500, b"Internal Server Error", "text/plain")
                except OSError:
                    pass

        def do_POST(self):
            try:
                parsed = urllib.parse.urlparse(self.path)
                if not self._check_origin_and_token(require_token=True):
                    return
                if parsed.path != "/__api/file":
                    self._send(404, b"Not found", "text/plain")
                    return
                if self.headers.get_content_type() != "application/json":
                    self._send(415, b"Unsupported Media Type", "text/plain")
                    return
                raw_len = self.headers.get("Content-Length")
                if raw_len is None:
                    self._send(400, b"Bad Request", "text/plain")
                    return
                len_str = raw_len.strip()
                if not (len_str.isascii() and len_str.isdigit()):
                    self._send(400, b"Bad Request", "text/plain")
                    return
                len_str = len_str.lstrip("0") or "0"
                if len(len_str) > 10:
                    self._send(413, b"Payload Too Large", "text/plain")
                    return
                length = int(len_str)
                if length > _STUDIO_MAX_POST_BYTES:
                    self._send(413, b"Payload Too Large", "text/plain")
                    return
                try:
                    raw_body = self.rfile.read(length)
                    if len(raw_body) != length:
                        self._send(400, b"Bad Request", "text/plain")
                        return
                    data = json.loads(raw_body.decode("utf-8"))
                except (OSError, UnicodeDecodeError, json.JSONDecodeError):
                    self._send(400, b"Bad Request", "text/plain")
                    return
                if not isinstance(data, dict):
                    self._send(400, b"Bad Request", "text/plain")
                    return
                raw_path = data.get("path")
                content = data.get("content")
                if not isinstance(raw_path, str) or not isinstance(content, str):
                    self._send(400, b"Bad Request", "text/plain")
                    return
                try:
                    content.encode("utf-8")
                except UnicodeEncodeError:
                    self._send(400, b"Bad Request", "text/plain")
                    return
                p = resolve_allowed_md(raw_path)
                if not p:
                    self._send(403, b"Forbidden", "text/plain")
                    return
                p.write_text(content, encoding="utf-8")
                self._send(200, b'{"ok":true}', "application/json; charset=utf-8")
            except (BrokenPipeError, ConnectionResetError):
                return
            except Exception:
                try:
                    self._send(500, b"Internal Server Error", "text/plain")
                except OSError:
                    pass

    server = http.server.ThreadingHTTPServer(("127.0.0.1", port), StudioHandler)
    return server, api_token


def serve_on_free_port(make, first: int):
    """`make(port)` on `first`, or the next port that is free (up to 50 tries), else any free port."""
    for port in range(first, first + 50):
        try:
            return make(port)
        except OSError:
            continue
    return make(0)


def open_in_browser(url: str, app_window: bool = False) -> None:
    """Open `url` for the person at the terminal; only ever called in interactive mode."""
    browser = _find_browser() if app_window else None
    if browser:
        subprocess.Popen([browser, f"--app={url}"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    else:
        webbrowser.open(url)


def cmd_studio(args) -> int:
    """Launch doc-kit Studio locally with real disk read/write for a folder or Markdown file."""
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
