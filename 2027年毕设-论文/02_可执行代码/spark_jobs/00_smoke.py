#!/usr/bin/env python3
# 运行位置：VM1（三节点集群，上传后运行）/ 宿主机 WSL（单机 local）
"""
冒烟作业：确认 Spark 能连上 Kafka 并读到结构正确的信封。

用法（在 deploy 目录下）：
  spark-submit --master local[2] \
    --packages org.apache.spark:spark-sql-kafka-0-10_2.12:3.5.3 \
    ../spark_jobs/00_smoke.py --topic web-access --seconds 20
"""

import argparse
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import common  # noqa: E402
from pyspark.sql import functions as F  # noqa: E402


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--bootstrap", default="localhost:9092")
    ap.add_argument("--topic", default="web-access")
    ap.add_argument("--seconds", type=int, default=20)
    args = ap.parse_args()

    spark = common.spark_session("logdet-smoke")
    spark.sparkContext.setLogLevel("WARN")

    raw = (spark.readStream.format("kafka")
           .option("kafka.bootstrap.servers", args.bootstrap)
           .option("subscribe", args.topic)
           .option("startingOffsets", "latest")
           .option("failOnDataLoss", "false")
           .load())

    env = common.envelope(raw)

    q = (env.writeStream
         .format("console")
         .option("truncate", "false")
         .option("numRows", "5")
         .trigger(processingTime="5 seconds")
         .start())

    time.sleep(args.seconds)
    q.stop()
    print(f"[ok] 已从 {args.topic} 读取 {args.seconds}s，若上方有记录说明链路可用。")
    spark.stop()


if __name__ == "__main__":
    main()
