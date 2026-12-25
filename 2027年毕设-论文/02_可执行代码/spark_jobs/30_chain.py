#!/usr/bin/env python3
# -*- coding: utf-8 -*-
# 运行位置：VM1（三节点集群，上传后运行）/ 宿主机 WSL（单机 local）
"""30_chain.py — 会话状态机 / 攻击链重建的统一入口（离线 + Spark/Kafka 流式）。

复用 chain_core.build_chains 的纯 Python 状态机：
  - 有 --alerts：读本地 alerts JSON/JSONL（40_offline_experiment 产出的 chain_alerts.json）；
  - 有 --alerts-parquet：用 Spark 读告警 parquet；
  - 有 --kafka-bootstrap：用 readStream(alert-events) + foreachBatch 追加告警历史，
    每批重算并覆盖 chains.json（spark 3.1.3 的 PySpark 没有 stateful DataFrame API，
    这里用 driver 端 JSONL 状态文件，单机演示足够；生产语义见文件头的限制说明）。

输出：chains.json（数组）+ chain_summary.json；每条链含 stages[]（stage/stage_order/ts/summary）。
"""

import argparse
import json
import os
import sys
from datetime import datetime, timedelta, timezone

BASE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, BASE)

from feature_engineering import to_epoch  # noqa: E402
import chain_core as cc  # noqa: E402

TZ = timezone(timedelta(hours=8))


def _read_alerts_file(path):
    with open(path, "r", encoding="utf-8") as f:
        text = f.read().strip()
    if not text:
        return []
    if text[0] == "[":
        return json.loads(text)
    return [json.loads(line) for line in text.splitlines() if line.strip()]


def _normalize_times(alerts):
    out = []
    for a in alerts:
        a = dict(a)
        ep = to_epoch(a.get("ts") or a.get("event_ts"))
        if ep is not None:
            a["ts"] = ep
        out.append(a)
    return out


def _summary(chains):
    return {
        "chains_total": len(chains),
        "chains_stage_ge3": sum(1 for c in chains if c.get("stage_count", 0) >= 3),
        "chains_broken": sum(1 for c in chains if c.get("is_broken")),
        "stage_counts": {s: sum(1 for c in chains if any(x["stage"] == s for x in c.get("stages", [])))
                         for s in cc.STAGE_ORDER},
    }


def _decorate(chains):
    for c in chains:
        c["start_iso"] = datetime.fromtimestamp(c["start_ts"], TZ).isoformat(timespec="seconds")
        c["end_iso"] = datetime.fromtimestamp(c["end_ts"], TZ).isoformat(timespec="seconds")
    return chains


def _write_result(chains, outdir):
    os.makedirs(outdir, exist_ok=True)
    with open(os.path.join(outdir, "chains.json"), "w", encoding="utf-8") as f:
        json.dump(chains, f, ensure_ascii=False, indent=2)
    summ = _summary(chains)
    with open(os.path.join(outdir, "chain_summary.json"), "w", encoding="utf-8") as f:
        json.dump(summ, f, ensure_ascii=False, indent=2)
    print("[chain] %s" % summ)
    return summ


def run_batch_file(path, outdir, idle_sec):
    alerts = _normalize_times(_read_alerts_file(path))
    chains = _decorate(cc.build_chains(alerts, idle_sec=idle_sec))
    _write_result(chains, outdir)
    return chains


def run_batch_parquet(path, outdir, idle_sec):
    import common
    from pyspark.sql import functions as F
    spark = common.spark_session("logdet-chain-batch")
    spark.sparkContext.setLogLevel("WARN")
    rows = spark.read.parquet(path).collect()
    alerts = []
    for r in rows:
        d = r.asDict(recursive=True)
        # Spark Timestamp -> epoch，交给 to_epoch
        alerts.append(d)
    chains = _decorate(cc.build_chains(_normalize_times(alerts), idle_sec=idle_sec))
    _write_result(chains, outdir)
    spark.stop()
    return chains


def run_kafka_stream(bootstrap, topic, state_dir, outdir, idle_sec, checkpoint, trigger):
    """foreachBatch：累积去重后的 alert 历史到 JSONL，再整批重算链。"""
    import common
    from pyspark.sql import functions as F
    spark = common.spark_session("logdet-chain-stream")
    spark.sparkContext.setLogLevel("WARN")
    os.makedirs(state_dir, exist_ok=True)
    hist_path = os.path.join(state_dir, "alerts_history.jsonl")

    raw = (spark.readStream.format("kafka")
           .option("kafka.bootstrap.servers", bootstrap)
           .option("subscribe", topic)
           .option("startingOffsets", "latest")
           .option("failOnDataLoss", "false")
           .load())
    vals = raw.select(F.col("value").cast("string").alias("v"))

    def _process(batch_df, epoch_id):
        lines = [r["v"] for r in batch_df.collect() if r["v"]]
        if not lines:
            return
        old = []
        if os.path.exists(hist_path):
            with open(hist_path, "r", encoding="utf-8") as fh:
                old = [json.loads(x) for x in fh if x.strip()]
        seen = set(a.get("alert_uid") for a in old)
        with open(hist_path, "a", encoding="utf-8") as fh:
            for ln in lines:
                try:
                    a = json.loads(ln)
                except ValueError:
                    continue
                if a.get("alert_uid") and a["alert_uid"] in seen:
                    continue
                seen.add(a.get("alert_uid")); fh.write(json.dumps(a, ensure_ascii=False) + "\n")
        all_alerts = _normalize_times(old + [json.loads(x) for x in lines if x.strip()])
        chains = _decorate(cc.build_chains(all_alerts, idle_sec=idle_sec))
        _write_result(chains, outdir)

    (vals.writeStream.foreachBatch(_process)
     .option("checkpointLocation", checkpoint)
     .trigger(processingTime=trigger).start())
    print("[run] chain stream started:", topic)
    spark.streams.awaitAnyTermination()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--alerts", default="", help="本地 alerts JSON/JSONL")
    ap.add_argument("--alerts-parquet", default="", help="Spark 告警 parquet")
    ap.add_argument("--kafka-bootstrap", default="", help="给了则用 Kafka 流式模式")
    ap.add_argument("--topic", default="alert-events")
    ap.add_argument("--checkpoint", default="../data/checkpoint/chain")
    ap.add_argument("--state-dir", default="../data/chain_state")
    ap.add_argument("--outdir", default="../data/chains")
    ap.add_argument("--idle-sec", type=int, default=1800)
    ap.add_argument("--trigger", default="10 seconds")
    args = ap.parse_args()

    if args.kafka_bootstrap:
        return run_kafka_stream(args.kafka_bootstrap, args.topic, args.state_dir,
                                args.outdir, args.idle_sec, args.checkpoint, args.trigger)
    if args.alerts:
        return run_batch_file(args.alerts, args.outdir, args.idle_sec)
    if args.alerts_parquet:
        return run_batch_parquet(args.alerts_parquet, args.outdir, args.idle_sec)
    ap.error("请给 --alerts / --alerts-parquet / --kafka-bootstrap 之一")


if __name__ == "__main__":
    main()