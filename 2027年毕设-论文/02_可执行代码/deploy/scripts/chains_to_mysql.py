#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把 30_chain.py 的 chains.json 写入 MySQL：attack_chain + chain_stage（可重复执行，幂等）。"""
import argparse
import json
from datetime import datetime, timedelta, timezone

import mysql.connector

TZ = timezone(timedelta(hours=8))


def _dt(epoch):
    if epoch is None:
        return None
    if isinstance(epoch, datetime):
        return epoch.replace(tzinfo=None)
    return datetime.fromtimestamp(float(epoch), TZ).replace(tzinfo=None)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--chains", required=True, help="chains.json（30_chain.py 输出）")
    ap.add_argument("--mysql-host", default="127.0.0.1")
    ap.add_argument("--mysql-port", type=int, default=3306)
    ap.add_argument("--mysql-user", default="logdet")
    ap.add_argument("--mysql-password", default="logdet_2027")
    ap.add_argument("--mysql-database", default="logdet")
    ap.add_argument("--prune", action="store_true",
                    help="删除不在本次 chains 列表里的旧链（重算后 start_ts 变化会产生新 chain_uid，避免陈旧链残留）")
    args = ap.parse_args()

    with open(args.chains, "r", encoding="utf-8") as f:
        chains = json.load(f)
    if isinstance(chains, dict):
        chains = chains.get("chains", [])

    conn = mysql.connector.connect(host=args.mysql_host, port=args.mysql_port,
                                   user=args.mysql_user, password=args.mysql_password,
                                   database=args.mysql_database)
    cur = conn.cursor()
    cur.execute("SELECT alert_uid, id FROM alert")
    id_by_uid = {str(uid): int(aid) for uid, aid in cur.fetchall()}

    n_chain = n_stage = 0
    for c in chains:
        uid = c.get("chain_uid")
        if not uid:
            continue
        vals = (
            c.get("src_ip") or "?", c.get("session_key") or "?",
            _dt(c.get("start_ts")), _dt(c.get("end_ts")), int(c.get("duration_sec") or 0),
            int(c.get("stage_count") or 0), c.get("max_stage"),
            float(c.get("confidence") or 0.0),
            1 if c.get("is_broken") else 0, 1 if c.get("is_false") else 0, c.get("label"),
        )
        cur.execute("SELECT id FROM attack_chain WHERE chain_uid = %s", (uid,))
        row = cur.fetchone()
        if row:
            cid = int(row[0])
            cur.execute("""UPDATE attack_chain SET src_ip=%s, session_key=%s, start_ts=%s,
                           end_ts=%s, duration_sec=%s, stage_count=%s, max_stage=%s,
                           confidence=%s, is_broken=%s, is_false=%s, label=%s
                           WHERE id=%s""", vals + (cid,))
        else:
            cur.execute("""INSERT INTO attack_chain
                           (chain_uid, src_ip, session_key, start_ts, end_ts, duration_sec,
                            stage_count, max_stage, confidence, is_broken, is_false, label)
                           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""", (uid,) + vals)
            cid = int(cur.lastrowid)
        n_chain += 1

        cur.execute("DELETE FROM chain_stage WHERE chain_id=%s", (cid,))
        for s in c.get("stages", []) or []:
            uids = list(s.get("alert_uids") or [])
            aid = id_by_uid.get(str(uids[0])) if uids else None
            ev = s.get("evidence")
            if ev is not None and not isinstance(ev, str):
                ev = json.dumps(ev, ensure_ascii=False)
            cur.execute("""INSERT INTO chain_stage
                           (chain_id, stage, stage_order, ts, alert_id, summary, evidence)
                           VALUES (%s,%s,%s,%s,%s,%s,%s)""",
                        (cid, s.get("stage") or "?", int(s.get("stage_order") or 0),
                         _dt(s.get("ts")), aid, s.get("summary") or "", ev))
            n_stage += 1
    if args.prune:
        keep = {str(c.get("chain_uid")) for c in chains if c.get("chain_uid")}
        cur.execute("SELECT id, chain_uid FROM attack_chain")
        stale = [int(i) for i, u in cur.fetchall() if str(u) not in keep]
        for cid in stale:
            cur.execute("DELETE FROM chain_stage WHERE chain_id=%s", (cid,))
            cur.execute("DELETE FROM attack_chain WHERE id=%s", (cid,))
        print("[prune] removed stale chains=%d" % len(stale))
    conn.commit()
    cur.close(); conn.close()
    print("[ok] chains=%d stages=%d -> MySQL" % (n_chain, n_stage))


if __name__ == "__main__":
    main()
