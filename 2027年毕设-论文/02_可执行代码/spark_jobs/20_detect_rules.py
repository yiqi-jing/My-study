#!/usr/bin/env python3
# 运行位置：VM1（三节点集群，上传后运行）/ 宿主机 WSL（单机 local）
"""
规则检测基线（实验矩阵里的 E1：Rule-only）

刻意做成"能跑通、指标一般"的基线，原因：
  1) 论文需要 E1 作为对照，自己写的规则反而更清楚阈值怎么来的；
  2) 它把"窗口聚合 -> 判定 -> 告警结构"这条管子打通，
     后面接入 OCSVM / IsolationForest 只需要替换 judge 那一段；
  3) 告警量、误报率都是真实可测的，便于第五章做收敛对比。

当前实现的规则
--------------
  R_SCAN_404     1 分钟内同一源 IP 的 404 次数 >= 20
  R_SCAN_PATHS   1 分钟内同一源 IP 访问的不同路径模板数 >= 15
  R_SCAN_ENTROPY 1 分钟内路径模板香农熵 >= 3.5 bit
  R_RECON_SENS   1 分钟内命中敏感路径 >= 3 次（.git/.env/phpmyadmin...）
  R_INJECT       1 分钟内命中注入/穿越载荷 >= 2 次
  R_BRUTE        5 分钟内同源 IP 登录失败 >= 5 次

用法（deploy 目录下）：
  spark-submit --master local[4] \
    --packages org.apache.spark:spark-sql-kafka-0-10_2.12:3.5.3 \
    --py-files ../spark_jobs/common.py \
    ../spark_jobs/20_detect_rules.py \
      --lake ../data/lake/alerts \
      --checkpoint ../data/checkpoint/detect \
      --sink parquet,console
"""

import argparse
import os
import sys
import uuid

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import common  # noqa: E402
from pyspark.sql import functions as F  # noqa: E402
from pyspark.sql.types import DoubleType, StringType, TimestampType  # noqa: E402

# 阈值集中在这里，方便做敏感性实验（论文 5.5）
TH = {
    "n404": 20,
    "uniq_path": 15,
    "entropy": 3.5,
    "sensitive": 3,
    "inject": 2,
    "brute_fail": 5,
}


def _uid():
    def f(ip, rule, ts):
        if ip is None or ts is None:
            return None
        return str(uuid.uuid5(uuid.NAMESPACE_URL, f"{ip}|{rule}|{ts}"))
    return F.udf(f, StringType())


ALERT_COLS = ["alert_uid", "ts", "src_ip", "category", "rule_id", "engine",
              "severity", "path_template", "status", "confidence",
              "model_score", "evidence"]


