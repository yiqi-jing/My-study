#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""一键实时大屏的自动演示流量（宿主机）。

链路：sim_attacks(发往 127.0.0.1:8080) → nginx / Flask 日志 → tail_to_kafka
      → Kafka → Spark → MySQL → 大屏。

演练源：24 个公网 IP 仅通过 X-Forwarded-For 标识日志来源（nginx realip /
Flask client_ip 记录），并不向这些地址发包。

配比（修正“每个源都爆破成功、成功登录 100%”的失真）：
  - 10 个源：只做目录扫描（RECON）
  -  6 个源：只做注入探测（EXPLOIT）
  -  6 个源：只做口令爆破失败（BRUTE，不跟成功登录）
  -  2 个源：完整链：扫描 → 爆破 → 成功登录 → 注入（含 AUTH）
首轮每源一次；之后循环只轮转 scan / inject / brute_fail，不再自动成功登录。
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

# Windows 下重定向 stdout 时默认可能是 GBK；日志里有 São Paulo 等字符，统一 UTF-8。
try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

# (IP, 国家 / 城市, 角色)。全部是真实公网 IP，只作为 XFF 演练身份，不是实际攻击者。
SOURCE_PROFILES = [
    ("8.8.8.8",         "US · Ashburn",     "scan"),
    ("1.1.1.1",         "AU · Brisbane",    "all"),
    ("77.88.8.8",       "RU · Moscow",      "brute_fail"),
    ("202.12.27.33",    "JP · Fujisawa",    "inject"),
    ("200.160.2.3",     "BR · Sao Paulo",   "scan"),
    ("196.216.2.1",     "ZA · Cape Town",   "brute_fail"),
    ("5.9.0.1",         "DE · Falkenstein", "scan"),
    ("195.186.1.1",     "CH · Bern",        "brute_fail"),
    ("9.9.9.9",         "US · Berkeley",    "inject"),
    ("61.8.0.1",        "AU · St Leonards", "scan"),
    ("94.140.14.14",    "CY · Limassol",    "inject"),
    ("76.76.2.0",       "CA · Toronto",     "scan"),
    ("185.228.169.9",   "PL · Warsaw",      "brute_fail"),
    ("168.126.63.1",    "KR · Jongno-gu",   "inject"),
    ("114.114.114.114", "CN · Jinan",       "scan"),
    ("193.0.14.129",    "NL · Amsterdam",   "brute_fail"),
    ("192.36.148.17",   "SE · Solna",       "inject"),
    ("199.7.83.42",     "PK · Islamabad",   "scan"),
    ("203.80.96.10",    "HK · Kwai Chung",  "brute_fail"),
    ("208.67.222.222",  "US · San Jose",    "scan"),
    ("180.76.76.76",    "CN · Beijing",     "scan"),
    ("210.220.163.82",  "KR · Seoul",       "scan"),
    ("203.119.1.1",     "JP · Chiyoda",     "all"),
    ("149.112.112.112", "US · Berkeley",    "inject"),
]
PUBLIC_SOURCES = [x[0] for x in SOURCE_PROFILES]

PROFILE_ARGS = {
    "scan": ["--scenario", "scan", "--count", "30"],
    "inject": ["--scenario", "sqli"],
    "brute_fail": ["--scenario", "brute", "--count", "15", "--no-success"],
    "all": ["--scenario", "all"],
}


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
    ap.add_argument("--seed-only", action="store_true", help="只发 24 个公网源 IP 的种子攻击后退出")
    ap.add_argument("--seed-start", type=int, default=1, help="种子从第 N 个源开始（1-based，断点续跑用）")
    ap.add_argument("--no-seed", action="store_true", help="跳过种子轮，直接从循环流量开始")
    ap.add_argument("--cycle-normal", type=int, default=20, help="循环中 normal 场景持续秒数（默认 20）")
    ap.add_argument("--cycle-sleep", type=int, default=5, help="循环每轮后的间隔秒数（默认 5）")
    args = ap.parse_args()

    print("[live_feed] start; sources=%d profile: scan=%d inject=%d brute_fail=%d all=%d" % (
        len(SOURCE_PROFILES),
        sum(1 for x in SOURCE_PROFILES if x[2] == "scan"),
        sum(1 for x in SOURCE_PROFILES if x[2] == "inject"),
        sum(1 for x in SOURCE_PROFILES if x[2] == "brute_fail"),
        sum(1 for x in SOURCE_PROFILES if x[2] == "all")), flush=True)
    if not args.no_seed:
        first = max(0, min(len(SOURCE_PROFILES), args.seed_start - 1))
        for i in range(first, len(SOURCE_PROFILES)):
            ip, where, role = SOURCE_PROFILES[i]
            print("[live_feed] seed %d/%d %s (%s) role=%s" % (i + 1, len(SOURCE_PROFILES), ip, where, role), flush=True)
            run(PROFILE_ARGS[role], xff=ip, tag="geo-" + ip.replace(".", "_"))
            time.sleep(1.0)
        print("[live_feed] geo seed done (start=%d)" % (first + 1), flush=True)
    if args.seed_only:
        return

    loop_sources = [(ip, role) for ip, _where, role in SOURCE_PROFILES if role != "all"]
    cycle = 0
    while True:
        cycle += 1
        print("[live_feed] cycle %d" % cycle, flush=True)
        run(["--scenario", "normal", "--duration", str(args.cycle_normal)], tag="normal")
        ip, role = loop_sources[(cycle - 1) % len(loop_sources)]
        run(PROFILE_ARGS[role], xff=ip, tag="geo-" + ip.replace(".", "_"))
        time.sleep(max(0, args.cycle_sleep))


if __name__ == "__main__":
    main()
