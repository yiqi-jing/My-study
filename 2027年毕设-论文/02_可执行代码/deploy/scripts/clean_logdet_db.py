#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""清理 logdet 实时演示的 MySQL 运行数据（node1 执行，可重复运行）。

默认 dry-run：只打印每张表行数和清除计划；加 --execute 才真正 TRUNCATE。
执行前默认先用 mysqldump 备份整个 logdet 库到 --backup-dir。

会清空（运行数据）：
  review, incident, chain_stage, attack_chain, alert,
  groundtruth_event, kpi_daily, model_version
默认保留（配置/基础数据）：
  suppression_rule 及其它未列出的表；视图不动。

不动：Kafka topics、HDFS lake/alert、宿主机的日志文件和 geo 缓存。
建议先停止 live_feed / Spark 流作业 / alerts_to_mysql / live_chain_updater / live_dashboard_api，
否则清理后实时链路会继续写入。恢复正常消费时不要将 Kafka consumer group 重置为 earliest，
也不要用 --from-beginning 新组重放历史 alert-events（旧告警会被重新灌入）。
"""
import argparse
import json
import os
import shutil
import subprocess
import sys
from datetime import datetime

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

import mysql.connector

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))  # node1: /export/logdet
DEFAULT_BACKUP_DIR = os.path.join(ROOT, "backups")

RUNTIME_TABLES = [
    "review", "incident", "chain_stage", "attack_chain",
    "alert", "groundtruth_event", "kpi_daily", "model_version",
]
CONFIG_TABLE = "suppression_rule"


def existing_tables(cur, db):
    cur.execute(
        "SELECT TABLE_NAME, TABLE_TYPE FROM information_schema.tables "
        "WHERE TABLE_SCHEMA=%s", (db,))
    return {str(r[0]): str(r[1]) for r in cur.fetchall()}


def counts(cur, tables):
    out = {}
    for t in tables:
        cur.execute("SELECT COUNT(*) FROM `%s`" % t)
        out[t] = int(cur.fetchone()[0])
    return out


def print_counts(title, cnt):
    print(title)
    for t, n in cnt.items():
        print("  %-18s %8d" % (t, n))


def make_backup(args):
    dump = shutil.which("mysqldump") or "/usr/bin/mysqldump"
    if not os.path.exists(dump) and not shutil.which(dump):
        raise RuntimeError("找不到 mysqldump，无法备份（可用 --no-backup 跳过，但不推荐）")
    os.makedirs(args.backup_dir, exist_ok=True)
    ts = datetime.now().strftime("%Y%m%d_%H%M%S")
    path = os.path.join(args.backup_dir, "logdet_before_clean_%s.sql" % ts)
    cmd = [dump, "--single-transaction", "--no-tablespaces", "--complete-insert",
           "--result-file=" + path, "-u", args.user, "-h", args.host,
           "-P", str(args.port), args.database]
    env = dict(os.environ)
    env["MYSQL_PWD"] = args.password
    p = subprocess.run(cmd, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    if p.returncode != 0 or not os.path.exists(path) or os.path.getsize(path) == 0:
        raise RuntimeError("mysqldump 失败: " + (p.stderr or p.stdout or "empty file")[-500:])
    return path


def main():
    ap = argparse.ArgumentParser(description="清空 logdet MySQL 运行数据（默认 dry-run）")
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=3306)
    ap.add_argument("--user", default="logdet")
    ap.add_argument("--password", default="logdet_2027")
    ap.add_argument("--database", default="logdet")
    ap.add_argument("--execute", action="store_true", help="真正执行 TRUNCATE（默认只预览）")
    ap.add_argument("--no-backup", action="store_true", help="跳过执行前的 mysqldump 备份（不推荐）")
    ap.add_argument("--backup-dir", default=DEFAULT_BACKUP_DIR, help="备份输出目录")
    ap.add_argument("--include-config", action="store_true",
                    help="同时清空 suppression_rule（默认保留 5 条默认策略）")
    args = ap.parse_args()

    conn = mysql.connector.connect(
        host=args.host, port=args.port, user=args.user,
        password=args.password, database=args.database, autocommit=True)
    cur = conn.cursor()
    try:
        have = existing_tables(cur, args.database)
        targets = [t for t in RUNTIME_TABLES if t in have]
        missing = [t for t in RUNTIME_TABLES if t not in have]
        keep = []
        if CONFIG_TABLE in have and not args.include_config and CONFIG_TABLE not in targets:
            keep.append(CONFIG_TABLE)
        before = counts(cur, targets + keep)
        print_counts("[before] 运行数据表行数", before)
        if missing:
            print("[warn] 不存在的表（跳过）: " + ", ".join(missing))
        print("[plan] 将 TRUNCATE: " + ", ".join(targets))
        print("[plan] 保留: " + (", ".join(keep) if keep else "(无)") +
              "；视图、Kafka topics、HDFS、宿主机日志均不动")

        if not args.execute:
            print("[dry-run] 未修改数据库。确认无误后加 --execute（默认会先备份）。")
            return 0

        backup = None
        if not args.no_backup:
            backup = make_backup(args)
            manifest = {
                "created_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                "database": args.database, "backup": backup,
                "counts_before": before, "tables_cleared": targets,
                "tables_kept": keep, "include_config": bool(args.include_config),
                "git_commit": os.environ.get("LOGDET_GIT_COMMIT", ""),
            }
            with open(backup + ".counts.json", "w", encoding="utf-8") as f:
                json.dump(manifest, f, ensure_ascii=False, indent=2)
            print("[backup] " + backup + " (%d bytes)" % os.path.getsize(backup))
        else:
            print("[warn] --no-backup：执行后将不可恢复")

        try:
            cur.execute("SET FOREIGN_KEY_CHECKS=0")
            for t in targets:
                cur.execute("TRUNCATE TABLE `%s`" % t)
            cur.execute("SET FOREIGN_KEY_CHECKS=1")
            cur.execute("COMMIT")
        finally:
            try:
                cur.execute("SET FOREIGN_KEY_CHECKS=1")
            except Exception:
                pass

        after = counts(cur, targets + keep)
        print_counts("[after] 运行数据表行数", after)
        print("[ok] 已清空 %d 张运行数据表%s" % (
            len(targets), ("；保留 " + ", ".join(keep) + " " + str(after.get(keep[0], 0)) + " 条配置") if keep else ""))
        print("[note] 仅 MySQL 被清理；Kafka/HDFS/本地日志未动。"
              " 重启时沿用已提交的 Kafka consumer offset，不要重置为 earliest。")
        return 0
    finally:
        try:
            cur.close(); conn.close()
        except Exception:
            pass


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:  # noqa: BLE001
        print("[fatal] %r" % (exc,), file=sys.stderr)
        sys.exit(1)
