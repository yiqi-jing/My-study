#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""“脉冲 1 秒”真实攻击流量（宿主机）。

被 live_web_server 的 POST /api/live/burst 调用，也可直接命令行运行：
    python live_burst.py --seconds 1 --workers 12

做什么：
  - 从 live_feed 的 24 个演练源里按角色随机抽源：
    4 个 scan 源 × 30 条敏感路径（GET）
    2 个 inject 源 × 12 条 SQLi/XSS/穿越载荷（GET /search?q=…）
    1 个 brute_fail 源 × 8 次错误口令登录（POST /login，不带成功登录）
  - 用线程池在约 1 秒内把这些请求打到本机 nginx http://127.0.0.1:8080；
    请求带演练 X-Forwarded-For，随后沿 access.log / login.jsonl → tail_to_kafka → Kafka。
  - 不向任何公网 IP 发包；不引入登录成功（不会增加 R_BRUTE_SUCCESS）。
"""
import argparse
import json
import os
import random
import string
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from urllib.parse import urlencode

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

from live_feed import SOURCE_PROFILES  # noqa: E402
from sim_attacks import (  # noqa: E402
    Client, SCAN_PATHS, SQLI_PAYLOADS, XSS_PAYLOADS, TRAVERSAL,
    UA_SCAN, UA_DIRSEARCH, UA_SQLMAP,
)

TARGET = "http://127.0.0.1:8080"
SCAN_SOURCE_N = 4
SCAN_PATH_N = 30
INJECT_SOURCE_N = 2
BRUTE_SOURCE_N = 1
BRUTE_ATTEMPT_N = 8


def _role_ips(role):
    return [ip for ip, _where, r in SOURCE_PROFILES if r == role]


def _inject_path(payload):
    # 与 sim_attacks.scenario_sqli 的修复保持一致：穿越载荷放进 q，避免 nginx 400 丢 XFF。
    if payload.startswith("..") or payload.startswith("/static"):
        return "/search?q=" + payload
    return "/search?" + urlencode({"q": payload})


def build_plan(seed=None):
    rng = random.Random(seed)
    scan_ips = rng.sample(_role_ips("scan"), min(SCAN_SOURCE_N, len(_role_ips("scan"))))
    inject_ips = rng.sample(_role_ips("inject"), min(INJECT_SOURCE_N, len(_role_ips("inject"))))
    brute_ips = rng.sample(_role_ips("brute_fail"), min(BRUTE_SOURCE_N, len(_role_ips("brute_fail"))))

    tasks = []
    for ip in scan_ips:
        for p in rng.sample(SCAN_PATHS, min(SCAN_PATH_N, len(SCAN_PATHS))):
            tasks.append(("scan", ip, p))
    for ip in inject_ips:
        for p in SQLI_PAYLOADS + XSS_PAYLOADS + TRAVERSAL:
            tasks.append(("inject", ip, p))
    for ip in brute_ips:
        for _ in range(BRUTE_ATTEMPT_N):
            tasks.append(("brute", ip, None))
    rng.shuffle(tasks)
    return tasks, {
        "scan": scan_ips, "inject": inject_ips, "brute_fail": brute_ips,
    }


def _do_one(client, kind, payload, rng):
    if kind == "scan":
        ua = UA_SCAN if rng.random() < 0.65 else UA_DIRSEARCH
        st, _ = client.request("GET", payload, headers={"User-Agent": ua})
        return kind, st
    if kind == "inject":
        st, _ = client.request("GET", _inject_path(payload), headers={"User-Agent": UA_SQLMAP})
        return kind, st
    # brute：只用错误口令（错误口令长度 8，随机小写；不做正确登录）
    pw = "".join(rng.choice(string.ascii_lowercase) for _ in range(8))
    st, _sid = client.login("admin", pw)
    return kind, st


def run_burst(seconds=1.0, workers=12, seed=None):
    seconds = max(0.3, min(3.0, float(seconds)))
    workers = max(1, min(32, int(workers)))
    tasks, picks = build_plan(seed)
    clients = {}
    for ip in {t[1] for t in tasks}:
        clients[ip] = Client(TARGET, xff=ip, timeout=2.5)
    t0 = time.perf_counter()
    deadline = t0 + seconds * 1.25
    rng = random.Random()
    by_kind = {"scan": 0, "inject": 0, "brute": 0}
    codes = {}
    errors = 0
    sent = 0
    skipped = 0

    def call(task):
        kind, ip, payload = task
        if time.perf_counter() > deadline:
            return kind, None
        st = _do_one(clients[ip], kind, payload, rng)[1]
        return kind, st

    futs = []
    with ThreadPoolExecutor(max_workers=workers) as ex:
        # 把 152 个请求均匀铺在约 seconds 秒内（约 6.6ms 一个），形成持续的短脉冲而不是 120ms 的瞬时尖刺。
        n = max(1, len(tasks))
        for i, t in enumerate(tasks):
            wait = (t0 + seconds * i / max(1, n - 1)) - time.perf_counter()
            if wait > 0:
                time.sleep(wait)
            if time.perf_counter() > deadline:
                skipped += 1
                continue
            futs.append(ex.submit(call, t))
        for f in as_completed(futs):
            kind, st = f.result()
            if st is None:
                skipped += 1
                continue
            sent += 1
            by_kind[kind] = by_kind.get(kind, 0) + 1
            codes[str(st)] = codes.get(str(st), 0) + 1
            if not st:
                errors += 1

    elapsed = time.perf_counter() - t0
    srcs = []
    for role, ips in picks.items():
        srcs.extend(ips)
    return {
        "ok": True,
        "target": TARGET,
        "seconds": seconds,
        "planned": len(tasks),
        "sent": sent,
        "skipped": skipped,
        "errors": errors,
        "elapsed_ms": int(round(elapsed * 1000)),
        "sources": srcs,
        "source_count": len(set(srcs)),
        "picks": picks,
        "by_kind": by_kind,
        "status_codes": codes,
        "success_logins": 0,
        "done_at": time.strftime("%Y-%m-%d %H:%M:%S"),
    }


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description="向本机靶站发送一次约 1 秒的混合攻击脉冲")
    ap.add_argument("--seconds", type=float, default=1.0)
    ap.add_argument("--workers", type=int, default=12)
    ap.add_argument("--seed", type=int, default=None)
    a = ap.parse_args()
    res = run_burst(seconds=a.seconds, workers=a.workers, seed=a.seed)
    print(json.dumps(res, ensure_ascii=False, indent=2))
