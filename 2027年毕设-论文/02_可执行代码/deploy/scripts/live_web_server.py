#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""实时大屏宿主机 Web 服务（静态页 + “脉冲 1 秒”接口）。

监听 127.0.0.1:8765（默认）：
  GET  /...                           -> web/ 下的 live.html、assets、screenshots
  POST /api/live/burst                -> 触发一次约 1 秒的本机混合攻击脉冲
       body: {"seconds": 1.0}          返回 {ok, job:{id,state,...}}
  GET  /api/live/burst/status?id=...  -> 查询脉冲状态/结果
  GET  /api/live/burst/config         -> 当前脉冲配置（容灾说明）

脉冲请求全部发到宿主机 127.0.0.1:8080（nginx），XFF 只是演练源日志身份；
不会连接任何演练公网 IP。替换原来 `python -m http.server`（只有静态文件，无法触发流量）。
"""
import argparse
import json
import os
import sys
import threading
import time
import uuid
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

CODE = os.path.dirname(os.path.dirname(HERE))
DEFAULT_WEB = os.path.join(CODE, "web")


def _load_burst():
    try:
        import live_burst
        return live_burst
    except Exception as exc:  # noqa: BLE001
        print("[live-web] live_burst import failed: %r" % (exc,), flush=True)
        return None


class BurstState:
    def __init__(self):
        self.lock = threading.Lock()
        self.job = None

    def snapshot(self):
        with self.lock:
            return dict(self.job) if self.job else None

    def start(self, seconds):
        with self.lock:
            if self.job and self.job.get("state") == "running":
                return 409, {"ok": False, "error": "burst already running", "job": dict(self.job)}
            job = {
                "id": uuid.uuid4().hex[:12],
                "state": "running",
                "seconds": seconds,
                "started_at": time.strftime("%Y-%m-%d %H:%M:%S"),
                "started_epoch": time.time(),
            }
            self.job = job
            jid = job["id"]
            out = dict(job)

        def work():
            lb = _load_burst()
            try:
                if lb is None:
                    raise RuntimeError("live_burst 不可用")
                res = lb.run_burst(seconds=seconds)
                res.update({"id": jid, "state": "done", "finished_epoch": time.time()})
                with self.lock:
                    if self.job and self.job.get("id") == jid:
                        self.job.update(res)
                print("[live-web] burst %s done sent=%s errors=%s elapsed_ms=%s sources=%s" % (
                    jid, res.get("sent"), res.get("errors"), res.get("elapsed_ms"), res.get("source_count")), flush=True)
            except Exception as exc:  # noqa: BLE001
                import traceback
                traceback.print_exc()
                with self.lock:
                    if self.job and self.job.get("id") == jid:
                        self.job.update({"state": "error", "error": repr(exc), "finished_epoch": time.time()})
                print("[live-web] burst %s error: %r" % (jid, exc), flush=True)

        threading.Thread(target=work, daemon=True).start()
        return 200, {"ok": True, "job": out}


def make_handler(web_dir, state):
    class Handler(SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=web_dir, **kwargs)

        def log_message(self, fmt, *args):
            # 保持简洁：只写 stdout，避免 stderr 里出现大量静态文件噪音。
            sys.stdout.write("[live-web] %s - %s\n" % (self.address_string(), fmt % args))
            sys.stdout.flush()

        def _json(self, code, obj):
            data = json.dumps(obj, ensure_ascii=False).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            try:
                self.wfile.write(data)
            except (BrokenPipeError, ConnectionResetError):
                pass

        def do_GET(self):
            u = urlsplit(self.path)
            if u.path == "/api/live/burst/status":
                q = parse_qs(u.query)
                job = state.snapshot()
                if q.get("id") and job and job.get("id") != q["id"][0]:
                    job = None
                return self._json(200, {"ok": True, "job": job})
            if u.path == "/api/live/burst/config":
                return self._json(200, {
                    "ok": True,
                    "seconds": [0.3, 3.0],
                    "default_seconds": 1.0,
                    "scan_sources": 4, "scan_paths": 30,
                    "inject_sources": 2, "inject_payloads": 12,
                    "brute_sources": 1, "brute_attempts": 8,
                    "target": "127.0.0.1:8080",
                    "note": "只向本机靶站发包；XFF 仅日志源身份；无成功登录",
                })
            return super().do_GET()

        def do_POST(self):
            u = urlsplit(self.path)
            if u.path != "/api/live/burst":
                return self._json(404, {"ok": False, "error": "not found"})
            try:
                n = int(self.headers.get("Content-Length") or 0)
                raw = self.rfile.read(min(n, 4096)) if n > 0 else b""
                body = json.loads(raw.decode("utf-8")) if raw else {}
                seconds = float(body.get("seconds", 1.0))
            except Exception:
                seconds = 1.0
            seconds = max(0.3, min(3.0, seconds))
            code, out = state.start(seconds)
            return self._json(code, out)

        def do_OPTIONS(self):
            self.send_response(204)
            self.send_header("Allow", "GET, POST, OPTIONS")
            self.end_headers()

    return Handler


def main():
    ap = argparse.ArgumentParser(description="实时大屏静态服务 + 脉冲接口")
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--bind", default="127.0.0.1")
    ap.add_argument("--web", default=DEFAULT_WEB)
    args = ap.parse_args()

    state = BurstState()

    class Server(ThreadingHTTPServer):
        allow_reuse_address = True
        daemon_threads = True

    httpd = Server((args.bind, args.port), make_handler(os.path.abspath(args.web), state))
    print("[live-web] serving %s on http://%s:%d  (POST /api/live/burst)" % (
        os.path.abspath(args.web), args.bind, args.port), flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()
