#!/usr/bin/env python3
# 运行位置：VM1（三节点集群，上传后运行）/ 宿主机 WSL（单机 local）
"""
入湖作业：两条流解析归一 -> Parquet 数据湖（按 dt/hour 分区）

为什么单独一个作业：
  - 检测作业只做"读湖 + 判定"，逻辑简单，便于反复调参；
  - 湖是训练集的来源（任务②的 OCSVM/IF 训练、任务⑤的离线复算都读它）；
  - 出问题时可从湖重放，不必依赖 Kafka 保留期。

用法（deploy 目录下）：
  spark-submit --master local[4] \
    --packages org.apache.spark:spark-sql-kafka-0-10_2.12:3.5.3 \
    --py-files ../spark_jobs/common.py \
    ../spark_jobs/10_to_lake.py --lake ../data/lake --checkpoint ../data/checkpoint/lake
"""

import argparse
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import common  # noqa: E402
from pyspark.sql import functions as F  # noqa: E402


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--bootstrap", default="localhost:9092")
    ap.add_argument("--topic-access", default="web-access")
    ap.add_argument("--topic-login", default="web-login")
    ap.add_argument("--lake", default="../data/lake")
    ap.add_argument("--checkpoint", default="../data/checkpoint/lake")
    ap.add_argument("--trigger", default="10 seconds")
    args = ap.parse_args()

    spark = common.spark_session("logdet-to-lake")
    spark.sparkContext.setLogLevel("WARN")

    def read(topic):
        return (spark.readStream.format("kafka")
                .option("kafka.bootstrap.servers", args.bootstrap)
                .option("subscribe", topic)
                .option("startingOffsets", "latest")
                .option("failOnDataLoss", "false")
                .option("maxOffsetsPerTrigger", "20000")
                .load())

    acc = common.access_events(common.envelope(read(args.topic_access)))
    lg = common.login_events(common.envelope(read(args.topic_login)))

    # 两条流结构一致，直接 union
    events = acc.unionByName(lg)

    def write_batch(batch_df, epoch_id):
        if batch_df.rdd.isEmpty():
            return
        (batch_df
         .withColumn("dt", F.to_date("event_ts"))
         .withColumn("hr", F.hour("event_ts"))
         .write.mode("append")
         .partitionBy("dt", "hr")
         .parquet(args.lake))

    q = (events
         .withWatermark("event_ts", "10 minutes")   # 允许迟到 10 分钟
         .writeStream
         .foreachBatch(write_batch)
         .option("checkpointLocation", args.checkpoint)
         .trigger(processingTime=args.trigger)
         .start())

    print(f"[run] 入湖中 -> {args.lake}（Ctrl+C 结束）")
    q.awaitTermination()


if __name__ == "__main__":
    main()
