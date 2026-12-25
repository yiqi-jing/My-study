#!/usr/bin/env python3
# -*- coding: utf-8 -*-
# 运行位置：宿主机（本地 Python，离线试跑；不需要 Spark/Kafka）
r"""离线试跑：合成事件的窗口特征 -> 规则 / 模型 -> 融合 -> 攻击链 -> 指标。

数据：experiments/smoke_20261225/sim_events.json（sim.js buildDay 固定种子导出，
      仅用于冒烟 / 回归，不是论文实验结果）。

用法（工作区根目录）：
  .venv\Scripts\python.exe 02_可执行代码\spark_jobs\40_offline_experiment.py \
    --events 02_可执行代码\experiments\smoke_20261225\sim_events.json \
    --outdir 02_可执行代码\experiments\smoke_20261225
"""

import argparse
import json
import math
import os
import sys
import uuid
from collections import defaultdict
from datetime import datetime, timezone, timedelta

import numpy as np

BASE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, BASE)

import feature_engineering as fe  # noqa: E402
import model_core as mc  # noqa: E402
import chain_core as cc  # noqa: E402

TZ = timezone(timedelta(hours=8))
GRID = np.round(np.arange(0.05, 0.96, 0.05), 2)


def _iso(epoch):
    try:
        return datetime.fromtimestamp(float(epoch), TZ).isoformat(timespec="seconds")
    except Exception:
        return None


def load_sim_events(path):
    with open(path, "r", encoding="utf-8") as f:
        payload = json.load(f)
    events = payload.get("events", payload) if isinstance(payload, dict) else payload
    out = []
    for e in events:
        ts = e.get("ts")
        ep = float(ts) / 1000.0 if ts and float(ts) > 1e11 else float(ts or 0)
        out.append({
            "log_type": e.get("type") or "access",
            "event_epoch": ep,
            "event_ts": datetime.fromtimestamp(ep, TZ),
            "src_ip": e.get("ip"),
            "method": e.get("method"),
            "path": e.get("path") or "/",
            "path_template": e.get("template"),
            "status": e.get("status"),
            "bytes": e.get("bytes"),
            "ua": e.get("ua") or "",
            "rt": e.get("rt"),
            "event_type": e.get("eventType"),
            "session_id": e.get("session"),
            "user_name": e.get("user"),
            "truth_stage": e.get("stage"),
            "truth_chain": e.get("chainId"),
        })
    return out


def label_windows(windows, events):
    truth = defaultdict(set)
    chains = defaultdict(set)
    for e in events:
        if e["log_type"] != "access" or not e.get("truth_stage"):
            continue
        ws = fe.window_floor(e["event_epoch"], 60)
        truth[(e["src_ip"], ws)].add(e["truth_stage"])
        if e.get("truth_chain"):
            chains[(e["src_ip"], ws)].add(e["truth_chain"])
    for w in windows:
        sts = truth.get((w["src_ip"], w["window_start"]), set())
        w["label"] = 1 if sts else 0
        w["truth_stages"] = ",".join(sorted(sts))
        w["truth_chains"] = ",".join(sorted(chains.get((w["src_ip"], w["window_start"]), set())))
    return windows


def time_split(windows, ratios):
    """按 window_start 的时间边界切 train/val/test，保证同一时刻不打散。"""
    times = np.array(sorted(w["window_start"] for w in windows), dtype=float)
    if len(times) < 5:
        raise SystemExit("窗口太少，无法时间切分")
    # 与 21_train_models 的 Spark approxQuantile 口径一致：按窗口数取分位
    b1 = float(np.quantile(times, ratios[0]))
    b2 = float(np.quantile(times, ratios[0] + ratios[1]))
    for w in windows:
        w["split"] = "train" if w["window_start"] < b1 else ("val" if w["window_start"] < b2 else "test")
    return {"boundary_val": b1, "boundary_test": b2,
            "boundary_val_iso": _iso(b1), "boundary_test_iso": _iso(b2)}


def binary_metrics(y, p):
    y = np.asarray(y).astype(bool)
    p = np.asarray(p).astype(bool)
    tp = int(np.sum(y & p)); fp = int(np.sum(~y & p))
    fn = int(np.sum(y & ~p)); tn = int(np.sum(~y & ~p))
    prec = tp / float(tp + fp) if tp + fp else 0.0
    rec = tp / float(tp + fn) if tp + fn else 0.0
    f1 = 2 * prec * rec / (prec + rec) if prec + rec else 0.0
    return {"alerts": tp + fp, "tp": tp, "fp": fp, "fn": fn, "tn": tn,
            "precision": round(prec, 4), "recall": round(rec, 4), "f1": round(f1, 4)}


