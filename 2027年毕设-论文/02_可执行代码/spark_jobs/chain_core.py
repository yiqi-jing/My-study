# -*- coding: utf-8 -*-
# 运行位置：VM1（三节点集群，上传后运行）/ 宿主机 WSL（单机 local）
"""会话级攻击链状态机（纯 Python 口径；30_chain.py 与离线试跑共用）。

阶段顺序与 web 模拟器一致：RECON -> BRUTE -> AUTH -> EXPLOIT -> PIVOT。
  - 只允许前进：低阶段告警在高级阶段之后到达时记一次 gap，不回退；
  - 跳过的中间阶段记 missing，gap_count += 1；gap_count > 2 时 is_broken=1；
  - 同一阶段多次告警合并到该阶段节点；
  - 同一 session_key 相邻告警超过 idle_sec（默认 30 分钟）视为新会话；
  - chain_uid 由 session_key + start_ts 生成，重跑幂等。
"""

import hashlib
import uuid

from feature_engineering import to_epoch

STAGE_ORDER = ["RECON", "BRUTE", "AUTH", "EXPLOIT", "PIVOT"]
STAGE_INDEX = {s: i for i, s in enumerate(STAGE_ORDER)}
STAGE_NAME = {
    "RECON": "侦察扫描", "BRUTE": "口令爆破", "AUTH": "账户失陷",
    "EXPLOIT": "漏洞利用", "PIVOT": "横向移动",
}

# 规则/模型告警 -> 阶段（两套 map，rule_id 优先）
RULE_STAGE = {
    "R_SCAN_404": "RECON", "R_SCAN_PATHS": "RECON", "R_SCAN_ENTROPY": "RECON",
    "R_RECON_SENS": "RECON", "R_BRUTE": "BRUTE", "R_BRUTE_SUCCESS": "AUTH",
    "R_INJECT": "EXPLOIT", "R_IDOR": "EXPLOIT",
}
CATEGORY_STAGE = {
    "scan": "RECON", "brute": "BRUTE", "auth": "AUTH",
    "inject": "EXPLOIT", "unauth": "EXPLOIT", "pivot": "PIVOT", "exfil": "PIVOT",
}
STAGE_SUMMARY = {
    "RECON": "侦察扫描：短时多路径 / 敏感路径探测",
    "BRUTE": "口令爆破：登录失败集中出现",
    "AUTH": "账户失陷：爆破后登录成功",
    "EXPLOIT": "漏洞利用：注入载荷 / 越权访问",
    "PIVOT": "横向移动 / 数据外传",
}
GAP_BROKEN_THRESHOLD = 2


def infer_stage(alert):
    """从 alert dict 推出阶段；未知返回 None。"""
    st = (alert.get("stage") or "").upper()
    if st in STAGE_INDEX:
        return st
    rid = str(alert.get("rule_id") or "")
    if rid in RULE_STAGE:
        return RULE_STAGE[rid]
    cat = str(alert.get("category") or "").lower()
    if cat in CATEGORY_STAGE:
        return CATEGORY_STAGE[cat]
    return None


def session_key_for_alert(alert):
    """优先显式 session_key / session_id；否则 src_ip + UA 的短哈希，最后 src_ip。"""
    sk = alert.get("session_key")
    if sk:
        return str(sk)
    sid = alert.get("session_id")
    if sid:
        return "sid:" + str(sid)
    ip = str(alert.get("src_ip") or "?")
    ua = alert.get("ua") or alert.get("ua_modal") or ""
    if ua:
        return ip + "|ua:" + hashlib.sha1(str(ua).encode("utf8")).hexdigest()[:10]
    return ip


def _new_state(session_key, src_ip, ts):
    return {
        "session_key": session_key, "src_ip": src_ip,
        "start_ts": ts, "last_ts": ts, "max_rank": -1,
        "stages": {}, "missing": [], "out_of_order": 0, "gap_count": 0,
        "alerts": [],
    }


def _stage_record(state, stage, ts):
    return state["stages"].get(stage)


