#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""实时链刷新器（node1，常驻）：从 MySQL alert 读全量告警 -> chain_core.build_chains -> MySQL。

不依赖 Spark 作业：给 node1 venv 的 sys.path 补上 SPARK_HOME/python 与 py4j/pyspark zip 后，
直接复用 03 的 chain_core 纯 Python 状态机（与 30_chain.py 同一份实现）。

用法：/export/server/venv-logdet/bin/python deploy/scripts/live_chain_updater.py --interval 15
"""
import argparse
import glob
import json
import os
import subprocess
import sys
import time
import traceback
from datetime import timedelta, timezone

import mysql.connector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, "/export/logdet/spark_jobs")
os.environ.setdefault("SPARK_HOME", "/export/server/spark")
sys.path.insert(0, "/export/server/spark/python")
for _z in glob.glob("/export/server/spark/python/lib/*.zip"):
    sys.path.insert(0, _z)
import chain_core as cc  # noqa: E402

TZ = timezone(timedelta(hours=8))


def _row_to_alert(r):
    ev = r.get("evidence")
    if isinstance(ev, (bytes, bytearray)):
        ev = ev.decode("utf-8", "replace")
    if isinstance(ev, str):
        try:
            ev = json.loads(ev)
        except Exception:
            pass
    ts = r.get("ts")
    if hasattr(ts, "replace"):
        try:
            ts = ts.replace(tzinfo=TZ).timestamp()
        except Exception:
            pass
    return {
        "alert_uid": r.get("alert_uid"), "ts": ts, "src_ip": r.get("src_ip"),
        "category": r.get("category"), "rule_id": r.get("rule_id"),
        "engine": r.get("engine"), "severity": r.get("severity"),
        "path_template": r.get("path_template"), "evidence": ev,
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--interval", type=int, default=15)
    ap.add_argument("--idle-sec", type=int, default=1800)
    ap.add_argument("--outdir", default="/export/logdet/chains_demo_20261225")
    ap.add_argument("--mysql-host", default="127.0.0.1")
    ap.add_argument("--mysql-user", default="logdet")
    ap.add_argument("--mysql-password", default="logdet_2027")
    ap.add_argument("--mysql-database", default="logdet")
    args = ap.parse_args()
    os.makedirs(args.outdir, exist_ok=True)
    out_json = os.path.join(args.outdir, "chains.json")
    last_sig = None
    print("[chain-live] started, interval=%ss idle=%ss" % (args.interval, args.idle_sec), flush=True)
    while True:
        try:
            conn = mysql.connector.connect(host=args.mysql_host, user=args.mysql_user,
                                           password=args.mysql_password, database=args.mysql_database)
            cur = conn.cursor(dictionary=True)
            cur.execute("""SELECT id, alert_uid, ts, src_ip, category, rule_id, engine,
                                  severity, path_template, evidence
                           FROM alert ORDER BY ts, id""")
            rows = cur.fetchall()
            cur.close(); conn.close()
            sig = (len(rows), max([int(r["id"]) for r in rows], default=0),
                   str(rows[-1]["ts"]) if rows else "")
            if sig != last_sig:
                alerts = [_row_to_alert(r) for r in rows]
                chains = cc.build_chains(alerts, idle_sec=args.idle_sec)
                with open(out_json, "w", encoding="utf-8") as f:
                    json.dump(chains, f, ensure_ascii=False, indent=2)
                summ = {"chains_total": len(chains),
                        "chains_stage_ge3": sum(1 for c in chains if c.get("stage_count", 0) >= 3),
                        "chains_broken": sum(1 for c in chains if c.get("is_broken")),
                        "stage_counts": {s: sum(1 for c in chains if any(x["stage"] == s for x in c.get("stages", []))) for s in cc.STAGE_ORDER}}
                with open(os.path.join(args.outdir, "chain_summary.json"), "w", encoding="utf-8") as f:
                    json.dump(summ, f, ensure_ascii=False, indent=2)
                r = subprocess.run([sys.executable, os.path.join(HERE, "chains_to_mysql.py"),
                                    "--chains", out_json, "--prune"], stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                   text=True, timeout=60)
                print("[chain-live] alerts=%d chains=%d mysql_rc=%d %s" % (
                    len(alerts), len(chains), r.returncode, (r.stdout or "").strip()[-200:]), flush=True)
                if r.returncode != 0:
                    print(r.stdout, flush=True)
                last_sig = sig
        except Exception:
            traceback.print_exc()
        time.sleep(max(2, args.interval))


if __name__ == "__main__":
    main()
