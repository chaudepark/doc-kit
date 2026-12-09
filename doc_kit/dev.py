import html
import http.server
import pathlib
import queue
import sys
import threading
import time
import urllib.parse
from typing import Dict, List, Optional, Tuple

from . import paths
from .css import load_kit_css, minify_css
from .interactive import is_interactive, need_file
from .page import build_markdown_file
from .studio import _is_allowed_origin, _is_loopback_host, open_in_browser, serve_on_free_port

_RELOAD_JS = "<script>new EventSource('/__events').onmessage=()=>location.reload();</script>"
_LOOPBACK_ADDRESS = "127.0.0.1"
_RELOAD_EVENTS_PATH = "/__events"
_RELOAD_QUEUE_POLL_SECONDS = 0.05
_NO_FILE_SIGNATURE = (0, 0)
_PREVIEW_PAGE_HEADERS = {
    "Content-Security-Policy": "frame-ancestors 'none'",
    "X-Frame-Options": "DENY",
}
_CLIENT_DISCONNECT_ERRORS = (BrokenPipeError, ConnectionResetError, OSError)
_FILE_BRIEFLY_MISSING_DURING_ATOMIC_SAVE = OSError


def build_error_page(src: pathlib.Path, exc: BaseException) -> str:
    detail = html.escape(f"{type(exc).__name__}: {exc}")
    return (
        '<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>dockit preview: build failed</title></head>'
        f"<body><main><h1>dockit preview: build failed</h1><p>{html.escape(src.name)} did not build:</p><pre>{detail}</pre>"
        f"<p>Fix the file and save it; this page reloads by itself.</p></main>{_RELOAD_JS}</body></html>\n"
    )


def _file_signature(path: pathlib.Path) -> Tuple[int, int]:
    st = path.stat()
    return (st.st_mtime_ns, st.st_size)


def _source_kit_css_signature() -> Tuple[int, int]:
    return _file_signature(paths.SRC_CSS_PATH) if paths.SRC_CSS_PATH.exists() else _NO_FILE_SIGNATURE


def _preview_kit_css() -> str:
    return minify_css(paths.SRC_CSS_PATH.read_text(encoding="utf-8")) if paths.SRC_CSS_PATH.exists() else load_kit_css()


class _LivePreview:
    def __init__(self, src: pathlib.Path, poll_interval: float, quiet: bool):
        self.src = src
        self.poll_interval = poll_interval
        self.quiet = quiet
        self.reload_queues: List[queue.Queue] = []
        self.lock = threading.Lock()
        self.stop_event = threading.Event()
        self.page_html = ""
        self.source_signature = _NO_FILE_SIGNATURE
        self.kit_css_signature = _NO_FILE_SIGNATURE

    def _set_page_html(self, page_html: str) -> None:
        with self.lock:
            self.page_html = page_html

    def current_page_bytes(self) -> bytes:
        with self.lock:
            return self.page_html.encode("utf-8")

    def _show_build_failure_until_next_save(self, exc: Exception) -> None:
        self._set_page_html(build_error_page(self.src, exc))
        print(f"[preview] {self.src.name} did not build: {type(exc).__name__}: {exc}", file=sys.stderr, flush=True)

    def rebuild(self) -> None:
        kit = _preview_kit_css()
        t0 = time.perf_counter()
        try:
            rendered = build_markdown_file(self.src, kit_css=kit, dev_reload=True)
        except Exception as exc:
            self._show_build_failure_until_next_save(exc)
            return
        self._set_page_html(rendered)
        if not self.quiet:
            ms = (time.perf_counter() - t0) * 1000.0
            print(f"[preview] rebuilt {self.src.name} in {ms:.2f}ms", flush=True)

    def rebuild_and_record_signatures(self) -> None:
        self.rebuild()
        self.source_signature = _file_signature(self.src)
        self.kit_css_signature = _source_kit_css_signature()

    def open_reload_queue(self) -> queue.Queue:
        reload_queue: queue.Queue = queue.Queue()
        with self.lock:
            self.reload_queues.append(reload_queue)
        return reload_queue

    def close_reload_queue(self, reload_queue: queue.Queue) -> None:
        with self.lock:
            if reload_queue in self.reload_queues:
                self.reload_queues.remove(reload_queue)

    def _tell_every_client_to_reload(self) -> None:
        with self.lock:
            for reload_queue in list(self.reload_queues):
                reload_queue.put("reload")

    def _rebuild_and_notify_if_changed(self) -> None:
        source_signature = _file_signature(self.src)
        kit_css_signature = _source_kit_css_signature()
        if (source_signature, kit_css_signature) == (self.source_signature, self.kit_css_signature):
            return
        self.source_signature, self.kit_css_signature = source_signature, kit_css_signature
        self.rebuild()
        self._tell_every_client_to_reload()

    def _poll_once_and_keep_watching_on_error(self) -> None:
        try:
            self._rebuild_and_notify_if_changed()
        except _FILE_BRIEFLY_MISSING_DURING_ATOMIC_SAVE:
            pass
        except Exception as exc:
            print(f"[preview] watching {self.src.name}: {type(exc).__name__}: {exc}", file=sys.stderr, flush=True)

    def watch_until_stopped(self) -> None:
        while not self.stop_event.wait(self.poll_interval):
            self._poll_once_and_keep_watching_on_error()


