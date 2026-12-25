#!/usr/bin/env python3
# -*- coding: utf-8 -*-
# 运行位置：宿主机（本地试跑准备脚本，仅用于合成 smoke 数据）
"""把 sim_events.json 转为 Spark 可读的 event parquet + truth JSONL（试跑用）。

用法：.venv\Scripts\python.exe make_spark_inputs.py
"""
import json, os, sys
from datetime import datetime, timezone, timedelta
from pyspark.sql import SparkSession
from pyspark.sql.types import StructType, StructField, StringType, TimestampType, IntegerType, LongType, DoubleType

BASE = os.path.dirname(os.path.abspath(__file__))
TZ = timezone(timedelta(hours=8))

def main():
    ev = json.load(open(os.path.join(BASE, "sim_events.json"), encoding="utf-8"))
    spark = (SparkSession.builder.master("local[2]").appName("prepare-smoke-inputs")
             .config("spark.ui.enabled", "false").config("spark.sql.session.timeZone", "Asia/Shanghai")
             .getOrCreate())
    spark.sparkContext.setLogLevel("WARN")
    schema = StructType([
        StructField("event_ts", TimestampType(), True), StructField("log_type", StringType(), True),
        StructField("src_ip", StringType(), True), StructField("method", StringType(), True),
        StructField("path", StringType(), True), StructField("path_template", StringType(), True),
        StructField("status", IntegerType(), True), StructField("bytes", LongType(), True),
        StructField("ua", StringType(), True), StructField("referer", StringType(), True),
        StructField("rt", DoubleType(), True), StructField("user_name", StringType(), True),
        StructField("session_id", StringType(), True), StructField("event_type", StringType(), True),
    ])
    rows = []
    truth = []
    for e in ev:
        ep = float(e["ts"]) / 1000.0
        dt = datetime.fromtimestamp(ep, TZ)
        rows.append((dt, e.get("type") or "access", e.get("ip"), e.get("method"), e.get("path") or "/",
                     e.get("template") or "/", e.get("status"), e.get("bytes"), e.get("ua") or "",
                     None, (float(e["rt"]) if e.get("rt") is not None else None), e.get("user"), e.get("session"), e.get("eventType")))
        if e.get("stage"):
            truth.append({"ts": dt.isoformat(), "src_ip": e.get("ip"), "stage": e.get("stage"),
                          "category": None, "source": "sim"})
    df = spark.createDataFrame(rows, schema)
    out = os.path.join(BASE, "spark_events.parquet")
    df.write.mode("overwrite").parquet(out)
    with open(os.path.join(BASE, "spark_truth.jsonl"), "w", encoding="utf-8") as f:
        for t in truth:
            f.write(json.dumps(t, ensure_ascii=False) + "\n")
    print("wrote", out, df.count(), "truth", len(truth))
    spark.stop()

if __name__ == "__main__":
    main()