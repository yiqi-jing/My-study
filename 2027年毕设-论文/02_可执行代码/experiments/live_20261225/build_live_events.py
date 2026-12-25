#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把 10_to_lake 导出的真实 events 转成 40_offline_experiment 的输入格式。
label 只从攻击 truth 文件按 (src_ip, 分钟) 匹配，NORMAL stage 不当正样本。
"""
import argparse
import json
import os
import sys
from collections import defaultdict, Counter
from datetime import datetime

TRUTH_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "deploy", "host", "logs", "truth")
ATTACK_STAGES = {"RECON", "BRUTE", "AUTH", "EXPLOIT", "PIVOT"}


def _epoch(s):
    return datetime.fromisoformat(str(s).replace("Z", "+00:00")).timestamp()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--events", required=True)
    ap.add_argument("--truth-dir", default=TRUTH_DIR)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()

    truth = defaultdict(set)
    tfiles = 0; trows = 0
    for fn in sorted(os.listdir(args.truth_dir)):
        if not fn.endswith(".jsonl") or "normal" in fn:
            continue
        for line in open(os.path.join(args.truth_dir, fn), encoding="utf-8"):
            line = line.strip()
            if not line: continue
            try: o = json.loads(line)
            except Exception: continue
            st = (o.get("stage") or "").upper()
            if st not in ATTACK_STAGES: continue
            key = (str(o.get("src_ip") or "?"), int(_epoch(o.get("ts")) // 60))
            truth[key].add(st); trows += 1
        tfiles += 1

    events = []
    labeled = 0; access = 0; login = 0
    for line in open(args.events, encoding="utf-8"):
        line = line.strip()
        if not line: continue
        e = json.loads(line)
        ep = _epoch(e.get("event_ts"))
        key = (str(e.get("src_ip") or "?"), int(ep // 60))
        sts = sorted(truth.get(key) or []) if (e.get("log_type") == "access") else []
        if sts: labeled += 1
        ev = {
            "ts": ep, "type": e.get("log_type") or "access", "ip": e.get("src_ip"),
            "method": e.get("method"), "path": e.get("path") or "/",
            "template": e.get("path_template"), "status": e.get("status"),
            "bytes": e.get("bytes"), "ua": e.get("ua") or "", "rt": e.get("rt"),
            "eventType": e.get("event_type"), "session": e.get("session_id"),
            "user": e.get("user_name"),
            "stage": ",".join(sts) if sts else None,
            "chainId": (str(e.get("src_ip")) + ":" + str(int(ep // 60))) if sts else None,
        }
        events.append(ev)
        if (e.get("log_type") == "access"): access += 1
        elif (e.get("log_type") == "login"): login += 1

    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump({"events": events}, f, ensure_ascii=False)
    print("truth_files=%d truth_rows=%d labeled_access=%d events=%d access=%d login=%d" % (
        tfiles, trows, labeled, len(events), access, login))
    print("labeled_stages=", dict(Counter(x for v in truth.values() for x in v)))


if __name__ == "__main__":
    main()