class _PreviewRequestHandler(http.server.BaseHTTPRequestHandler):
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

    def _check_loopback_request(self) -> bool:
        actual_port = self.server.server_address[1]
        if not _is_loopback_host(self.headers.get("Host"), actual_port):
            self._send(403, b"Forbidden", "text/plain")
            return False
        if not _is_allowed_origin(self.headers.get("Origin"), actual_port):
            self._send(403, b"Forbidden", "text/plain")
            return False
        return True

    def do_OPTIONS(self):
        self._send(405, b"Method Not Allowed", "text/plain")

    def do_GET(self):
        try:
            self._answer_get()
        except _CLIENT_DISCONNECT_ERRORS:
            pass

    def _answer_get(self) -> None:
        if not self._check_loopback_request():
            return
        if urllib.parse.urlparse(self.path).path == _RELOAD_EVENTS_PATH:
            self._stream_reload_events()
            return
        page = self.server.live_preview.current_page_bytes()
        self._send(200, page, "text/html; charset=utf-8", extra_headers=_PREVIEW_PAGE_HEADERS)

    def _stream_reload_events(self) -> None:
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        live_preview = self.server.live_preview
        reload_queue = live_preview.open_reload_queue()
        try:
            self._forward_reload_messages(reload_queue, live_preview.stop_event)
        except _CLIENT_DISCONNECT_ERRORS:
            pass
        finally:
            live_preview.close_reload_queue(reload_queue)

    def _forward_reload_messages(self, reload_queue: queue.Queue, stop_event: threading.Event) -> None:
        while not stop_event.is_set():
            try:
                msg = reload_queue.get(timeout=_RELOAD_QUEUE_POLL_SECONDS)
            except queue.Empty:
                continue
            self.wfile.write(f"data: {msg}\n\n".encode("utf-8"))
            self.wfile.flush()


class _PreviewHTTPServer(http.server.ThreadingHTTPServer):
    def __init__(self, port: int, live_preview: _LivePreview):
        self.live_preview = live_preview
        super().__init__((_LOOPBACK_ADDRESS, port), _PreviewRequestHandler)


def make_dev_server(
    src: pathlib.Path,
    port: int = 0,
    poll_interval: float = 0.12,
    quiet: bool = False,
) -> Tuple[http.server.ThreadingHTTPServer, threading.Event, threading.Thread]:
    live_preview = _LivePreview(src.resolve(), poll_interval, quiet)
    live_preview.rebuild_and_record_signatures()
    server = _PreviewHTTPServer(port, live_preview)
    watcher = threading.Thread(target=live_preview.watch_until_stopped, daemon=True)
    watcher.start()
    return server, live_preview.stop_event, watcher


def cmd_preview(args) -> int:
    raw_in = args.input or need_file("preview", (".md", ".markdown"), "guide.md")
    src = pathlib.Path(raw_in).resolve()
    if not src.exists():
        sys.exit(f"dockit preview: file not found: {src}")
    server, stop_event, watcher = serve_on_free_port(lambda port: make_dev_server(src, port=port), 4173)
    url = f"http://127.0.0.1:{server.server_address[1]}"
    print(f"[preview] serving {src.name} at {url} (Ctrl+C to stop)", flush=True)
    if is_interactive():
        open_in_browser(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n[preview] stopped")
    finally:
        stop_event.set()
        server.server_close()
        watcher.join(timeout=2)
    return 0
