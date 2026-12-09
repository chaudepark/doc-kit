"""dockit preview: the live-reload preview server."""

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


def build_error_page(src: pathlib.Path, exc: BaseException) -> str:
    """What the browser shows while the file does not build: the error, and the reload hook for the next save."""
    detail = html.escape(f"{type(exc).__name__}: {exc}")
    return (
        '<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>dockit preview: build failed</title></head>'
        f"<body><main><h1>dockit preview: build failed</h1><p>{html.escape(src.name)} did not build:</p><pre>{detail}</pre>"
        f"<p>Fix the file and save it; this page reloads by itself.</p></main>{_RELOAD_JS}</body></html>\n"
    )


def make_dev_server(
    src: pathlib.Path,
    port: int = 0,
    poll_interval: float = 0.12,
    quiet: bool = False,
) -> Tuple[http.server.ThreadingHTTPServer, threading.Event, threading.Thread]:
    """Create a hardened loopback-only live-reload HTTP server for `dockit preview`."""
    src = src.resolve()
    clients: List[queue.Queue] = []
    lock = threading.Lock()
    stop_event = threading.Event()
    state = {"html": "", "sig": (0, 0), "css_sig": (0, 0)}

    def file_sig(path: pathlib.Path) -> Tuple[int, int]:
        st = path.stat()
        return (st.st_mtime_ns, st.st_size)

    def rebuild():
        kit = minify_css(paths.SRC_CSS_PATH.read_text(encoding="utf-8")) if paths.SRC_CSS_PATH.exists() else load_kit_css()
        t0 = time.perf_counter()
        try:
            rendered = build_markdown_file(src, kit_css=kit, dev_reload=True)
        except Exception as exc:  # a bad save must not stop the watcher: show it, wait for the next save
            with lock:
                state["html"] = build_error_page(src, exc)
            print(f"[preview] {src.name} did not build: {type(exc).__name__}: {exc}", file=sys.stderr, flush=True)
            return
        with lock:
            state["html"] = rendered
        if not quiet:
            ms = (time.perf_counter() - t0) * 1000.0
            print(f"[preview] rebuilt {src.name} in {ms:.2f}ms", flush=True)

    rebuild()
    state["sig"] = file_sig(src)
    state["css_sig"] = file_sig(paths.SRC_CSS_PATH) if paths.SRC_CSS_PATH.exists() else (0, 0)

    def watch():
        while not stop_event.wait(poll_interval):
            try:
                sig = file_sig(src)
                csig = file_sig(paths.SRC_CSS_PATH) if paths.SRC_CSS_PATH.exists() else (0, 0)
                if sig != state["sig"] or csig != state["css_sig"]:
                    state["sig"], state["css_sig"] = sig, csig
                    rebuild()
                    with lock:
                        for q in list(clients):
                            q.put("reload")
            except OSError:  # the file is briefly missing during an editor's atomic save
                pass
            except Exception as exc:  # anything else: report it and keep watching
                print(f"[preview] watching {src.name}: {type(exc).__name__}: {exc}", file=sys.stderr, flush=True)

    class Handler(http.server.BaseHTTPRequestHandler):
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
                if not self._check_loopback_request():
                    return
                parsed = urllib.parse.urlparse(self.path)
                if parsed.path == "/__events":
                    self.send_response(200)
                    self.send_header("Content-Type", "text/event-stream")
                    self.send_header("Cache-Control", "no-store")
                    self.send_header("X-Content-Type-Options", "nosniff")
                    self.end_headers()
                    q: queue.Queue = queue.Queue()
                    with lock:
                        clients.append(q)
                    try:
                        while not stop_event.is_set():
                            try:
                                msg = q.get(timeout=0.05)
                            except queue.Empty:
                                continue
                            self.wfile.write(f"data: {msg}\n\n".encode("utf-8"))
                            self.wfile.flush()
                    except (BrokenPipeError, ConnectionResetError, OSError):
                        pass
                    finally:
                        with lock:
                            if q in clients:
                                clients.remove(q)
                else:
                    with lock:
                        data = state["html"].encode("utf-8")
                    self._send(
                        200,
                        data,
                        "text/html; charset=utf-8",
                        extra_headers={
                            "Content-Security-Policy": "frame-ancestors 'none'",
                            "X-Frame-Options": "DENY",
                        },
                    )
            except (BrokenPipeError, ConnectionResetError, OSError):
                pass

    server = http.server.ThreadingHTTPServer(("127.0.0.1", port), Handler)
    watcher = threading.Thread(target=watch, daemon=True)
    watcher.start()
    return server, stop_event, watcher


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
