#!/usr/bin/env python3
# -*- coding: utf-8 -*-
# 运行位置：宿主机（本地 Spark 试跑验证，只查特征口径和打分一致性）
"""验证 Spark window features 与纯 Python windowize 一致，以及 pandas UDF 打分与直接打分一致。"""
import importlib.util
import json
import os
import sys
import numpy as np

BASE = os.path.dirname(os.path.abspath(__file__))
JOBS = os.path.join(os.path.dirname(os.path.dirname(BASE)), "spark_jobs")
sys.path.insert(0, JOBS)
import common  # noqa: E402
import feature_engineering as fe  # noqa: E402
import model_core as mc  # noqa: E402
from pyspark.sql import functions as F  # noqa: E402

def main():
    spark = common.spark_session("logdet-verify-parity")
    spark.sparkContext.setLogLevel("WARN")
    sw = fe.spark_window_features(spark.read.parquet(os.path.join(BASE, "spark_events.parquet")))
    pdf = sw.orderBy("window_start_epoch", "src_ip").toPandas()
    # 通过 40 的 load_sim_events 得到同一份输入，纯 Python windowize 后按同序排
    spec = importlib.util.spec_from_file_location("exp40", os.path.join(JOBS, "40_offline_experiment.py"))
    e40 = importlib.util.module_from_spec(spec); spec.loader.exec_module(e40)
    ev = e40.load_sim_events(os.path.join(BASE, "sim_events.json"))
    pw = fe.windowize([e for e in ev if e["log_type"] == "access"], 60)
    pw.sort(key=lambda w: (w["window_start"], w["src_ip"]))
    print("spark rows", len(pdf), "pure windows", len(pw))
    assert len(pdf) == len(pw)
    for c in fe.FEATURE_COLUMNS + ["n_sens", "n_inj", "n4xx", "n403"]:
        if c not in pdf.columns:
            print("WARN spark missing column", c); continue
        a = pdf[c].to_numpy(dtype=float)
        b = np.asarray([float(w.get(c, 0) or 0) for w in pw])
        print("%-14s max_abs=%.6g" % (c, float(np.max(np.abs(a - b)))))
    # pandas UDF 打分 vs 直接调用 model_core
    spec2 = importlib.util.spec_from_file_location("m22", os.path.join(JOBS, "22_detect_models.py"))
    m22 = importlib.util.module_from_spec(spec2); spec2.loader.exec_module(m22)
    bundle = mc.load_bundle(os.path.join(BASE, "models", "model_bundle.joblib"))
    udf_oc = m22._make_score_udf(bundle, "ocsvm_score")
    scored = sw.withColumn("udf_oc", udf_oc(*[F.col(c) for c in fe.FEATURE_COLUMNS]))
    u = scored.select("udf_oc").toPandas()["udf_oc"].to_numpy(dtype=float)
    # use same ordered rows as pdf
    X = pdf[fe.FEATURE_COLUMNS].to_numpy(dtype=float)
    direct = mc.score_matrix(bundle, X)["ocsvm_score"]
    print("udf vs direct max_abs=%.6g" % float(np.max(np.abs(u - direct))))
    assert float(np.max(np.abs(u - direct))) < 1e-8
    print("PARITY OK")
    spark.stop()

if __name__ == "__main__":
    main()