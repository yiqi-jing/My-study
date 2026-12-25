#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""LogDet 实时大屏只读 API。运行在 node1（只用标准库 HTTP + mysql.connector + kafka-python）。

端点：
  GET /api/live/health
  GET /api/live/overview    总览：KPI / 趋势 / 类别 / 告警 / 链 / 来源 / 真值 / 模型 / Kafka
  GET /api/live/alerts?limit=200
  GET /api/live/chains

    /export/server/venv-logdet/bin/python deploy/scripts/live_dashboard_api.py --port 8766
"""
import argparse
import ipaddress
import json
import os
import threading
import time
import traceback
import urllib.request
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

import mysql.connector

try:
    from kafka import KafkaConsumer, TopicPartition
except Exception:  # kafka-python 可选，缺了也能跑 MySQL 部分
    KafkaConsumer = None
    TopicPartition = None

TZ = timezone(timedelta(hours=8))
ARGS = None
_kafka_cache = {"t": 0.0, "value": None}
_kafka_prev = {"total": None, "t": 0.0}
_GEO_LOCK = threading.Lock()
_GEO_FIELDS = "status,message,country,countryCode,regionName,city,lat,lon,isp,org,as,query"


def _conn():
    return mysql.connector.connect(
        host=ARGS.mysql_host, port=ARGS.mysql_port,
        user=ARGS.mysql_user, password=ARGS.mysql_password,
        database=ARGS.mysql_database, connection_timeout=5,
    )


def _parse_json_field(v):
    if v is None or isinstance(v, (dict, list)):
        return v
    if isinstance(v, (bytes, bytearray)):
        v = v.decode("utf-8", "replace")
    if isinstance(v, str):
        try:
            return json.loads(v)
        except Exception:
            return v
    return v


def _plain_row(r):
    out = {}
    for k, v in r.items():
        if isinstance(v, datetime):
            out[k] = v.strftime("%Y-%m-%d %H:%M:%S")
        elif isinstance(v, (bytes, bytearray)):
            out[k] = v.decode("utf-8", "replace")
        else:
            out[k] = v
    if "evidence" in out:
        out["evidence"] = _parse_json_field(out["evidence"])
    if "metrics" in out:
        out["metrics"] = _parse_json_field(out["metrics"])
    return out


def _num(v):
    try:
        return int(v)
    except Exception:
        try:
            return float(v)
        except Exception:
            return v


def _kafka_counts():
    now = time.time()
    if _kafka_cache["value"] is not None and now - _kafka_cache["t"] < 0.9:
        return _kafka_cache["value"]
    out = {"ok": False, "access": 0, "login": 0, "alert_events": 0, "total": 0}
    if KafkaConsumer is None:
        out["error"] = "kafka-python not installed"
        return out
    consumer = None
    try:
        consumer = KafkaConsumer(
            bootstrap_servers=[ARGS.kafka_bootstrap], group_id=None,
            enable_auto_commit=False, request_timeout_ms=4000,
            api_version_auto_timeout_ms=4000,
        )
        for key, topic in (("access", "web-access"), ("login", "web-login"), ("alert_events", "alert-events")):
            ps = consumer.partitions_for_topic(topic) or set()
            if not ps:
                continue
            tps = [TopicPartition(topic, int(p)) for p in sorted(ps)]
            out[key] = int(sum(consumer.end_offsets(tps).values()))
        out["total"] = int(out["access"] + out["login"])
        out["ok"] = True
        now2 = time.time()
        if _kafka_prev["total"] is not None and now2 > _kafka_prev["t"]:
            out["rate_per_sec"] = round(max(0.0, (out["total"] - _kafka_prev["total"]) / (now2 - _kafka_prev["t"])), 2)
            out["rate_window_sec"] = round(now2 - _kafka_prev["t"], 1)
        else:
            out["rate_per_sec"] = None
            out["rate_window_sec"] = None
        _kafka_prev["total"] = out["total"]
        _kafka_prev["t"] = now2
    except Exception as exc:
        out["error"] = str(exc)
    finally:
        if consumer is not None:
            try:
                consumer.close()
            except Exception:
                pass
    _kafka_cache["t"] = time.time()
    _kafka_cache["value"] = out
    return out




def _is_public_ip(ip):
    try:
        a = ipaddress.ip_address(str(ip))
        return not (a.is_private or a.is_loopback or a.is_link_local or a.is_reserved
                    or a.is_multicast or a.is_unspecified)
    except Exception:
        return False


def _geo_http(url):
    req = urllib.request.Request(url, headers={"User-Agent": "LogDet-live-api/1.0"})
    with urllib.request.urlopen(req, timeout=8) as r:
        return json.loads(r.read().decode("utf-8"))


def _geo_cache_read():
    try:
        with open(ARGS.geo_cache, "r", encoding="utf-8") as f:
            o = json.load(f)
        if isinstance(o, dict):
            return o
    except Exception:
        pass
    return {"updated_at": None, "source": "ip-api.com", "ips": {}, "target": None}


def _geo_cache_write(o):
    try:
        tmp = ARGS.geo_cache + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(o, f, ensure_ascii=False, indent=2)
        os.replace(tmp, ARGS.geo_cache)
    except Exception:
        traceback.print_exc()


def _geo_ensure(ips):
    """用 ip-api.com 补全缺失的公网源 IP 与目标出口位置（带磁盘缓存，避免频繁请求）。"""
    with _GEO_LOCK:
        o = _geo_cache_read()
        im = o.setdefault("ips", {})
        todo = [ip for ip in ips if _is_public_ip(ip) and ip not in im]
        changed = False
        for ip in todo[:20]:
            try:
                rec = _geo_http("http://ip-api.com/json/" + ip + "?fields=" + _GEO_FIELDS)
            except Exception as exc:
                rec = {"status": "error", "query": ip, "error": str(exc)}
            rec["checked_at"] = datetime.now(TZ).strftime("%Y-%m-%d %H:%M:%S")
            im[ip] = rec
            changed = True
            print("[geo] %s -> %s" % (ip, rec.get("country") or rec.get("status")), flush=True)
            time.sleep(0.25)
        if not o.get("target"):
            try:
                o["target"] = _geo_http("http://ip-api.com/json/?fields=" + _GEO_FIELDS)
                changed = True
                print("[geo] target egress -> %s" % o["target"].get("city"), flush=True)
            except Exception:
                traceback.print_exc()
        if changed:
            o["source"] = "ip-api.com"
            o["updated_at"] = datetime.now(TZ).strftime("%Y-%m-%d %H:%M:%S")
            _geo_cache_write(o)


def _geo_warm_loop():
    time.sleep(1)
    while True:
        try:
            conn = _conn()
            cur = conn.cursor(dictionary=True)
            cur.execute("SELECT src_ip, COUNT(*) AS n FROM alert GROUP BY src_ip")
            ips = [str(r["src_ip"]) for r in cur.fetchall()]
            cur.close(); conn.close()
            _geo_ensure(ips)
        except Exception:
            traceback.print_exc()
        time.sleep(10)


def _source_counts():
    conn = _conn()
    cur = conn.cursor(dictionary=True)
    try:
        cur.execute("SELECT src_ip, COUNT(*) AS n FROM alert GROUP BY src_ip ORDER BY n DESC, src_ip")
        return [{"ip": str(r["src_ip"]), "n": int(r["n"])} for r in cur.fetchall()]
    finally:
        cur.close(); conn.close()


def _build_geo(sources):
    o = _geo_cache_read()
    t = o.get("target") or {}
    target = None
    if t.get("lat") is not None:
        target = {"lat": t.get("lat"), "lon": t.get("lon"), "city": t.get("city"),
                  "regionName": t.get("regionName"), "country": t.get("country"),
                  "countryCode": t.get("countryCode"), "ip": t.get("query"),
                  "isp": t.get("isp"), "approx": True}
    items, internal, unknown = [], [], []
    im = o.get("ips") or {}
    for s in sources:
        ip = str(s["ip"]); n = int(s["n"])
        if _is_public_ip(ip):
            rec = im.get(ip) or {}
            if rec.get("status") == "success" and rec.get("lat") is not None:
                items.append({"ip": ip, "n": n, "country": rec.get("country"),
                              "countryCode": rec.get("countryCode"), "regionName": rec.get("regionName"),
                              "city": rec.get("city"), "lat": rec.get("lat"), "lon": rec.get("lon"),
                              "isp": rec.get("isp"), "org": rec.get("org"), "as": rec.get("as")})
            else:
                unknown.append({"ip": ip, "n": n})
        else:
            internal.append({"ip": ip, "n": n})
    items.sort(key=lambda x: -x["n"])
    return {"ok": True, "source": "ip-api.com", "updated_at": o.get("updated_at"),
            "target": target, "items": items, "internal": internal, "unknown": unknown}


def snapshot_geo():
    g = _build_geo(_source_counts())
    return g


def snapshot_overview():
    conn = _conn()
    conn.autocommit = True
    cur = conn.cursor(dictionary=True)
    try:
        cur.execute("SELECT COUNT(*) AS n FROM alert")
        total = int(cur.fetchone()["n"])
        cur.execute("SELECT COUNT(*) AS n FROM alert WHERE status = %s", ("open",))
        open_n = int(cur.fetchone()["n"])

        cur.execute("SELECT engine, COUNT(*) AS n FROM alert GROUP BY engine ORDER BY n DESC, engine ASC")
        by_engine = {str(r["engine"]): int(r["n"]) for r in cur.fetchall()}
        cur.execute("SELECT category, COUNT(*) AS n FROM alert GROUP BY category ORDER BY n DESC, category ASC")
        by_category = [{"key": str(r["category"]), "n": int(r["n"])} for r in cur.fetchall()]
        cur.execute("SELECT severity, COUNT(*) AS n FROM alert GROUP BY severity ORDER BY severity")
        by_severity = [{"key": _num(r["severity"]), "n": int(r["n"])} for r in cur.fetchall()]
        cur.execute("SELECT status, COUNT(*) AS n FROM alert GROUP BY status ORDER BY n DESC, status ASC")
        by_status = [{"key": str(r["status"]), "n": int(r["n"])} for r in cur.fetchall()]
        cur.execute("SELECT rule_id, COUNT(*) AS n FROM alert GROUP BY rule_id ORDER BY n DESC, rule_id ASC")
        by_rule = [{"key": str(r["rule_id"]), "n": int(r["n"])} for r in cur.fetchall()]

        sources = _source_counts()

        cur.execute("""SELECT id, alert_uid, ts, src_ip, category, rule_id, engine, severity,
                              path_template, status, confidence, model_score, evidence
                       FROM alert ORDER BY ts DESC, id DESC LIMIT 500""")
        recent_alerts = [_plain_row(r) for r in cur.fetchall()]

        # ---- 趋势：以最新告警为锚点的 60 分钟逐分钟桶 + 真值事件数 ----
        cur.execute("SELECT MAX(ts) AS mx FROM alert")
        mx = cur.fetchone()["mx"]
        cur.execute("SELECT MIN(ts) AS mn FROM groundtruth_event")
        gt_mn = cur.fetchone()["mn"]
        cur.execute("SELECT MAX(ts) AS mx FROM groundtruth_event")
        gt_mx = cur.fetchone()["mx"]
        anchors = [x for x in (mx, gt_mx) if x is not None]
        anchor = max(anchors) if anchors else datetime.now(TZ).replace(tzinfo=None)
        anchor = anchor.replace(second=0, microsecond=0)
        start = anchor - timedelta(minutes=59)

        cur.execute("""SELECT DATE_FORMAT(ts, '%Y-%m-%d %H:%i') AS k, COUNT(*) AS n
                       FROM alert WHERE ts >= %s GROUP BY k""", (start,))
        amap = {str(r["k"]): int(r["n"]) for r in cur.fetchall()}
        cur.execute("""SELECT DATE_FORMAT(ts, '%Y-%m-%d %H:%i') AS k, COUNT(*) AS n
                       FROM groundtruth_event WHERE ts >= %s GROUP BY k""", (start,))
        gmap = {str(r["k"]): int(r["n"]) for r in cur.fetchall()}
        labels, series_alerts, series_truth = [], [], []
        for i in range(60):
            t = start + timedelta(minutes=i)
            k = t.strftime("%Y-%m-%d %H:%M")
            labels.append(t.strftime("%H:%M"))
            series_alerts.append(amap.get(k, 0))
            series_truth.append(gmap.get(k, 0))
        timeline = {"labels": labels, "alerts": series_alerts, "truth": series_truth,
                    "anchor": anchor.strftime("%Y-%m-%d %H:%M")}

        # ---- 攻击链 ----
        cur.execute("""SELECT id, chain_uid, src_ip, session_key, start_ts, end_ts, duration_sec,
                              stage_count, max_stage, confidence, is_broken, is_false, label
                       FROM attack_chain ORDER BY start_ts DESC, id DESC LIMIT 200""")
        chains = cur.fetchall()
        chain_list = []
        stage_counts = {"RECON": 0, "BRUTE": 0, "AUTH": 0, "EXPLOIT": 0, "PIVOT": 0}
        for c in chains:
            cur.execute("""SELECT stage, stage_order, ts, summary, evidence, alert_id
                           FROM chain_stage WHERE chain_id = %s ORDER BY stage_order, id""", (c["id"],))
            sts = []
            for s in cur.fetchall():
                d = _plain_row(s)
                d["evidence"] = _parse_json_field(d.get("evidence"))
                sts.append(d)
                if d["stage"] in stage_counts:
                    stage_counts[d["stage"]] += 1
            c2 = _plain_row(c)
            c2["stages"] = sts
            chain_list.append(c2)

        cur.execute("SELECT COUNT(*) AS n FROM attack_chain")
        chain_total = int(cur.fetchone()["n"])
        cur.execute("SELECT COUNT(*) AS n FROM attack_chain WHERE is_broken = 1")
        chain_broken = int(cur.fetchone()["n"])
        cur.execute("SELECT COUNT(*) AS n FROM attack_chain WHERE stage_count >= 3")
        chain_ge3 = int(cur.fetchone()["n"])

        # ---- 真值 / 模型版本 ----
        cur.execute("SELECT COUNT(*) AS n FROM groundtruth_event")
        gt_total = int(cur.fetchone()["n"])
        cur.execute("SELECT stage, COUNT(*) AS n FROM groundtruth_event GROUP BY stage ORDER BY n DESC, stage ASC")
        gt_stages = [{"key": str(r["stage"]), "n": int(r["n"])} for r in cur.fetchall()]
        cur.execute("""SELECT model_name, version, algorithm, n_samples, metrics,
                              artifact_path, is_active, created_at
                       FROM model_version ORDER BY created_at DESC LIMIT 10""")
        models = [_plain_row(r) for r in cur.fetchall()]

        # ---- 告警时间范围 ----
        cur.execute("SELECT MIN(ts) AS mn, MAX(ts) AS mx FROM alert")
        mm = cur.fetchone()
        cur.execute("SELECT MAX(ts) AS mx FROM alert")
        alert_max = cur.fetchone()["mx"]

        return {
            "ok": True,
            "generated_at": datetime.now(TZ).strftime("%Y-%m-%d %H:%M:%S"),
            "generated_epoch": time.time(),
            "data_date": alert_max.strftime("%Y-%m-%d") if alert_max else None,
            "alerts": {
                "total": total, "open": open_n,
                "by_engine": by_engine, "by_category": by_category,
                "by_severity": by_severity, "by_status": by_status, "by_rule": by_rule,
                "min_ts": mm["mn"].strftime("%Y-%m-%d %H:%M:%S") if mm and mm["mn"] else None,
                "max_ts": mm["mx"].strftime("%Y-%m-%d %H:%M:%S") if mm and mm["mx"] else None,
            },
            "chains": {"total": chain_total, "broken": chain_broken, "ge3": chain_ge3,
                       "stage_counts": stage_counts, "latest": chain_list},
            "sources": sources,
            "geo": _build_geo(sources),
            "timeline": timeline,
            "recent_alerts": recent_alerts,
            "alerts_loaded": len(recent_alerts), "recent_limit": 500,
            "groundtruth": {"total": gt_total, "by_stage": gt_stages},
            "models": models,
            "kafka": _kafka_counts(),
        }
    finally:
        try:
            cur.close(); conn.close()
        except Exception:
            pass


def snapshot_alerts(limit=200):
    conn = _conn()
    cur = conn.cursor(dictionary=True)
    try:
        limit = max(1, min(1000, int(limit)))
        cur.execute("""SELECT id, alert_uid, ts, src_ip, category, rule_id, engine, severity,
                              path_template, status, confidence, model_score, evidence
                       FROM alert ORDER BY ts DESC, id DESC LIMIT %s""", (limit,))
        rows = [_plain_row(r) for r in cur.fetchall()]
        return {"ok": True, "count": len(rows), "alerts": rows}
    finally:
        cur.close(); conn.close()


def snapshot_chains():
    conn = _conn()
    cur = conn.cursor(dictionary=True)
    try:
        cur.execute("""SELECT id, chain_uid, src_ip, session_key, start_ts, end_ts, duration_sec,
                              stage_count, max_stage, confidence, is_broken, is_false, label
                       FROM attack_chain ORDER BY start_ts DESC, id DESC LIMIT 200""")
        out = []
        for c in cur.fetchall():
            cur.execute("""SELECT stage, stage_order, ts, summary, evidence, alert_id
                           FROM chain_stage WHERE chain_id = %s ORDER BY stage_order, id""", (c["id"],))
            d = _plain_row(c); d["stages"] = [_plain_row(s) for s in cur.fetchall()]
            out.append(d)
        return {"ok": True, "count": len(out), "chains": out}
    finally:
        cur.close(); conn.close()


def health():
    conn = None
    try:
        conn = _conn(); cur = conn.cursor(); cur.execute("SELECT 1"); cur.fetchone(); cur.close()
        return {"ok": True, "db": True, "time": datetime.now(TZ).strftime("%Y-%m-%d %H:%M:%S")}
    except Exception as exc:
        return {"ok": False, "db": False, "error": str(exc)}
    finally:
        if conn is not None:
            try: conn.close()
            except Exception: pass


class Handler(BaseHTTPRequestHandler):
    server_version = "LogDetLiveAPI/1.0"

    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")

    def _send(self, code, obj):
        data = json.dumps(obj, ensure_ascii=False, default=str).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self._cors()
        self.end_headers()
        self.wfile.write(data)

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_GET(self):
        try:
            u = urlparse(self.path)
            q = parse_qs(u.query)
            path = u.path.rstrip("/") or "/"
            if path == "/api/live/health":
                return self._send(200, health())
            if path == "/api/live/overview":
                return self._send(200, snapshot_overview())
            if path == "/api/live/alerts":
                return self._send(200, snapshot_alerts(q.get("limit", ["200"])[0]))
            if path == "/api/live/chains":
                return self._send(200, snapshot_chains())
            if path == "/api/live/geo":
                return self._send(200, snapshot_geo())
            if path in ("/", "/api"):
                return self._send(200, {"ok": True, "service": "logdet-live-api",
                                        "endpoints": ["/api/live/health", "/api/live/overview",
                                                      "/api/live/alerts?limit=200", "/api/live/chains"]})
            return self._send(404, {"ok": False, "error": "not found: " + self.path})
        except Exception as exc:
            traceback.print_exc()
            try:
                return self._send(500, {"ok": False, "error": str(exc)})
            except Exception:
                pass

    def log_message(self, fmt, *args):
        # 在线大屏每秒轮询会刷屏：只记非 200 或写 stdout 简单点
        pass


def main():
    global ARGS
    ap = argparse.ArgumentParser()
    ap.add_argument("--host", default="0.0.0.0")
    ap.add_argument("--port", type=int, default=8766)
    ap.add_argument("--mysql-host", default="127.0.0.1")
    ap.add_argument("--mysql-port", type=int, default=3306)
    ap.add_argument("--mysql-user", default="logdet")
    ap.add_argument("--mysql-password", default="logdet_2027")
    ap.add_argument("--mysql-database", default="logdet")
    ap.add_argument("--kafka-bootstrap", default="192.168.88.151:9092")
    ap.add_argument("--geo-cache", default="/export/logdet/live_geo_cache.json")
    ap.add_argument("--no-geo", action="store_true")
    ARGS = ap.parse_args()
    if not ARGS.no_geo:
        threading.Thread(target=_geo_warm_loop, daemon=True).start()
    srv = ThreadingHTTPServer((ARGS.host, ARGS.port), Handler)
    print("[api] logdet live api on http://%s:%d" % (ARGS.host, ARGS.port), flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()


if __name__ == "__main__":
    main()