def feed_state(state, alert, ts=None):
    """把一个告警喂给会话状态（就地修改并返回 state）。"""
    if ts is None:
        ts = to_epoch(alert.get("ts") or alert.get("event_ts") or alert.get("time"))
    if ts is None:
        return state
    ts = float(ts)
    stage = infer_stage(alert)
    if stage is None:
        return state
    rank = STAGE_INDEX[stage]
    state["alerts"].append(str(alert.get("alert_uid") or ""))
    state["last_ts"] = max(state["last_ts"], ts)
    state["start_ts"] = min(state["start_ts"], ts)
    prev = _stage_record(state, stage, ts)
    if prev is not None:
        # 同阶段重复告警：合并，不推进状态
        prev["n"] += 1
        prev["alert_uids"].append(str(alert.get("alert_uid") or ""))
        prev["ts"] = min(prev["ts"], ts)
        return state
    if rank > state["max_rank"]:
        for r in range(state["max_rank"] + 1, rank):
            sk = STAGE_ORDER[r]
            if sk not in state["stages"]:
                state["missing"].append(sk)
                state["gap_count"] += 1
        state["max_rank"] = rank
        state["stages"][stage] = {
            "stage": stage, "stage_order": rank + 1, "ts": ts, "n": 1,
            "alert_uids": [str(alert.get("alert_uid") or "")],
            "rule_ids": [str(alert.get("rule_id") or "")],
            "evidence": [alert.get("evidence")],
        }
    else:
        # 阶段只前进：高级阶段之后的低阶段告警记 gap，不回退
        state["out_of_order"] += 1
        state["gap_count"] += 1
        state["stages"].setdefault(stage, {
            "stage": stage, "stage_order": rank + 1, "ts": ts, "n": 0,
            "alert_uids": [], "rule_ids": [], "evidence": [],
            "late": True,
        })
        rec = state["stages"][stage]
        rec["n"] += 1
        rec["alert_uids"].append(str(alert.get("alert_uid") or ""))
        rec["rule_ids"].append(str(alert.get("rule_id") or ""))
        rec["evidence"].append(alert.get("evidence"))
        rec["ts"] = min(rec.get("ts", ts), ts)
    return state


def finalize_state(state):
    """输出一条 shape 对齐 attack_chain 的 dict（含 stages 列表）。"""
    if not state["stages"]:
        return None
    max_rank = state["max_rank"]
    max_stage = STAGE_ORDER[max_rank] if max_rank >= 0 else None
    stage_count = len(state["stages"])
    conf = 0.95 - 0.08 * len(state["missing"]) - 0.10 * state["out_of_order"]
    conf = max(0.30, min(0.99, conf))
    start = float(state["start_ts"]); end = float(state["last_ts"])
    uid = str(uuid.uuid5(uuid.NAMESPACE_URL, "logdet-chain|%s|%d" % (state["session_key"], int(start))))
    stages = []
    for s in STAGE_ORDER:
        rec = state["stages"].get(s)
        if not rec:
            continue
        rid = sorted(set([x for x in rec.get("rule_ids", []) if x]))
        summary = "%s（%d 条告警%s）" % (
            STAGE_SUMMARY.get(s, s), rec.get("n", 0),
            "；规则=" + ",".join(rid) if rid else "")
        stages.append({
            "stage": s, "stage_order": rec.get("stage_order", STAGE_INDEX[s] + 1),
            "ts": rec["ts"], "alert_uids": rec.get("alert_uids", []),
            "summary": summary, "evidence": rec.get("evidence", []),
            "late": bool(rec.get("late")),
        })
    return {
        "chain_uid": uid, "src_ip": state["src_ip"],
        "session_key": state["session_key"],
        "start_ts": start, "end_ts": end, "duration_sec": int(max(0, end - start)),
        "stage_count": stage_count, "max_stage": max_stage,
        "confidence": round(conf, 4),
        "is_broken": 1 if state["gap_count"] > GAP_BROKEN_THRESHOLD else 0,
        "is_false": 0, "label": None,
        "gap_count": state["gap_count"], "missing": list(state["missing"]),
        "out_of_order": state["out_of_order"],
        "stages": stages,
    }


def build_chains(alerts, idle_sec=1800):
    """离线批量版：按时间排序，同 session_key 空闲超时切新链。返回 chain dict 列表。"""
    items = []
    for i, a in enumerate(alerts or []):
        ts = to_epoch(a.get("ts") or a.get("event_ts"))
        if ts is None:
            continue
        items.append((float(ts), i, a))
    items.sort(key=lambda x: (x[0], x[1]))
    states = {}
    done = []
    for ts, _, a in items:
        sk = session_key_for_alert(a)
        st = states.get(sk)
        if st is not None and ts - st["last_ts"] > idle_sec:
            ch = finalize_state(st)
            if ch:
                done.append(ch)
            del states[sk]
            st = None
        if st is None:
            st = _new_state(sk, str(a.get("src_ip") or "?"), ts)
            states[sk] = st
        feed_state(st, a, ts)
    for st in states.values():
        ch = finalize_state(st)
        if ch:
            done.append(ch)
    done.sort(key=lambda c: (c["start_ts"], c["chain_uid"]))
    return done
