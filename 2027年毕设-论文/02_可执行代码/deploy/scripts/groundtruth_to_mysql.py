#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把 self 日志真值 JSONL 导入 MySQL groundtruth_event（供大屏/评估用）。"""
import argparse
import json
from collections import Counter
from datetime import datetime, timedelta, timezone

import mysql.connector

TZ = timezone(timedelta(hours=8))


def _dt(v):
    if not v:
        return None
    s = str(v).strip().replace("Z", "+00:00")
    dt = datetime.fromisoformat(s)
    if dt.tzinfo is not None:
        dt = dt.astimezone(TZ).replace(tzinfo=None)
    return dt


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--files", nargs="+", required=True)
    ap.add_argument("--source", default="self")
    ap.add_argument("--replace-source", action="store_true",
                    help="先删除该 source 的旧记录再导入")
    ap.add_argument("--mysql-host", default="127.0.0.1")
    ap.add_argument("--mysql-port", type=int, default=3306)
    ap.add_argument("--mysql-user", default="logdet")
    ap.add_argument("--mysql-password", default="logdet_2027")
    ap.add_argument("--mysql-database", default="logdet")
    args = ap.parse_args()

    rows = []
    for path in args.files:
        with open(path, "r", encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                o = json.loads(line)
                if not o.get("stage"):
                    continue
                rows.append((_dt(o.get("ts")), o.get("src_ip") or "?",
                             o.get("stage") or "", o.get("category") or "",
                             o.get("target"), o.get("source") or args.source))
    conn = mysql.connector.connect(host=args.mysql_host, port=args.mysql_port,
                                   user=args.mysql_user, password=args.mysql_password,
                                   database=args.mysql_database)
    cur = conn.cursor()
    if args.replace_source:
        cur.execute("DELETE FROM groundtruth_event WHERE source=%s", (args.source,))
    cur.executemany("""INSERT INTO groundtruth_event
                       (ts, src_ip, stage, category, target, source)
                       VALUES (%s,%s,%s,%s,%s,%s)""", rows)
    conn.commit()
    print("[ok] groundtruth rows=%d stages=%s" % (len(rows), dict(Counter(r[2] for r in rows))))
    cur.close(); conn.close()


if __name__ == "__main__":
    main()
