#!/usr/bin/env python3
# -*- coding: utf-8 -*-
# 运行位置：VM1（三节点集群，上传后运行）/ 宿主机 WSL（单机 local）
"""22_detect_models.py — OCSVM / IsolationForest 流式打分 + 规则-模型加权融合。

数据流：Kafka web-access -> common.access_events -> 1 分钟窗口特征
  -> 两个 sklearn 模型在 executor 内打分 ->
       * engine=model：s_model >= tau_model（E1/E2 的模型引擎）
       * engine=fused：w1*c_rule + w2*s_model >= tau_fused（E4 主方案）

c_rule 取 0.8（与 20_detect_rules 的 base_alert 一致）；s_model 是两个校准后
异常分的等权平均（见 model_core）。权重 w1/w2/tau 来自 40_offline_experiment
在验证集上的网格搜索结果，不要在测试集上调参。

用法（在 02_可执行代码/deploy 下，路径按实际改）：
  spark-submit --master local[2] --conf spark.ui.enabled=false \
    --packages org.apache.spark:spark-sql-kafka-0-10_2.12:3.5.3 \
    --py-files ../spark_jobs/common.py,../spark_jobs/feature_engineering.py,../spark_jobs/model_core.py \
    ../spark_jobs/22_detect_models.py --bootstrap localhost:9092 \
      --model-bundle ../models/v1/model_bundle.joblib \
      --w1 0.30 --tau-fused 0.75 --tau-model 0.95 \
      --lake ../data/lake/alerts_fused --checkpoint ../data/checkpoint/detect_models
"""

import argparse
import os
import sys
import uuid

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import common  # noqa: E402
import feature_engineering as fe  # noqa: E402
import model_core as mc  # noqa: E402
from pyspark.sql import functions as F  # noqa: E402
from pyspark.sql.types import DoubleType, StringType  # noqa: E402

ALERT_COLS = ["alert_uid", "ts", "src_ip", "category", "rule_id", "engine",
              "severity", "path_template", "status", "confidence",
              "model_score", "evidence"]


def _alert_uid(src_ip, epoch, rule_id, engine):
    """与 20_detect_rules 的 uuid5 形状一致，幂等去重。"""
    if src_ip is None or epoch is None:
        return None
    raw = "%s|%s|%s|%s" % (src_ip, int(epoch), rule_id, engine)
    return str(uuid.uuid5(uuid.NAMESPACE_URL, raw))


