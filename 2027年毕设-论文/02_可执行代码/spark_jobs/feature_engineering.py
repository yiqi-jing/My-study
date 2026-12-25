# -*- coding: utf-8 -*-
# 运行位置：VM1（三节点集群，上传后运行）/ 宿主机 WSL（单机 local）
"""窗口特征与规则提示（离线试跑与 Spark 作业共用的同一口径）。

1 分钟 tumbling window × 源 IP，特征向量固定为 FEATURE_COLUMNS 的 8 列：
  req_cnt      窗口内 HTTP 请求数
  n404         404 次数
  uniq_path    不同 path_template 数
  path_entropy 路径模板的香农熵 (bit)
  ua_len       User-Agent 长度均值
  avg_rt       响应时间均值（秒）
  post_ratio   POST 请求占比
  sens_ratio   敏感路径占比

辅助计数 n_sens / n_inj / n4xx / n403 保留在窗口表里供规则与证据使用，
不进入模型向量（同样是论文 4.2 的“窗口画像”）。
"""

import math
import re
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone

import common

TZ = timezone(timedelta(hours=8))

FEATURE_COLUMNS = [
    "req_cnt", "n404", "uniq_path", "path_entropy",
    "ua_len", "avg_rt", "post_ratio", "sens_ratio",
]

# 与 20_detect_rules.py 的 TH 保持一致（单元测试会核对）
RULE_THRESHOLDS = {
    "n404": 20, "uniq_path": 15, "entropy": 3.5,
    "sensitive": 3, "inject": 2, "brute_fail": 5,
}
RULE_CONFIDENCE = 0.8   # 与现有 base_alert 的默认 confidence 一致


def _ev(ev, *names, default=None):
    for n in names:
        if n in ev and ev[n] is not None:
            return ev[n]
    return default


def to_epoch(value):
    """datetime / epoch(秒或毫秒) / ISO 字符串 -> epoch 秒（float）。"""
    if value is None:
        return None
    if isinstance(value, datetime):
        return float(value.timestamp())
    if isinstance(value, (int, float)):
        v = float(value)
        return v / 1000.0 if v > 1e11 else v
    s = str(value).strip()
    if not s:
        return None
    if s.endswith("Z"):
        s = s[:-1] + "+00:00"
    for fmt in ("%Y-%m-%dT%H:%M:%S.%f%z",
                "%Y-%m-%dT%H:%M:%S%z",
                "%Y-%m-%dT%H:%M:%S.%f",
                "%Y-%m-%dT%H:%M:%S"):
        try:
            d = datetime.strptime(s, fmt)
            if d.tzinfo is None:
                d = d.replace(tzinfo=TZ)
            return float(d.timestamp())
        except ValueError:
            continue
    # +08:00 -> +0800（部分 Python 版本对 %z 的冒号支持不一致）
    try:
        d = datetime.strptime(re.sub(r"([+-]\d\d):(\d\d)$", r"\1\2", s), "%Y-%m-%dT%H:%M:%S.%f%z")
        return float(d.timestamp())
    except ValueError:
        return None


def event_epoch(ev):
    return to_epoch(_ev(ev, "event_epoch", "ts_epoch", "event_ts", "ts"))


def window_floor(epoch, window_sec=60):
    return int(math.floor(float(epoch) / window_sec)) * int(window_sec)