def with_auc(m, y, score):
    try:
        from sklearn.metrics import roc_auc_score
        y = np.asarray(y).astype(int)
        if 0 < y.sum() < len(y):
            m["auc"] = round(float(roc_auc_score(y, np.asarray(score, dtype=float))), 4)
    except Exception:
        pass
    return m


def choose_threshold(y, score):
    """在 grid 上取验证集 F1 最大的阈值；同分取召回更高、告警更少。"""
    best = None
    for t in GRID:
        m = binary_metrics(y, np.asarray(score) >= t)
        key = (m["f1"], m["recall"], m["precision"], -m["alerts"])
        if best is None or key > best[0]:
            best = (key, float(t), m)
    return best[1], best[2]


def make_window_alert(w, pred_score):
    hits = fe.rule_hits_for_window(w)
    if hits:
        h = min(hits, key=lambda x: x["severity"])
        cat, rid, sev = h["category"], h["rule_id"], h["severity"]
    else:
        cat, rid, sev = "anomaly", "FUSED_MODEL", 2
    aid = str(uuid.uuid5(uuid.NAMESPACE_URL, "%s|%s|%s" % (w["src_ip"], w["window_start"], rid)))
    return {
        "alert_uid": aid, "ts": w["window_start"], "src_ip": w["src_ip"],
        "category": cat, "rule_id": rid, "engine": "fused", "severity": sev,
        "confidence": round(float(pred_score), 4), "path_template": None,
        "model_score": w.get("model_score"), "evidence": w.get("truth_stages"),
        "session_key": "ip:" + w["src_ip"],
    }


