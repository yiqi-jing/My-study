#!/usr/bin/env python3
# 运行位置：宿主机（WSL）或靶机 target1（备采集器）
"""
轻量日志采集器（Filebeat 的替代品，用于路线 A / 路线 C）

为什么自己写：
  - WSL 里装 Filebeat 要走 Elastic 软件源，多一步且容易失败；
  - 本地实验用不上 Filebeat 的解析能力，我们只需要"跟随文件 -> 发 JSON 信封"；
  - 产出的信封格式与 Filebeat 完全一致，Spark 侧不需要区分数据来源。

用法：
  python tail_to_kafka.py --path /tmp/logdet/access.log --log-type access \
      --bootstrap localhost:9092 --topic web-access
"""

import argparse
import json
import os
import sys
import time

try:
    from kafka import KafkaProducer
except ImportError:
    sys.exit("需要 kafka-python：pip install kafka-python")


def make_producer(bootstrap):
    return KafkaProducer(
        bootstrap_servers=bootstrap,
        value_serializer=lambda v: json.dumps(v, ensure_ascii=False).encode("utf-8"),
        acks=1,
        linger_ms=50,
        compression_type="gzip",
        max_block_ms=10000,
    )


def follow(path, log_type, producer, topic, poll=0.3, from_beginning=False):
    """跟随文件增长；文件被轮转（inode 变化）时自动重开。"""
    f = None
    inode = None

    while True:
        try:
            if f is None:
                if not os.path.exists(path):
                    time.sleep(1.0)
                    continue
                f = open(path, "r", encoding="utf-8", errors="replace")
                inode = os.fstat(f.fileno()).st_ino
                if from_beginning:
                    f.seek(0)
                else:
                    f.seek(0, os.SEEK_END)
                print(f"[tail] 开始跟随 {path} (inode={inode})", flush=True)

            line = f.readline()
            if not line:
                # 检测轮转
                try:
                    if os.stat(path).st_ino != inode:
                        print("[tail] 检测到日志轮转，重新打开", flush=True)
                        f.close()
                        f = None
                        continue
                except FileNotFoundError:
                    pass
                time.sleep(poll)
                continue

            if not line.strip():
                continue

            producer.send(topic, {
                "@timestamp": time.strftime("%Y-%m-%dT%H:%M:%S+08:00"),
                "message": line.rstrip("\n"),
                "log_type": log_type,
            })
        except KeyboardInterrupt:
            print("\n[tail] 退出", flush=True)
            break
        except Exception as e:  # noqa: BLE001
            print(f"[tail] 错误 {e}，2s 后重试", file=sys.stderr)
            time.sleep(2)

    if f:
        f.close()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--path", required=True)
    ap.add_argument("--log-type", default="access", choices=["access", "login"])
    ap.add_argument("--bootstrap", default="localhost:9092")
    ap.add_argument("--topic", default=None)
    ap.add_argument("--from-beginning", action="store_true")
    args = ap.parse_args()

    topic = args.topic or f"web-{args.log_type}"
    producer = make_producer(args.bootstrap)
    print(f"[run] {args.path} -> {args.bootstrap}/{topic}", flush=True)
    try:
        follow(args.path, args.log_type, producer, topic, from_beginning=args.from_beginning)
    finally:
        producer.flush(timeout=10)
        producer.close()


if __name__ == "__main__":
    main()