def windowize(events, window_sec=60):
    """normalized access 事件 -> list[window dict]。

    事件应为扁平字典（log_type=access/...；event_ts 或 event_epoch）。
    输入可混有 login 事件时只统计 access。返回按 window_start, src_ip 排序。
    """
    buckets = defaultdict(list)
    for ev in events:
        lt = _ev(ev, "log_type", "type", default="access")
        if lt not in (None, "access"):
            continue
        ep = event_epoch(ev)
        ip = _ev(ev, "src_ip", "ip")
        if ep is None or not ip:
            continue
        buckets[(window_floor(ep, window_sec), str(ip))].append(ev)

    out = []
    for (ws, ip), rows in buckets.items():
        n = len(rows)
        statuses = [int(_ev(r, "status", default=0) or 0) for r in rows]
        templates = []
        n_sens = 0
        n_inj = 0
        for r in rows:
            p = _ev(r, "path", default="/") or "/"
            templates.append(_ev(r, "path_template", "template") or common.normalize_path(p))
            n_sens += 1 if common.is_sensitive(p) else 0
            n_inj += 1 if common.is_injection(p) else 0
        ent = common.shannon_entropy(templates)
        ua_lens = [len(_ev(r, "ua", default="") or "") for r in rows]
        rts = [float(_ev(r, "rt", default=0) or 0) for r in rows]
        posts = [1 for r in rows if str(_ev(r, "method", default="GET")).upper() == "POST"]
        ua_counter = Counter([_ev(r, "ua", default="") or "" for r in rows])
        out.append({
            "window_start": ws,
            "window_end": ws + window_sec,
            "src_ip": ip,
            "req_cnt": n,
            "n404": sum(1 for s in statuses if s == 404),
            "n403": sum(1 for s in statuses if s == 403),
            "n4xx": sum(1 for s in statuses if 400 <= s < 500),
            "uniq_path": len(set(templates)),
            "path_entropy": round(float(ent), 6),
            "ua_len": round(sum(ua_lens) / float(n), 3),
            "avg_rt": round(sum(rts) / float(n), 6),
            "post_ratio": round(len(posts) / float(n), 6),
            "n_sens": n_sens,
            "n_inj": n_inj,
            "sens_ratio": round(n_sens / float(n), 6),
            "ua_modal": ua_counter.most_common(1)[0][0] if ua_counter else "",
        })
    out.sort(key=lambda w: (w["window_start"], w["src_ip"]))
    return out


def login_windowize(login_events, window_sec=300):
    """login 事件 -> 5 分钟窗口的失败/成功/越权尝试计数（供规则与链使用）。"""
    buckets = defaultdict(list)
    for ev in login_events:
        ep = event_epoch(ev)
        ip = _ev(ev, "src_ip", "ip")
        if ep is None or not ip:
            continue
        buckets[(window_floor(ep, window_sec), str(ip))].append(ev)
    out = []
    for (ws, ip), rows in buckets.items():
        evtype = [_ev(r, "event_type", "eventType", "event", default="") for r in rows]
        out.append({
            "window_start": ws, "window_end": ws + window_sec, "src_ip": ip,
            "login_fails": sum(1 for x in evtype if x == "login_failed"),
            "login_ok": sum(1 for x in evtype if x == "login_success"),
            "idor_attempts": sum(1 for x in evtype if x == "idor_attempt"),
            "authz_denied": sum(1 for x in evtype if x == "authz_denied"),
        })
    out.sort(key=lambda w: (w["window_start"], w["src_ip"]))
    return out


def rule_hits_for_window(w):
    """1 分钟 access 窗口的规则命中；与 20_detect_rules.py 的优先级一致。"""
    hits = []
    n404 = w.get("n404", 0) or 0
    uniq = w.get("uniq_path", 0) or 0
    ent = w.get("path_entropy", 0.0) or 0.0
    if n404 >= RULE_THRESHOLDS["n404"]:
        hits.append({"rule_id": "R_SCAN_404", "category": "scan", "severity": 1})
    elif uniq >= RULE_THRESHOLDS["uniq_path"]:
        hits.append({"rule_id": "R_SCAN_PATHS", "category": "scan", "severity": 2})
    elif ent >= RULE_THRESHOLDS["entropy"]:
        hits.append({"rule_id": "R_SCAN_ENTROPY", "category": "scan", "severity": 2})
    if (w.get("n_sens", 0) or 0) >= RULE_THRESHOLDS["sensitive"]:
        hits.append({"rule_id": "R_RECON_SENS", "category": "scan", "severity": 2})
    if (w.get("n_inj", 0) or 0) >= RULE_THRESHOLDS["inject"]:
        hits.append({"rule_id": "R_INJECT", "category": "inject", "severity": 1})
    return hits