def base_alert(df, **kw):
    """把各规则的中间结果统一成告警结构。"""
    return df.select(
        _uid()(F.col("src_ip"), F.col("rule_id"), F.col("ts")).alias("alert_uid"),
        F.col("ts").cast(TimestampType()).alias("ts"),
        F.col("src_ip"),
        F.col("category"),
        F.col("rule_id"),
        F.lit("rule").alias("engine"),
        F.col("severity").cast("int").alias("severity"),
        F.col("path_template"),
        F.lit("open").alias("status"),
        F.lit(kw.get("confidence", 0.8)).cast("double").alias("confidence"),
        F.lit(None).cast(DoubleType()).alias("model_score"),
        F.to_json(F.col("ev")).alias("evidence"),
    )


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--bootstrap", default="localhost:9092")
    ap.add_argument("--topic-access", default="web-access")
    ap.add_argument("--topic-login", default="web-login")
    ap.add_argument("--lake", default="../data/lake/alerts")
    ap.add_argument("--checkpoint", default="../data/checkpoint/detect")
    ap.add_argument("--trigger", default="10 seconds")
    ap.add_argument("--sink", default="parquet,console",
                    help="逗号分隔：parquet / kafka / console")
    ap.add_argument("--alert-topic", default="alert-events")
    args = ap.parse_args()

    spark = common.spark_session("logdet-detect-rules")
    spark.sparkContext.setLogLevel("WARN")

    def read(topic):
        return (spark.readStream.format("kafka")
                .option("kafka.bootstrap.servers", args.bootstrap)
                .option("subscribe", topic)
                .option("startingOffsets", "latest")
                .option("failOnDataLoss", "false")
                .load())

    # ---------------------------------------------------------------- access
    ev = common.access_events(common.envelope(read(args.topic_access)))
    ev = ev.filter(F.col("src_ip").isNotNull() & F.col("event_ts").isNotNull())
    ev = ev.withWatermark("event_ts", "2 minutes")

    # 事件级标记：敏感路径 / 注入载荷
    flagged = (ev
               .withColumn("is_sens", common._sensitive_udf(F.col("path")))
               .withColumn("is_inj", common._inject_udf(F.col("path"))))

    # 1 分钟窗口的源 IP 画像（任务②的"流式基线"最小实现）
    win = (flagged
           .groupBy(F.window("event_ts", "1 minute").alias("w"), "src_ip")
           .agg(F.count("*").alias("req_cnt"),
                F.sum(F.when(F.col("status") == 404, 1).otherwise(0)).alias("n404"),
                F.approx_count_distinct("path_template").alias("uniq_path"),
                F.sum(F.when(F.col("is_sens"), 1).otherwise(0)).alias("n_sens"),
                F.sum(F.when(F.col("is_inj"), 1).otherwise(0)).alias("n_inj"),
                F.slice(F.collect_set("path_template"), 1, 200).alias("templates"))
           .withColumn("path_entropy", common.entropy_udf(F.col("templates"))))

    scan_cond = ((F.col("n404") >= TH["n404"]) |
                 (F.col("uniq_path") >= TH["uniq_path"]) |
                 (F.col("path_entropy") >= TH["entropy"]))

    scan = (win.filter(scan_cond)
            .select(
                F.col("w.start").alias("ts"),
                F.col("src_ip"),
                F.lit("scan").alias("category"),
                F.when(F.col("n404") >= TH["n404"], F.lit("R_SCAN_404"))
                 .when(F.col("uniq_path") >= TH["uniq_path"], F.lit("R_SCAN_PATHS"))
                 .otherwise(F.lit("R_SCAN_ENTROPY")).alias("rule_id"),
                F.when(F.col("n404") >= TH["n404"], F.lit(1)).otherwise(F.lit(2)).alias("severity"),
                F.lit(None).cast(StringType()).alias("path_template"),
                F.struct("req_cnt", "n404", "uniq_path", "path_entropy").alias("ev")))

    sens = (win.filter(F.col("n_sens") >= TH["sensitive"])
            .select(
                F.col("w.start").alias("ts"),
                F.col("src_ip"),
                F.lit("scan").alias("category"),
                F.lit("R_RECON_SENS").alias("rule_id"),
                F.lit(2).alias("severity"),
                F.lit(None).cast(StringType()).alias("path_template"),
                F.struct("n_sens", "req_cnt").alias("ev")))

    inj = (win.filter(F.col("n_inj") >= TH["inject"])
           .select(
               F.col("w.start").alias("ts"),
               F.col("src_ip"),
               F.lit("inject").alias("category"),
               F.lit("R_INJECT").alias("rule_id"),
               F.lit(1).alias("severity"),
               F.lit(None).cast(StringType()).alias("path_template"),
               F.struct("n_inj", "req_cnt").alias("ev")))

    # ---------------------------------------------------------------- login
    lg = common.login_events(common.envelope(read(args.topic_login)))
    lg = lg.filter(F.col("src_ip").isNotNull() & F.col("event_ts").isNotNull())
    lg = lg.withWatermark("event_ts", "5 minutes")

    brute = (lg.filter(F.col("event_type") == "login_failed")
             .groupBy(F.window("event_ts", "5 minutes").alias("w"), "src_ip")
             .agg(F.count("*").alias("fails"))
             .filter(F.col("fails") >= TH["brute_fail"])
             .select(
                 F.col("w.start").alias("ts"),
                 F.col("src_ip"),
                 F.lit("brute").alias("category"),
                 F.lit("R_BRUTE").alias("rule_id"),
                 F.lit(1).alias("severity"),
                 F.lit("/login").alias("path_template"),
                 F.struct("fails").alias("ev")))

    # Spark 3.1.3 不允许 union 三个分支（每个分支都引用同一个 streaming Aggregate，
    # 会被 UnsupportedOperationChecker 当成多个 streaming aggregation）。
    # 改为在一次聚合之后用 explode 把同一行的多条规则命中展开成多行。
    alert_ev = F.struct("req_cnt", "n404", "uniq_path", "n_sens", "n_inj", "path_entropy")
    cand_scan = F.when(scan_cond, F.struct(
        F.lit("scan").alias("category"),
        F.when(F.col("n404") >= TH["n404"], F.lit("R_SCAN_404"))
         .when(F.col("uniq_path") >= TH["uniq_path"], F.lit("R_SCAN_PATHS"))
         .otherwise(F.lit("R_SCAN_ENTROPY")).alias("rule_id"),
        F.when(F.col("n404") >= TH["n404"], F.lit(1)).otherwise(F.lit(2)).alias("severity"),
        alert_ev.alias("ev")))
    cand_sens = F.when(F.col("n_sens") >= TH["sensitive"], F.struct(
        F.lit("scan").alias("category"), F.lit("R_RECON_SENS").alias("rule_id"),
        F.lit(2).alias("severity"), alert_ev.alias("ev")))
    cand_inj = F.when(F.col("n_inj") >= TH["inject"], F.struct(
        F.lit("inject").alias("category"), F.lit("R_INJECT").alias("rule_id"),
        F.lit(1).alias("severity"), alert_ev.alias("ev")))

    exploded = win.withColumn(
        "_alert", F.explode(F.filter(F.array(cand_scan, cand_sens, cand_inj), lambda x: x.isNotNull())))
    access_rules = exploded.select(
        F.col("w.start").alias("ts"), F.col("src_ip"),
        F.col("_alert.category").alias("category"),
        F.col("_alert.rule_id").alias("rule_id"),
        F.col("_alert.severity").alias("severity"),
        F.lit(None).cast(StringType()).alias("path_template"),
        F.col("_alert.ev").alias("ev"))
    alerts_access = base_alert(access_rules)
    alerts_brute = base_alert(brute)

    sinks = {s.strip() for s in args.sink.split(",") if s.strip()}

    def start_sinks(alerts, tag):
        if "parquet" in sinks:
            def write_batch(batch_df, epoch_id):
                if batch_df.rdd.isEmpty():
                    return
                (batch_df.withColumn("dt", F.to_date("ts"))
                 .write.mode("append").partitionBy("dt").parquet(args.lake))

            (alerts.writeStream
             .foreachBatch(write_batch)
             .option("checkpointLocation", args.checkpoint + "/" + tag + "/parquet")
             .trigger(processingTime=args.trigger)
             .start())

        if "kafka" in sinks:
            (alerts.select(F.to_json(F.struct(*ALERT_COLS)).alias("value"))
             .writeStream.format("kafka")
             .option("kafka.bootstrap.servers", args.bootstrap)
             .option("topic", args.alert_topic)
             .option("checkpointLocation", args.checkpoint + "/" + tag + "/kafka")
             .trigger(processingTime=args.trigger)
             .start())

        if "console" in sinks:
            (alerts.writeStream
             .format("console")
             .option("truncate", "false")
             .option("numRows", "10")
             .option("checkpointLocation", args.checkpoint + "/" + tag + "/console")
             .trigger(processingTime=args.trigger)
             .start())

    # Spark 3.1.3 不允许一条查询里出现多个 streaming aggregation。
    # 把 access 派生的规则与 login 的 R_BRUTE 拆成两条独立查询，checkpoint 分开。
    start_sinks(alerts_access, "access")
    start_sinks(alerts_brute, "brute")

    print("[run] 规则检测已启动，sinks=", sinks)
    spark.streams.awaitAnyTermination()



if __name__ == "__main__":
    main()
