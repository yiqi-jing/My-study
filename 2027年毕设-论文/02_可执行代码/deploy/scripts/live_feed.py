#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""一键实时大屏的自动演示流量（宿主机）。

在真实链路上发请求 → 靶站日志 → nginx/Flask → tail_to_kafka → Kafka → Spark → MySQL。
首轮会轮流用 10 个公网源 IP 做 X-Forwarded-For 演练（用于全球攻击路线视图）；
之后不断 normal → all 轮转，保证事件时间 watermark 持续前进。
"""
import argparse
import os
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
DEPLOY = os.path.dirname(HERE)
SIM = os.path.join(HERE, "sim_attacks.py")
TRUTH_DIR = os.path.join(DEPLOY, "host", "logs", "truth")
TARGET = "http://127.0.0.1:8080"

# 都是真实公网 IP：只作为 X-Forwarded-For 的演练源身份，不向这些地址发送任何请求。
PUBLIC_SOURCES = [
    "8.8.8.8",        # US · Ashburn
    "1.1.1.1",        # AU · Brisbane
    "77.88.8.8",      # RU · Moscow
    "202.12.27.33",   # JP · Fujisawa
    "200.160.2.3",    # BR · Sao Paulo
    "196.216.2.1",    # ZA · Cape Town
    "5.9.0.1",        # DE · Falkenstein
    "195.186.1.1",    # CH · Bern
    "9.9.9.9",        # US · Berkeley
    "61.8.0.1",       # AU · St Leonards
]


def run(extra, xff=None, tag="live"):
    "运行一次 sim_attacks；返回 exit code。"
    os.makedirs(TRUTH_DIR, exist_ok=True)
    truth = os.path.join(TRUTH_DIR, "live-feed-%s.jsonl" % tag)
    cmd = [sys.executable, SIM, "--target", TARGET, "--truth", truth] + list(extra)
    if xff:
        cmd += ["--xff", xff]
    env = dict(os.environ)
    env["PYTHONIOENCODING"] = "utf-8"
    print("[live_feed] %s xff=%s" % (" ".join(extra), xff or "-"), flush=True)
    try:
        return subprocess.call(cmd, cwd=DEPLOY, env=env)
    except Exception as exc:
        print("[live_feed] error: %r" % (exc,), flush=True)
        return 1


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--seed-only", action="store_true", help="只发 10 个公网源 IP 的种子攻击后退出")
    ap.add_argument("--no-seed", action="store_true", help="跳过种子轮，直接进入 normal/all 循环")
    ap.add_argument("--cycle-normal", type=int, default=60, help="循环中 normal 场景持续秒数")
    args = ap.parse_args()

    print("[live_feed] start; sources=%d" % len(PUBLIC_SOURCES), flush=True)
    if not args.no_seed:
        for i, ip in enumerate(PUBLIC_SOURCES):
            print("[live_feed] seed %d/%d" % (i + 1, len(PUBLIC_SOURCES)), flush=True)
            run(["--scenario", "all"], xff=ip, tag="geo-" + ip.replace(".", "_"))
            time.sleep(1.0)
        print("[live_feed] geo seed done", flush=True)
    if args.seed_only:
        return

    cycle = 0
    while True:
        cycle += 1
        print("[live_feed] cycle %d" % cycle, flush=True)
        run(["--scenario", "normal", "--duration", str(args.cycle_normal)], tag="normal")
        ip = PUBLIC_SOURCES[(cycle - 1) % len(PUBLIC_SOURCES)]
        run(["--scenario", "all"], xff=ip, tag="geo-" + ip.replace(".", "_"))
        run(["--scenario", "normal", "--duration", str(args.cycle_normal)], tag="normal")
        time.sleep(10)


if __name__ == "__main__":
    main()