def rule_hits_for_login(w):
    """5 分钟 login 窗口带来的 BRUTE / BRUTE_SUCCESS / IDOR 三种链阶段事件。"""
    hits = []
    fails = w.get("login_fails", 0) or 0
    if fails >= RULE_THRESHOLDS["brute_fail"]:
        hits.append({"rule_id": "R_BRUTE", "category": "brute", "severity": 1})
        if (w.get("login_ok", 0) or 0) > 0:
            hits.append({"rule_id": "R_BRUTE_SUCCESS", "category": "auth", "severity": 1})
    if (w.get("idor_attempts", 0) or 0) > 0:
        hits.append({"rule_id": "R_IDOR", "category": "unauth", "severity": 2})
    return hits


def spark_window_features(events_df, window_sec=60):
    """Spark 版同口径 1 分钟窗口聚合（训练读 parquet / 流式检测共用）。"""
    from pyspark.sql import functions as F
    win_spec = "%d seconds" % int(window_sec)
    ev = events_df.filter(F.col("log_type") == "access")
    ev = ev.filter(F.col("src_ip").isNotNull() & F.col("event_ts").isNotNull())
    ev = ev.withColumn("is_sens", common._sensitive_udf(F.col("path")))
    ev = ev.withColumn("is_inj", common._inject_udf(F.col("path")))
    w = (ev.groupBy(F.window("event_ts", win_spec).alias("w"), "src_ip")
         .agg(F.count("*").alias("req_cnt"),
              F.sum(F.when(F.col("status") == 404, 1).otherwise(0)).alias("n404"),
              F.sum(F.when(F.col("status") == 403, 1).otherwise(0)).alias("n403"),
              F.sum(F.when((F.col("status") >= 400) & (F.col("status") < 500), 1).otherwise(0)).alias("n4xx"),
              F.collect_list("path_template").alias("_templates"),
              F.avg(F.coalesce(F.length(F.col("ua")), F.lit(0))).alias("ua_len"),
              F.avg(F.coalesce(F.col("rt"), F.lit(0.0))).alias("avg_rt"),
              F.avg(F.when(F.col("method").isNotNull() & (F.col("method") == "POST"), 1.0).otherwise(0.0)).alias("post_ratio"),
              F.sum(F.when(F.col("is_sens"), 1).otherwise(0)).alias("n_sens"),
              F.sum(F.when(F.col("is_inj"), 1).otherwise(0)).alias("n_inj")))
    w = w.withColumn("uniq_path", F.size(F.array_distinct(F.col("_templates"))))
    w = w.withColumn("path_entropy", common.entropy_udf(F.col("_templates")))
    w = w.withColumn("sens_ratio", F.col("n_sens") / F.col("req_cnt"))
    w = (w.withColumn("window_start", F.col("w.start"))
          .withColumn("window_end", F.col("w.end"))
          .withColumn("window_start_epoch", F.unix_timestamp(F.col("w.start")))
          .drop("w", "_templates"))
    return w


def spark_login_window_features(login_df, window_sec=300):
    """Spark 版 login 5 分钟窗口计数；仅给 30_chain 补充 AUTH/IDOR 阶段用。"""
    from pyspark.sql import functions as F
    w = (login_df.groupBy(F.window("event_ts", "%d seconds" % int(window_sec)).alias("w"), "src_ip")
         .agg(F.sum(F.when(F.col("event_type") == "login_failed", 1).otherwise(0)).alias("login_fails"),
              F.sum(F.when(F.col("event_type") == "login_success", 1).otherwise(0)).alias("login_ok"),
              F.sum(F.when(F.col("event_type") == "idor_attempt", 1).otherwise(0)).alias("idor_attempts"),
              F.sum(F.when(F.col("event_type") == "authz_denied", 1).otherwise(0)).alias("authz_denied"))
         .withColumn("window_start", F.col("w.start"))
         .withColumn("window_end", F.col("w.end"))
         .withColumn("window_start_epoch", F.unix_timestamp(F.col("w.start")))
         .drop("w"))
    return w
