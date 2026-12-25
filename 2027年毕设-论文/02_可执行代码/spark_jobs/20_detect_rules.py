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
  R_BRUTE_SUCCESS 同 5 分钟窗口失败>=5 且出现 login_success（给链的 AUTH 阶段）
  R_IDOR         login 事件 event_type=idor_attempt（给链的 EXPLOIT 阶段）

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
import feature_engineering as fe  # noqa: E402
from pyspark.sql import functions as F  # noqa: E402
from pyspark.sql.types import DoubleType, StringType, TimestampType  # noqa: E402

# 阈值集中在 feature_engineering.RULE_THRESHOLDS（单一来源，方便敏感性实验）
TH = fe.RULE_THRESHOLDS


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
                F.collect_list("path_template").alias("templates"))
           .withColumn("path_entropy", common.entropy_udf(F.col("templates"))))

    scan_cond = ((F.col("n404") >= TH["n404"]) |
                 (F.col("uniq_path") >= TH["uniq_path"]) |
                 (F.col("path_entropy") >= TH["entropy"]))

    # 同一个 access 窗口聚合后，用 explode 把多条规则命中展开成多行；
    # 不要改成 union 多个分支（Spark 3.1.3 会报多个 streaming aggregation）。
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
        "_alert", F.explode(F.filter(F.array(cand_scan, cand_sens, cand_inj),
                                      lambda x: x.isNotNull())))
    access_rules = exploded.select(
        F.col("w.start").alias("ts"), F.col("src_ip"),
        F.col("_alert.category").alias("category"),
        F.col("_alert.rule_id").alias("rule_id"),
        F.col("_alert.severity").alias("severity"),
        F.lit(None).cast(StringType()).alias("path_template"),
        F.col("_alert.ev").alias("ev"))
    alerts_access = base_alert(access_rules)

    # ---------------------------------------------------------------- login
    # 5 分钟窗口同时算：失败次数 / 登录成功数 / IDOR 尝试数。
    # R_BRUTE_SUCCESS 与 R_IDOR 是链重建（30_chain）的 AUTH/EXPLOIT 阶段证据，
    # 与六条 E0 主规则共用同一张 alert 表与同一套 alert_uid 规则。
    lg = common.login_events(common.envelope(read(args.topic_login)))
    lg = lg.filter(F.col("src_ip").isNotNull() & F.col("event_ts").isNotNull())
    lg = lg.withWatermark("event_ts", "5 minutes")

    login_win = (lg.groupBy(F.window("event_ts", "5 minutes").alias("w"), "src_ip")
                 .agg(F.count("*").alias("events"),
                      F.sum(F.when(F.col("event_type") == "login_failed", 1).otherwise(0)).alias("fails"),
                      F.sum(F.when(F.col("event_type") == "login_success", 1).otherwise(0)).alias("ok"),
                      F.sum(F.when(F.col("event_type") == "idor_attempt", 1).otherwise(0)).alias("idor")))

    brute_cond = F.col("fails") >= TH["brute_fail"]
    login_ev = F.struct("events", "fails", "ok", "idor")
    cand_brute = F.when(brute_cond, F.struct(
        F.lit("brute").alias("category"), F.lit("R_BRUTE").alias("rule_id"),
        F.lit(1).alias("severity"), F.lit("/login").alias("path_template"),
        login_ev.alias("ev")))
    cand_brute_ok = F.when(brute_cond & (F.col("ok") > 0), F.struct(
        F.lit("auth").alias("category"), F.lit("R_BRUTE_SUCCESS").alias("rule_id"),
        F.lit(1).alias("severity"), F.lit("/login").alias("path_template"),
        login_ev.alias("ev")))
    cand_idor = F.when(F.col("idor") > 0, F.struct(
        F.lit("unauth").alias("category"), F.lit("R_IDOR").alias("rule_id"),
        F.lit(2).alias("severity"), F.lit("/api/user/{id}").alias("path_template"),
        login_ev.alias("ev")))

    # 同一条聚合结果用 explode 展开多条规则，避免多次 streaming aggregation。
    login_exploded = login_win.withColumn(
        "_alert", F.explode(F.filter(F.array(cand_brute, cand_brute_ok, cand_idor),
                                      lambda x: x.isNotNull())))
    login_rules = login_exploded.select(
        F.col("w.start").alias("ts"), F.col("src_ip"),
        F.col("_alert.category").alias("category"),
        F.col("_alert.rule_id").alias("rule_id"),
        F.col("_alert.severity").alias("severity"),
        F.col("_alert.path_template").alias("path_template"),
        F.col("_alert.ev").alias("ev"))
    alerts_login = base_alert(login_rules)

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
    # 把 access 派生的规则与 login 派生的规则拆成两条独立查询，checkpoint 分开。
    start_sinks(alerts_access, "access")
    start_sinks(alerts_login, "login")

    print("[run] 规则检测已启动，sinks=", sinks)
    spark.streams.awaitAnyTermination()



if __name__ == "__main__":
    main()
