# -*- coding: utf-8 -*-
# 运行位置：VM1（三节点集群，上传后运行）/ 宿主机 WSL（单机 local）
"""模型核心：训练、序列化、分数归一化（OCSVM + IsolationForest）。

实现口径对照《规则、两类模型与 ARR》讲义：
  - 只用正常窗口训练（调用方负责过滤 label=1）；
  - 特征先填 0、长尾计数 log1p；OCSVM 前再用 StandardScaler（只用训练集拟合）；
  - OneClassSVM(nu=0.1, kernel=rbf, gamma=scale) 与
    IsolationForest(n_estimators=200, contamination=0.05, random_state=seed)；
  - sklearn 的 decision_function / score_samples 都不是 0–1 的分数，
    要统一方向后用训练集的有效分数分位（1%/99%）校准到 [0,1]；
  - 模型引擎的 s_model 取两个校准后异常分的等权平均（s_ocsvm+s_iforest)/2。
    这是本期的固定口径；E1/E2 仍分别报告单模型。
"""

import math
import numpy as np
import joblib
from sklearn.ensemble import IsolationForest
from sklearn.preprocessing import StandardScaler
from sklearn.svm import OneClassSVM

from feature_engineering import FEATURE_COLUMNS


def feature_matrix(windows, columns=None):
    """list[window dict] -> (n, d) float64 ndarray；缺失/None 填 0。"""
    cols = list(columns or FEATURE_COLUMNS)
    x = np.zeros((len(windows), len(cols)), dtype=float)
    for i, w in enumerate(windows):
        for j, c in enumerate(cols):
            v = w.get(c, 0.0)
            try:
                v = float(v)
            except (TypeError, ValueError):
                v = 0.0
            if not math.isfinite(v):
                v = 0.0
            x[i, j] = v
    return np.nan_to_num(x, nan=0.0, posinf=0.0, neginf=0.0)


def _prep_log(X):
    return np.log1p(np.maximum(np.asarray(X, dtype=float), 0.0))


def _cal_bounds(raw):
    raw = np.asarray(raw, dtype=float)
    lo = float(np.quantile(raw, 0.01))
    hi = float(np.quantile(raw, 0.99))
    if not math.isfinite(lo):
        lo = 0.0
    if not math.isfinite(hi) or hi <= lo:
        hi = lo + 1e-6
    return lo, hi


def _calibrate(raw, lo, hi):
    return np.clip((np.asarray(raw, dtype=float) - lo) / (hi - lo), 0.0, 1.0)


def fit_model_bundle(windows, seed=42, version="v1"):
    """只用正常窗口拟合两个模型并返回可 joblib 持久化的模型 bundle。"""
    X = feature_matrix(windows)
    Xlog = _prep_log(X)
    scaler = StandardScaler().fit(Xlog)
    Z = scaler.transform(Xlog)

    ocsvm = OneClassSVM(kernel="rbf", nu=0.1, gamma="scale")
    ocsvm.fit(Z)
    iforest = IsolationForest(n_estimators=200, contamination=0.05,
                              random_state=seed, n_jobs=-1)
    iforest.fit(Xlog)

    # 异常方向统一为“越大越异常”
    raw_oc = -ocsvm.decision_function(Z)
    raw_if = -iforest.score_samples(Xlog)
    oc_lo, oc_hi = _cal_bounds(raw_oc)
    if_lo, if_hi = _cal_bounds(raw_if)

    return {
        "version": version,
        "feature_columns": list(FEATURE_COLUMNS),
        "scaler": scaler,
        "ocsvm": ocsvm,
        "iforest": iforest,
        "calibration": {
            "ocsvm": {"lo": oc_lo, "hi": oc_hi},
            "iforest": {"lo": if_lo, "hi": if_hi},
        },
        "hyperparams": {
            "ocsvm": {"kernel": "rbf", "nu": 0.1, "gamma": "scale"},
            "iforest": {"n_estimators": 200, "contamination": 0.05},
            "seed": seed,
            "preprocess": "log1p -> StandardScaler (OCSVM only)",
            "model_score": "mean(calibrated_ocsvm, calibrated_iforest)",
        },
        "n_train": int(len(windows)),
    }


def score_matrix(bundle, X, columns=None):
    """返回四个 0–1 异常分列：ocsvm_score / iforest_score / model_score。"""
    cols = columns or bundle.get("feature_columns") or FEATURE_COLUMNS
    X = np.asarray(X, dtype=float)
    Xlog = _prep_log(X)
    Z = bundle["scaler"].transform(Xlog)
    raw_oc = -bundle["ocsvm"].decision_function(Z)
    raw_if = -bundle["iforest"].score_samples(Xlog)
    c = bundle["calibration"]
    s_oc = _calibrate(raw_oc, c["ocsvm"]["lo"], c["ocsvm"]["hi"])
    s_if = _calibrate(raw_if, c["iforest"]["lo"], c["iforest"]["hi"])
    return {
        "ocsvm_score": s_oc.astype(float),
        "iforest_score": s_if.astype(float),
        "model_score": ((s_oc + s_if) / 2.0).astype(float),
    }


def score_windows(bundle, windows):
    return score_matrix(bundle, feature_matrix(windows, bundle.get("feature_columns")))


def save_bundle(bundle, path):
    joblib.dump(bundle, path, compress=3)
    return path


def load_bundle(path):
    return joblib.load(path)


def public_meta(bundle):
    """可 JSON 序列化的模型摘要（写入 model_meta.json）。"""
    c = bundle.get("calibration", {})
    return {
        "version": bundle.get("version"),
        "feature_columns": bundle.get("feature_columns"),
        "hyperparams": bundle.get("hyperparams"),
        "calibration": {k: {"lo": float(v["lo"]), "hi": float(v["hi"])} for k, v in c.items()},
        "n_train": bundle.get("n_train"),
    }
