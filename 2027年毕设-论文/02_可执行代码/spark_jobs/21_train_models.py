#!/usr/bin/env python3
# -*- coding: utf-8 -*-
# 运行位置：VM1（三节点集群，上传后运行）/ 宿主机 WSL（单机 local）
"""21_train_models.py — 离线训练 OCSVM / IsolationForest 并落盘模型 bundle。

输入：`10_to_lake.py` 写出的 events Parquet（含 event_ts/src_ip/log_type/path/path_template/status/method/ua/rt 等列）。
处理：
  1. 复用 feature_engineering.spark_window_features，得到与在线完全同口径的 1 分钟窗口特征；
  2. 可选 --groundtruth 读 truth JSONL（ts/src_ip），把带真值事件的窗口标 label=1；
     训练只用 train 段的 label=0 正常窗口，val 段留给 40_offline_experiment 做阈值选择；
  3. 按 window_start 时间切 50/25/25，不打散时间；
  4. 调 model_core.fit_model_bundle 训练并保存 model_bundle.joblib + model_meta.json。

用法（在 02_可执行代码/deploy 下；--py-files 需带上依赖的模块）：
  spark-submit --master local[2] --conf spark.ui.enabled=false \
    --py-files ../spark_jobs/common.py,../spark_jobs/feature_engineering.py,../spark_jobs/model_core.py \
    ../spark_jobs/21_train_models.py --events ../data/lake/events \
    --groundtruth ../data/groundtruth/all.jsonl --outdir ../models/v1
"""

import argparse
import json
import os
import sys
from datetime import datetime, timezone, timedelta

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import common  # noqa: E402
import feature_engineering as fe  # noqa: E402
import model_core as mc  # noqa: E402
from pyspark.sql import functions as F  # noqa: E402

TZ = timezone(timedelta(hours=8))


def _parse_ratios(text):
    parts = [float(x) for x in str(text).split(",")]
    if len(parts) != 3 or abs(sum(parts) - 1.0) > 1e-6:
        raise argparse.ArgumentTypeError("--split 必须是三个逗号分隔数且和为 1，例如 0.5,0.25,0.25")
    return parts


