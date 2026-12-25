#!/usr/bin/env python3
# 运行位置：宿主机（能连到 VM1:3306 时；单机时本机）
"""
告警落地：Kafka(alert-events) -> MySQL(alert)

为什么单独一个消费者，而不是在 Spark 里用 JDBC：
  - 流式任务里写 JDBC 会拖慢微批，且失败重试逻辑要自己处理；
  - 拆开后前端只依赖 MySQL，Spark 挂了也不影响看板；
  - 论文里正好可以写"存储与计算解耦"这一条设计取舍。

用法：
  pip install kafka-python mysql-connector-python
  python alerts_to_mysql.py --bootstrap localhost:9092 --mysql 127.0.0.1
"""

import argparse
import json
import sys
import time
from datetime import datetime, timezone, timedelta

import mysql.connector
from kafka import KafkaConsumer

INSERT = """
INSERT INTO alert
  (alert_uid, ts, src_ip, category, rule_id, engine, severity,
   path_template, status, confidence, model_score, evidence, dedup_key)
VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
ON DUPLICATE KEY UPDATE
  status = VALUES(status),
  confidence = VALUES(confidence),
  evidence = VALUES(evidence)
"""


CST = timezone(timedelta(hours=8))


def parse_ts(s):
    """ISO 字符串 -> 本地 DATETIME；兼容 +08:00 时区偏移（Spark toJSON 的格式）。"""
    if not s:
        return None
    s = str(s).strip()
    try:
        dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
        if dt.tzinfo is not None:
            dt = dt.astimezone(CST).replace(tzinfo=None)
        return dt
    except ValueError:
        pass
    s = s.replace("T", " ").replace("Z", "")
    for fmt in ("%Y-%m-%d %H:%M:%S.%f", "%Y-%m-%d %H:%M:%S"):
        try:
            return datetime.strptime(s[:26], fmt)
        except ValueError:
            continue
    return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--bootstrap", default="localhost:9092")
    ap.add_argument("--topic", default="alert-events")
    ap.add_argument("--mysql", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=3306)
    ap.add_argument("--user", default="logdet")
    ap.add_argument("--password", default="logdet_2027")
    ap.add_argument("--database", default="logdet")
    ap.add_argument("--batch", type=int, default=200)
    ap.add_argument("--once", action="store_true", help="消费一批即退出，便于测试")
    ap.add_argument("--from-beginning", action="store_true",
                    help="首次无已提交 offset 时从最早读（重放/补入库），默认 latest")
    ap.add_argument("--group-id", default="logdet-alert-loader",
                    help="消费者组；重放可用新 group，如 logdet-alert-loader-demo")
    ap.add_argument("--timeout-ms", type=int, default=15000,
                    help="consumer 空闲超时（毫秒），首次 rebalance 慢时可调大")
    args = ap.parse_args()

    conn = mysql.connector.connect(
        host=args.mysql, port=args.port, user=args.user,
        password=args.password, database=args.database, autocommit=False)
    cur = conn.cursor()

    consumer = KafkaConsumer(
        args.topic,
        bootstrap_servers=args.bootstrap,
        group_id=args.group_id,
        auto_offset_reset="earliest" if args.from_beginning else "latest",
        enable_auto_commit=False,
        value_deserializer=lambda v: json.loads(v.decode("utf-8")),
        consumer_timeout_ms=args.timeout_ms,
    )

    print(f"[run] 消费 {args.topic} -> mysql://{args.mysql}/{args.database} (group={args.group_id}, commit offsets after each batch)")
    total = 0
    rows = []
    t0 = time.time()

    try:
        for msg in consumer:
            a = msg.value
            ts = parse_ts(a.get("ts"))
            if ts is None:
                continue
            rows.append((
                a.get("alert_uid"), ts, a.get("src_ip"), a.get("category"),
                a.get("rule_id"), a.get("engine", "rule"), a.get("severity", 2),
                a.get("path_template"), a.get("status", "open"),
                float(a.get("confidence") or 0.5),
                a.get("model_score"),
                json.dumps(a.get("evidence"), ensure_ascii=False)
                if not isinstance(a.get("evidence"), str) else a.get("evidence"),
                f"{a.get('src_ip')}|{a.get('rule_id')}|{a.get('path_template')}",
            ))
            if len(rows) >= args.batch:
                cur.executemany(INSERT, rows)
                conn.commit()
                total += len(rows)
                rows.clear()
                try:
                    consumer.commit()  # 记录已入库位点；重启从该位点继续，避免重放旧告警/旧配比
                except Exception as exc:  # noqa: BLE001
                    print(f"  [warn] kafka offset commit failed: {exc}", file=sys.stderr, flush=True)
                print(f"  inserted={total} rate={total/max(time.time()-t0,1):.0f}/s", flush=True)
                if args.once:
                    break
    except KeyboardInterrupt:
        pass
    finally:
        if rows:
            cur.executemany(INSERT, rows)
            conn.commit()
            total += len(rows)
            try:
                consumer.commit()
            except Exception as exc:  # noqa: BLE001
                print(f"  [warn] kafka offset commit failed: {exc}", file=sys.stderr, flush=True)
        consumer.close()
        cur.close()
        conn.close()
        print(f"[done] 共写入 {total} 条")


if __name__ == "__main__":
    try:
        main()
    except Exception as e:  # noqa: BLE001
        print(f"[fatal] {e}", file=sys.stderr)
        sys.exit(1)