def login_rule_alerts(login_events):
    """由 login 流得到 R_BRUTE / R_BRUTE_SUCCESS / R_IDOR 事件（带真实发生时间）。"""
    buckets = defaultdict(list)
    for e in login_events:
        ws = fe.window_floor(e["event_epoch"], 300)
        buckets[(e["src_ip"], ws)].append(e)
    out = []
    for (ip, ws), evs in buckets.items():
        evs = sorted(evs, key=lambda x: x["event_epoch"])
        fails = [e for e in evs if e.get("event_type") == "login_failed"]
        oks = [e for e in evs if e.get("event_type") == "login_success"]
        idors = [e for e in evs if e.get("event_type") == "idor_attempt"]
        if len(fails) >= fe.RULE_THRESHOLDS["brute_fail"]:
            ts = fails[fe.RULE_THRESHOLDS["brute_fail"] - 1]["event_epoch"]
            out.append({"alert_uid": str(uuid.uuid5(uuid.NAMESPACE_URL, "login|%s|%s|R_BRUTE" % (ip, ts))),
                        "ts": ts, "src_ip": ip, "category": "brute", "rule_id": "R_BRUTE",
                        "severity": 1, "confidence": fe.RULE_CONFIDENCE, "session_key": "ip:" + ip})
            for e in oks:
                out.append({"alert_uid": str(uuid.uuid5(
                    uuid.NAMESPACE_URL, "login|%s|%s|R_BRUTE_SUCCESS" % (ip, e["event_epoch"]))),
                            "ts": e["event_epoch"], "src_ip": ip, "category": "auth",
                            "rule_id": "R_BRUTE_SUCCESS",
                            "severity": 1, "confidence": fe.RULE_CONFIDENCE,
                            "session_key": "ip:" + ip})
        for e in idors:
            out.append({"alert_uid": str(uuid.uuid5(uuid.NAMESPACE_URL, "login|%s|%s|R_IDOR" % (ip, e["event_epoch"]))),
                        "ts": e["event_epoch"], "src_ip": ip, "category": "unauth", "rule_id": "R_IDOR",
                        "severity": 2, "confidence": fe.RULE_CONFIDENCE, "session_key": "ip:" + ip})
    out.sort(key=lambda a: (a["ts"], a["alert_uid"]))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--events", required=True, help="synthetic events json (sim.js buildDay)")
    ap.add_argument("--outdir", default=".")
    ap.add_argument("--seed", type=int, default=123)
    ap.add_argument("--version", default="smoke-20261225")
    ap.add_argument("--note", default="合成试跑（sim.js buildDay 4 天，seeds 123–126），不是论文实验结果")
    ap.add_argument("--split", default="0.5,0.25,0.25")
    ap.add_argument("--idle-sec", type=int, default=1800)
    args = ap.parse_args()

    ratios = [float(x) for x in args.split.split(",")]
    events = load_sim_events(args.events)
    access = [e for e in events if e["log_type"] == "access"]
    login = [e for e in events if e["log_type"] == "login"]
    windows = label_windows(fe.windowize(access, 60), events)
    # 每窗口加规则命中 + 规则置信度
    for w in windows:
        hits = fe.rule_hits_for_window(w)
        w["rule_hit"] = 1 if hits else 0
        w["rule_conf"] = fe.RULE_CONFIDENCE if hits else 0.0
        w["n_rule_hits"] = len(hits)
    split_meta = time_split(windows, ratios)

    y = np.array([w["label"] for w in windows], dtype=int)
    sp = np.array([w["split"] for w in windows])
    mtr, mva, mte = sp == "train", sp == "val", sp == "test"
    tr_norm = [w for w, yy in zip(windows, y) if w["split"] == "train" and not yy]
    if len(tr_norm) < 10:
        raise SystemExit("正常训练窗口太少（%d），需换数据/种子" % len(tr_norm))

    bundle = mc.fit_model_bundle(tr_norm, seed=args.seed, version=args.version)
    scores = mc.score_windows(bundle, windows)
    s_oc = np.asarray(scores["ocsvm_score"]); s_if = np.asarray(scores["iforest_score"])
    s_mod = np.asarray(scores["model_score"])
    for i, w in enumerate(windows):
        w["model_score"] = round(float(s_mod[i]), 4)

    yv, yt = y[mva], y[mte]
    rv, rt = np.array([w["rule_hit"] for w in windows])[mva], np.array([w["rule_hit"] for w in windows])[mte]
    c_rule = np.array([w["rule_conf"] for w in windows])

    # E0 rule-only
    e0_val = with_auc(binary_metrics(yv, rv), yv, c_rule[mva])
    e0_test = with_auc(binary_metrics(yt, rt), yt, c_rule[mte])
    # E1/E2 model-only thresholds selected on validation
    t_oc, e1_val = choose_threshold(yv, s_oc[mva]); e1_val = with_auc(e1_val, yv, s_oc[mva])
    t_if, e2_val = choose_threshold(yv, s_if[mva]); e2_val = with_auc(e2_val, yv, s_if[mva])
    p_oc_t = s_oc[mte] >= t_oc; p_if_t = s_if[mte] >= t_if
    e1_test = with_auc(binary_metrics(yt, p_oc_t), yt, s_oc[mte])
    e2_test = with_auc(binary_metrics(yt, p_if_t), yt, s_if[mte])

    # 验证集选最优单引擎（按 F1）
    singles = {"E0_rule": (e0_val, e0_test), "E1_ocsvm": (e1_val, e1_test), "E2_iforest": (e2_val, e2_test)}
    best_name = max(singles, key=lambda k: (singles[k][0]["f1"], singles[k][0]["recall"], -singles[k][0]["alerts"]))
    best_val, best_test = singles[best_name]

    # E3 union：规则 OR 模型引擎（threshold 在验证集选 F1 最大）
    best_union = None
    for t in GRID:
        mu = binary_metrics(yv, rv | (s_mod[mva] >= t))
        if (best_union is None or
                (mu["f1"], mu["recall"], -mu["alerts"]) >
                (best_union[1]["f1"], best_union[1]["recall"], -best_union[1]["alerts"])):
            best_union = (float(t), mu)
    t_union, e3_val = best_union
    e3_test = binary_metrics(yt, rt | (s_mod[mte] >= t_union))

    # E4 加权融合：w1（规则）在 0.05..0.95 网格，tau 0.05..0.95；
    # 先卡验证集召回 >= 最优单引擎验证召回 - 0.02，再选验证 F1 最大的。
    rec_floor = best_val["recall"] - 0.02
    best4 = None; feasible_count = 0
    for w1 in np.round(np.arange(0.05, 0.96, 0.05), 2):
        s4 = w1 * c_rule + (1 - w1) * s_mod
        for tau in GRID:
            m = binary_metrics(yv, s4[mva] >= tau)
            feas = m["recall"] >= rec_floor - 1e-12
            if feas: feasible_count += 1
            key = (1 if feas else 0, m["f1"], m["recall"], -m["alerts"])
            if best4 is None or key > best4[0]:
                best4 = (key, float(w1), float(tau), m)
    _, w1, tau4, e4_val = best4
    s4_all = w1 * c_rule + (1 - w1) * s_mod
    p4_t = s4_all[mte] >= tau4
    e4_test = with_auc(binary_metrics(yt, p4_t), yt, s4_all[mte])

    n_best = best_test["alerts"]; n_fused = e4_test["alerts"]
    arr = round(1.0 - (float(n_fused) / n_best), 4) if n_best else None
    recall_gap_pp = round(100.0 * (best_test["recall"] - e4_test["recall"]), 2)
    rec_ok = e4_test["recall"] >= best_test["recall"] - 0.02 - 1e-12
    arr_ok = (arr is not None and arr >= 0.40)

    # ---- chain rebuild (test segment) ----
    t_lo = min(w["window_start"] for w in windows if w["split"] == "test")
    t_hi = max(w["window_end"] for w in windows if w["split"] == "test")
    login_test = [e for e in login if t_lo <= e["event_epoch"] <= t_hi]
    la = login_rule_alerts(login_test)
    wa = []; idx_test = np.where(mte)[0]
    for j, i in enumerate(idx_test):
        if p4_t[j]:
            wa.append(make_window_alert(windows[i], s4_all[i]))
    chain_alerts = sorted(wa + la, key=lambda a: (a["ts"], a.get("alert_uid", "")))
    chains = cc.build_chains(chain_alerts, idle_sec=args.idle_sec)
    for c in chains:
        c["start_iso"] = _iso(c["start_ts"]); c["end_iso"] = _iso(c["end_ts"])
    chain_summary = {
        "alerts_input": len(chain_alerts), "chains_total": len(chains),
        "chains_stage_ge3": sum(1 for c in chains if c["stage_count"] >= 3),
        "chains_broken": sum(1 for c in chains if c["is_broken"]),
        "stage_counts": {s: sum(1 for c in chains if any(x["stage"] == s for x in c["stages"])) for s in cc.STAGE_ORDER},
    }
    truth_chain_ids = set(e.get("truth_chain") for e in events if e.get("truth_chain") and t_lo <= e["event_epoch"] <= t_hi)
    chain_summary["truth_chains_in_test"] = len(truth_chain_ids)

    out = {
        "note": args.note,
        "created_at": datetime.now(TZ).isoformat(timespec="seconds"),
        "dataset": {"events": len(events), "access": len(access), "login": len(login),
                    "windows": len(windows), "positive_windows": int(y.sum()),
                    "split_counts": {k: int(np.sum(sp == k)) for k in ("train", "val", "test")},
                    "train_normal": len(tr_norm),
                    "positives_by_split": {k: int(y[sp == k].sum()) for k in ("train", "val", "test")}},
        "split": split_meta,
        "model": mc.public_meta(bundle),
        "thresholds": {"ocsvm": t_oc, "iforest": t_if, "union_model": t_union,
                       "fused_tau": tau4},
        "fusion": {"w1": w1, "w2": round(1 - w1, 2), "tau": tau4,
                   "selection": "validation: recall>=best_single_validation_recall-0.02; max F1",
                   "feasible_grid_points": feasible_count,
                   "c_rule": fe.RULE_CONFIDENCE,
                   "s_model": "mean(calibrated_ocsvm_score, calibrated_iforest_score)"},
        "results": {
            "validation": {"E0_rule": e0_val, "E1_ocsvm": e1_val, "E2_iforest": e2_val,
                           "E3_union": e3_val, "E4_weighted": e4_val},
            "test": {"E0_rule": e0_test, "E1_ocsvm": e1_test, "E2_iforest": e2_test,
                     "E3_union": e3_test, "E4_weighted": e4_test},
        },
        "best_single_by_validation_f1": best_name,
        "arr": {"n_best": n_best, "n_fused": n_fused, "arr": arr,
                "recall_gap_pp": recall_gap_pp, "recall_within_2pp": rec_ok,
                "arr_ge_40pct": arr_ok},
        "chains": chain_summary,
    }

    os.makedirs(args.outdir, exist_ok=True)
    with open(os.path.join(args.outdir, "offline_result.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=2)
    with open(os.path.join(args.outdir, "chains.json"), "w", encoding="utf-8") as f:
        json.dump(chains, f, ensure_ascii=False, indent=2)
    with open(os.path.join(args.outdir, "chain_alerts.json"), "w", encoding="utf-8") as f:
        json.dump(chain_alerts, f, ensure_ascii=False, indent=2)
    with open(os.path.join(args.outdir, "test_windows.json"), "w", encoding="utf-8") as f:
        json.dump([dict(w, fused_pred=int(p4_t[j]), fused_score=round(float(s4_all[i]), 4),
                            ocsvm_score=round(float(s_oc[i]), 4), iforest_score=round(float(s_if[i]), 4))
                   for j, i in enumerate(idx_test)], f, ensure_ascii=False, indent=2)

    print("== synthetic smoke trial ==")
    print("windows:", len(windows), "positive:", int(y.sum()), "split:", out["dataset"]["split_counts"],
          "pos:", out["dataset"]["positives_by_split"])
    print("thresholds:", out["thresholds"], "fusion:", out["fusion"]["w1"], out["fusion"]["w2"], tau4)
    for name in ("E0_rule", "E1_ocsvm", "E2_iforest", "E3_union", "E4_weighted"):
        m = out["results"]["test"][name]
        print("%-11s P=%.3f R=%.3f F1=%.3f alerts=%d AUC=%s" % (
            name, m["precision"], m["recall"], m["f1"], m["alerts"], m.get("auc")))
    print("best_single:", best_name, "ARR:", arr, "recall_gap_pp:", recall_gap_pp,
          "recall_ok:", rec_ok, "arr_ok:", arr_ok)
    print("chains:", chain_summary)


if __name__ == "__main__":
    main()