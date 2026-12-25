#!/usr/bin/env python3
# 运行位置：宿主机（WSL / 任意 Python 3）
"""
日志回放器：把离线日志（AIT-LDS 的 Apache access.log、导出的 nginx 日志）
按时间间隔压速回放到 Kafka 或本地目录，用于：

  1) 没有实时攻击流量时，仍能演示流式处理；
  2) 复现实验（同一份日志、同一速度因子 = 可比的 MTTD 与吞吐）；
  3) 形态 C（无 Kafka）时写目录，让 Spark 的 file source 当流用。

两种 sink 产出同一种信封格式，和 Filebeat 发到 Kafka 的结构一致：
    {"@timestamp": "...", "message": "<原始行>", "log_type": "access"}

用法
----
  # 回放到本地目录（无 Kafka 依赖，形态 C）
  python replay.py --file apache.log --sink dir --out ../data/replay --speed 120

  # 回放到 Kafka
  python replay.py --file apache.log --sink kafka --topic web-access \
                   --bootstrap localhost:9092 --speed 600

  # 循环回放，作为压测背景流量
  python replay.py --file apache.log --sink kafka --topic web-access --loop --speed 3600
"""

import argparse
import gzip
import json
import os
import re
import sys
import time
from datetime import datetime, timedelta, timezone

TZ = timezone(timedelta(hours=8))

MONTHS = {m: i for i, m in enumerate(
    ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
     "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"], start=1)}

# 10/Oct/2000:13:55:36 -0700
TS_RE = re.compile(r"\[(\d{2})/([A-Za-z]{3})/(\d{4}):(\d{2}):(\d{2}):(\d{2}) ([+-]\d{4})\]")
# 也兼容 ISO8601（自建 JSON 日志）
ISO_RE = re.compile(r"(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?)")


def parse_ts(line):
    m = TS_RE.search(line)
    if m:
        d, mon, y, hh, mm, ss, tz = m.groups()
        off = int(tz[1:3]) * 3600 + int(tz[3:5]) * 60
        if tz[0] == "-":
            off = -off
        return datetime(int(y), MONTHS.get(mon.capitalize(), 1), int(d),
                        int(hh), int(mm), int(ss), tzinfo=timezone(timedelta(seconds=off)))
    m = ISO_RE.search(line)
    if m:
        s = m.group(1).replace(" ", "T")
        try:
            # datetime.fromisoformat 是 Python 3.7 才有的；
            # 集群上是 Python 3.6.15，这里手写解析（并兼容带小数秒）
            base, _, frac = s.partition(".")
            dt = datetime.strptime(base, "%Y-%m-%dT%H:%M:%S")
            us = int((frac + "000000")[:6]) if frac else 0
            return dt.replace(microsecond=us, tzinfo=TZ)
        except ValueError:
            return None
    return None


def open_maybe_gz(path):
    if path.endswith(".gz"):
        return gzip.open(path, "rt", encoding="utf-8", errors="replace")
    return open(path, "r", encoding="utf-8", errors="replace")


def envelope(line, log_type="access", ts=None):
    return {
        "@timestamp": (ts or datetime.now(TZ)).isoformat(timespec="milliseconds"),
        "message": line.rstrip("\n"),
        "log_type": log_type,
    }


def sink_dir(out_dir):
    os.makedirs(out_dir, exist_ok=True)
    state = {"f": None, "n": 0, "idx": 0}

    def write(rec):
        if state["f"] is None:
            state["idx"] += 1
            p = os.path.join(out_dir, f"replay-{int(time.time())}-{state['idx']:03d}.json")
            state["f"] = open(p, "w", encoding="utf-8")
        state["f"].write(json.dumps(rec, ensure_ascii=False) + "\n")
        state["n"] += 1
        if state["n"] % 200 == 0:
            state["f"].flush()

    def close():
        if state["f"]:
            state["f"].flush()
            state["f"].close()
    return write, close


def sink_kafka(bootstrap, topic):
    try:
        from kafka import KafkaProducer
    except ImportError:
        sys.exit("需要 kafka-python：pip install kafka-python")

    producer = KafkaProducer(
        bootstrap_servers=bootstrap,
        value_serializer=lambda v: json.dumps(v, ensure_ascii=False).encode("utf-8"),
        acks=1,
        linger_ms=20,
        compression_type="gzip",
    )

    def write(rec):
        producer.send(topic, rec)

    def close():
        producer.flush(timeout=10)
        producer.close()
    return write, close


def main():
    ap = argparse.ArgumentParser(description="日志回放器")
    ap.add_argument("--file", required=True, help="日志文件（.log / .log.gz）")
    ap.add_argument("--sink", choices=["dir", "kafka"], default="dir")
    ap.add_argument("--out", default="../data/replay", help="dir sink 输出目录")
    ap.add_argument("--bootstrap", default="localhost:9092")
    ap.add_argument("--topic", default="web-access")
    ap.add_argument("--speed", type=float, default=120.0, help="压缩倍数，60=1 分钟日志用 1 秒放完")
    ap.add_argument("--limit", type=int, default=0, help="最多回放行数，0=不限")
    ap.add_argument("--loop", action="store_true", help="循环回放")
    ap.add_argument("--log-type", default="access", choices=["access", "login"])
    args = ap.parse_args()

    if args.speed <= 0:
        sys.exit("--speed 必须为正数")

    write, close = (sink_dir(args.out) if args.sink == "dir"
                    else sink_kafka(args.bootstrap, args.topic))

    total = 0
    rounds = 0
    t_start = time.time()
    try:
        while True:
            rounds += 1
            prev_ts = None
            n = 0
            with open_maybe_gz(args.file) as f:
                for line in f:
                    if not line.strip():
                        continue
                    ts = parse_ts(line)
                    if prev_ts and ts:
                        gap = (ts - prev_ts).total_seconds()
                        if 0 < gap < 3600:
                            time.sleep(min(gap / args.speed, 2.0))
                    if ts:
                        prev_ts = ts
                    write(envelope(line, args.log_type, ts))
                    n += 1
                    total += 1
                    if args.limit and total >= args.limit:
                        raise StopIteration
                    if total % 5000 == 0:
                        print(f"  replayed={total} elapsed={time.time()-t_start:.0f}s", flush=True)
            print(f"[round {rounds}] {n} 行完成，累计 {total}", flush=True)
            if not args.loop:
                break
    except (StopIteration, KeyboardInterrupt):
        pass
    finally:
        close()

    dt = time.time() - t_start
    print(f"[done] 共 {total} 行，用时 {dt:.1f}s，平均 {total/max(dt,0.001):.0f} 行/秒")


if __name__ == "__main__":
    main()