def _collect_feature_rows(df, limit):
    cols = fe.FEATURE_COLUMNS
    rows = df.orderBy("window_start_epoch").limit(limit).select(*cols).collect()
    out = []
    for r in rows:
        d = {}
        for c in cols:
            v = r[c]
            try:
                v = float(v) if v is not None else 0.0
            except (TypeError, ValueError):
                v = 0.0
            d[c] = v
        out.append(d)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--events", required=True, help="10_to_lake 写出的 events parquet 路径")
    ap.add_argument("--groundtruth", default="", help="truth JSONL（ts/src_ip），用于标 window 的 label")
    ap.add_argument("--outdir", default="../models/v1")
    ap.add_argument("--version", default="v1")
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--window-sec", type=int, default=60)
    ap.add_argument("--split", default="0.5,0.25,0.25")
    ap.add_argument("--max-train", type=int, default=50000)
    ap.add_argument("--min-train", type=int, default=10)
    ap.add_argument("--shuffle-partitions", type=int, default=8)
    args = ap.parse_args()
    ratios = _parse_ratios(args.split)

    spark = common.spark_session("logdet-train-models",
                                 shuffle_partitions=args.shuffle_partitions)
    spark.sparkContext.setLogLevel("WARN")
    events = spark.read.parquet(args.events)
    w = fe.spark_window_features(events, window_sec=args.window_sec)
    w = w.withColumn("window_start_epoch", F.unix_timestamp(F.col("window_start")))
    for c in fe.FEATURE_COLUMNS:
        w = w.withColumn(c, F.coalesce(F.col(c).cast("double"), F.lit(0.0)))

    # 标签：用 (src_ip, window_start) 与 truth 事件窗口对齐。无 truth 时全部按 0（假定输入段为正常）。
    if args.groundtruth:
        truth = spark.read.json(args.groundtruth)
        ts = F.col("ts").cast("timestamp") if "ts" in truth.columns else F.col("timestamp").cast("timestamp")
        truth_win = (truth.select(F.col("src_ip"), ts.alias("ts"))
                     .withColumn("window_start", F.date_trunc("minute", F.col("ts")))
                     .select("src_ip", "window_start").distinct()
                     .withColumn("_is_attack", F.lit(1)))
        w = (w.join(truth_win, ["src_ip", "window_start"], "left")
             .withColumn("label", F.coalesce(F.col("_is_attack"), F.lit(0)))
             .drop("_is_attack"))
    else:
        w = w.withColumn("label", F.lit(0))
        print("[warn] 未提供 --groundtruth：全部窗口当作正常样本；训练前请确认输入为清洁时段")

    # 时间切分（近似分位）：同一 window_start 的所有 IP 一起进同一 split，避免时间泄漏。
    q = w.approxQuantile("window_start_epoch", [ratios[0], ratios[0] + ratios[1]], 0.001)
    if len(q) < 2 or q[0] is None or q[1] is None:
        raise SystemExit("窗口太少，无法完成时间切分")
    w = (w.withColumn("split",
                      F.when(F.col("window_start_epoch") < q[0], F.lit("train"))
                       .when(F.col("window_start_epoch") < q[1], F.lit("val"))
                       .otherwise(F.lit("test"))))
    cnt_rows = w.groupBy("split", "label").count().collect()
    cnt = {(r["split"], int(r["label"])): int(r["count"]) for r in cnt_rows}
    for s in ("train", "val", "test"):
        print("[split] %s: total=%d normal=%d attack=%d" % (
            s, cnt.get((s, 0), 0) + cnt.get((s, 1), 0),
            cnt.get((s, 0), 0), cnt.get((s, 1), 0)))

    normal_train = w.filter((F.col("split") == "train") & (F.col("label") == 0))
    n_norm = normal_train.count()
    if n_norm < args.min_train:
        raise SystemExit("正常训练窗口只有 %d 个（< %d）；请补数据或确认 groundtruth 路径" % (n_norm, args.min_train))
    fit_windows = _collect_feature_rows(normal_train, args.max_train)
    bundle = mc.fit_model_bundle(fit_windows, seed=args.seed, version=args.version)

    # 验证集 AUC（仅便于本次训练记录；阈值/融合权重仍在 40_offline_experiment 里选）。
    val_auc = {}
    try:
        val_rows = (w.filter(F.col("split") == "val").select(*fe.FEATURE_COLUMNS, "label")
                    .limit(args.max_train).collect())
        yv = [int(r["label"]) for r in val_rows]
        if 0 < sum(yv) < len(yv):
            from sklearn.metrics import roc_auc_score
            vw = [{c: float(r[c] or 0) for c in fe.FEATURE_COLUMNS} for r in val_rows]
            sc = mc.score_windows(bundle, vw)
            for name in ("ocsvm_score", "iforest_score", "model_score"):
                val_auc[name] = round(float(roc_auc_score(yv, sc[name])), 4)
    except Exception as exc:  # noqa: BLE001 - 指标记录失败不阻塞训练产出
        print("[warn] 验证集 AUC 未计算：%s" % exc)

    os.makedirs(args.outdir, exist_ok=True)
    bundle_path = os.path.join(args.outdir, "model_bundle.joblib")
    mc.save_bundle(bundle, bundle_path)
    meta = mc.public_meta(bundle)
    meta.update({
        "trained_at": datetime.now(TZ).isoformat(timespec="seconds"),
        "events": args.events, "groundtruth": args.groundtruth or None,
        "window_sec": args.window_sec, "split": ratios,
        "counts": {"train_normal": n_norm, "fit_used": len(fit_windows),
                   "val_windows": cnt.get(("val", 0), 0) + cnt.get(("val", 1), 0)},
        "validation_auc": val_auc,
        "artifact": bundle_path,
    })
    with open(os.path.join(args.outdir, "model_meta.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, indent=2)
    print("[ok] bundle=%s" % bundle_path)
    print("[ok] meta=%s" % os.path.join(args.outdir, "model_meta.json"))
    spark.stop()


if __name__ == "__main__":
    main()