def _make_score_udf(bundle, key):
    """构造 Series→Series 的 pandas UDF；模型 bundle 随闭包分发到 executor。"""
    @F.pandas_udf(DoubleType())
    def _score(*series):
        import numpy as np
        import pandas as pd
        x = np.column_stack([s.to_numpy(dtype=float) for s in series])
        out = mc.score_matrix(bundle, x)[key]
        return pd.Series(out)
    return _score


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--bootstrap", default="localhost:9092")
    ap.add_argument("--topic-access", default="web-access")
    ap.add_argument("--model-bundle", required=True)
    ap.add_argument("--w1", type=float, default=0.30, help="规则置信度权重")
    ap.add_argument("--tau-fused", type=float, default=0.75)
    ap.add_argument("--tau-model", type=float, default=0.95)
    ap.add_argument("--lake", default="../data/lake/alerts_fused")
    ap.add_argument("--checkpoint", default="../data/checkpoint/detect_models")
    ap.add_argument("--trigger", default="10 seconds")
    ap.add_argument("--sink", default="parquet,kafka,console")
    ap.add_argument("--alert-topic", default="alert-events")
    ap.add_argument("--starting-offsets", default="latest")
    args = ap.parse_args()

    if not 0 <= args.w1 <= 1:
        raise SystemExit("--w1 必须在 [0,1]")
    spark = common.spark_session("logdet-detect-models")
    spark.sparkContext.setLogLevel("WARN")
    bundle = mc.load_bundle(args.model_bundle)
    score_oc = _make_score_udf(bundle, "ocsvm_score")
    score_if = _make_score_udf(bundle, "iforest_score")

    raw = (spark.readStream.format("kafka")
           .option("kafka.bootstrap.servers", args.bootstrap)
           .option("subscribe", args.topic_access)
           .option("startingOffsets", args.starting_offsets)
           .option("failOnDataLoss", "false")
           .load())
    ev = common.access_events(common.envelope(raw))
    ev = ev.filter(F.col("src_ip").isNotNull() & F.col("event_ts").isNotNull())
    ev = ev.withWatermark("event_ts", "10 minutes")
    w = fe.spark_window_features(ev, window_sec=60)

    # --- 模型打分（两个 pandas UDF；未捕获结果时得分为 NULL，下面 coalesce 成 0）
    w = w.withColumn("ocsvm_score", score_oc(*[F.col(c) for c in fe.FEATURE_COLUMNS]))
    w = w.withColumn("iforest_score", score_if(*[F.col(c) for c in fe.FEATURE_COLUMNS]))
    w = w.withColumn("model_score",
                     (F.coalesce(F.col("ocsvm_score"), F.lit(0.0)) +
                      F.coalesce(F.col("iforest_score"), F.lit(0.0))) / F.lit(2.0))
    w = w.withColumn("window_start_epoch", F.unix_timestamp(F.col("window_start")))

    # --- 规则侧的低层提示（与 20_detect_rules 六条规则同阈值，用于 c_rule）
    rule_cond = ((F.col("n404") >= fe.RULE_THRESHOLDS["n404"]) |
                 (F.col("uniq_path") >= fe.RULE_THRESHOLDS["uniq_path"]) |
                 (F.col("path_entropy") >= fe.RULE_THRESHOLDS["entropy"]) |
                 (F.col("n_sens") >= fe.RULE_THRESHOLDS["sensitive"]) |
                 (F.col("n_inj") >= fe.RULE_THRESHOLDS["inject"]))
    rule_id = (F.when(F.col("n404") >= fe.RULE_THRESHOLDS["n404"], F.lit("R_SCAN_404"))
               .when(F.col("uniq_path") >= fe.RULE_THRESHOLDS["uniq_path"], F.lit("R_SCAN_PATHS"))
               .when(F.col("path_entropy") >= fe.RULE_THRESHOLDS["entropy"], F.lit("R_SCAN_ENTROPY"))
               .when(F.col("n_sens") >= fe.RULE_THRESHOLDS["sensitive"], F.lit("R_RECON_SENS"))
               .otherwise(F.lit("R_INJECT")))
    category = (F.when(
        (F.col("n404") >= fe.RULE_THRESHOLDS["n404"]) |
        (F.col("uniq_path") >= fe.RULE_THRESHOLDS["uniq_path"]) |
        (F.col("path_entropy") >= fe.RULE_THRESHOLDS["entropy"]) |
        (F.col("n_sens") >= fe.RULE_THRESHOLDS["sensitive"]), F.lit("scan"))
        .otherwise(F.lit("inject")))
    severity = F.when((F.col("n404") >= fe.RULE_THRESHOLDS["n404"]) |
                      (F.col("n_inj") >= fe.RULE_THRESHOLDS["inject"]), F.lit(1)).otherwise(F.lit(2))
    w = w.withColumn("c_rule", F.when(rule_cond, F.lit(fe.RULE_CONFIDENCE)).otherwise(F.lit(0.0)))
    w = w.withColumn("s_fused", F.lit(args.w1) * F.col("c_rule") +
                     F.lit(1.0 - args.w1) * F.col("model_score"))

    # --- 候选告警 struct：model 与 fused 各自一条流，但共用同一聚合，用 explode 展开
    cand_model = F.when(F.col("model_score") >= args.tau_model, F.struct(
        F.lit("model").alias("engine"), F.lit("M_ENSEMBLE").alias("rule_id"),
        F.lit("anomaly").alias("category"), F.lit(2).alias("severity"),
        F.col("model_score").alias("confidence"), F.col("model_score").alias("model_score")))
    cand_fused = F.when(F.col("s_fused") >= args.tau_fused, F.struct(
        F.lit("fused").alias("engine"),
        F.when(rule_cond, rule_id).otherwise(F.lit("FUSED_MODEL")).alias("rule_id"),
        F.when(rule_cond, category).otherwise(F.lit("anomaly")).alias("category"),
        F.when(rule_cond, severity).otherwise(F.lit(2)).alias("severity"),
        F.col("s_fused").alias("confidence"), F.col("model_score").alias("model_score")))
    alerts = (w.withColumn("_cand", F.explode(F.filter(F.array(cand_model, cand_fused),
                                                   lambda x: x.isNotNull())))
              .withColumn("alert_uid", F.udf(_alert_uid, StringType())(
                  F.col("src_ip"), F.col("window_start_epoch"),
                  F.col("_cand.rule_id"), F.col("_cand.engine")))
              .select(
                  F.col("alert_uid"),
                  F.col("window_start").alias("ts"),
                  F.col("src_ip"),
                  F.col("_cand.category").alias("category"),
                  F.col("_cand.rule_id").alias("rule_id"),
                  F.col("_cand.engine").alias("engine"),
                  F.col("_cand.severity").alias("severity"),
                  F.lit(None).cast(StringType()).alias("path_template"),
                  F.lit("open").alias("status"),
                  F.col("_cand.confidence").alias("confidence"),
                  F.col("_cand.model_score").alias("model_score"),
                  F.to_json(F.struct(
                      F.col("req_cnt"), F.col("n404"), F.col("uniq_path"),
                      F.col("path_entropy"), F.col("n_sens"), F.col("n_inj"),
                      F.col("ocsvm_score"), F.col("iforest_score"),
                      F.col("model_score"), F.col("c_rule"), F.col("s_fused"),
                      F.lit(args.w1).alias("w1"), F.lit(args.tau_fused).alias("tau_fused"),
                      F.lit(args.tau_model).alias("tau_model"))).alias("evidence")))

    sinks = {s.strip() for s in args.sink.split(",") if s.strip()}

    if "parquet" in sinks:
        def write_batch(batch_df, epoch_id):
            if batch_df.rdd.isEmpty():
                return
            (batch_df.withColumn("dt", F.to_date("ts"))
             .write.mode("append").partitionBy("dt").parquet(args.lake))
        (alerts.writeStream.foreachBatch(write_batch)
         .option("checkpointLocation", args.checkpoint + "/parquet")
         .trigger(processingTime=args.trigger).start())

    if "kafka" in sinks:
        (alerts.select(F.to_json(F.struct(*ALERT_COLS)).alias("value"))
         .writeStream.format("kafka")
         .option("kafka.bootstrap.servers", args.bootstrap)
         .option("topic", args.alert_topic)
         .option("checkpointLocation", args.checkpoint + "/kafka")
         .trigger(processingTime=args.trigger).start())

    if "console" in sinks:
        (alerts.writeStream.format("console")
         .option("truncate", "false").option("numRows", "10")
         .option("checkpointLocation", args.checkpoint + "/console")
         .trigger(processingTime=args.trigger).start())

    print("[run] model/fused scoring started; sinks=%s w1=%.2f tau_fused=%.2f tau_model=%.2f" % (
        sorted(sinks), args.w1, args.tau_fused, args.tau_model))
    spark.streams.awaitAnyTermination()


if __name__ == "__main__":
    main()