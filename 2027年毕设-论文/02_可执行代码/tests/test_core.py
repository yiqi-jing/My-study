# -*- coding: utf-8 -*-
r"""核心算法单元测试（不依赖 Kafka / MySQL / Spark，只跑纯 Python 与 sklearn）。

运行（工作区根目录，.venv 已装 sklearn/numpy）：
  .venv\Scripts\python.exe -m unittest discover -s 02_可执行代码\tests -v
"""
from datetime import datetime, timedelta, timezone
import os
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
JOBS = os.path.join(os.path.dirname(HERE), "spark_jobs")
if JOBS not in sys.path:
    sys.path.insert(0, JOBS)

import common  # noqa: E402
import feature_engineering as fe  # noqa: E402
import model_core as mc  # noqa: E402
import chain_core as cc  # noqa: E402

TZ = timezone(timedelta(hours=8))


class ParsingTests(unittest.TestCase):
    def test_parse_ts_timezone(self):
        d = common.parse_ts("10/Oct/2000:13:55:36 +0800")
        self.assertIsNotNone(d)
        self.assertEqual(d.utcoffset(), timedelta(hours=8))
        self.assertEqual((d.hour, d.minute, d.second), (13, 55, 36))

    def test_parse_access_line_with_rt(self):
        line = ('127.0.0.1 - - [23/Dec/2026:13:29:56 +0800] "GET / HTTP/1.1" '
                '200 211 "-" "ua" rt=0.002')
        r = common.parse_access_line(line)
        self.assertIsNotNone(r)
        self.assertEqual(r["status"], 200)
        self.assertEqual(r["bytes"], 211)
        self.assertAlmostEqual(r["rt"], 0.002)
        self.assertEqual(r["path"], "/")

    def test_normalize_path(self):
        self.assertEqual(common.normalize_path("/user/123/order/456?x=1"), "/user/{id}/order/{id}")
        self.assertEqual(common.normalize_path("/a/" + "f" * 20), "/a/{hash}")


class FeatureTests(unittest.TestCase):
    def _ev(self, ts, path, status=200, method="GET", ua="ua"):
        return {"log_type": "access", "event_epoch": ts, "src_ip": "10.0.0.1",
                "path": path, "path_template": common.normalize_path(path),
                "status": status, "method": method, "ua": ua, "rt": 0.1}

    def test_windowize_basic(self):
        t = 1700000000.0
        evs = [self._ev(t, "/.env", 404), self._ev(t + 1, "/search", 200),
               self._ev(t + 2, "/search", 200, "POST")]
        w = fe.windowize(evs, 60)[0]
        self.assertEqual(w["req_cnt"], 3)
        self.assertEqual(w["n404"], 1)
        self.assertEqual(w["uniq_path"], 2)
        self.assertEqual(w["n_sens"], 1)
        self.assertEqual(w["n_inj"], 0)
        self.assertAlmostEqual(w["post_ratio"], 1 / 3, places=5)
        self.assertAlmostEqual(w["path_entropy"], 0.9182958, places=5)

    def test_rule_thresholds(self):
        base = {"n404": 0, "uniq_path": 0, "path_entropy": 0.0, "n_sens": 0, "n_inj": 0}
        self.assertEqual(fe.rule_hits_for_window(dict(base, n404=19)), [])
        self.assertEqual(fe.rule_hits_for_window(dict(base, n404=20))[0]["rule_id"], "R_SCAN_404")
        self.assertEqual(fe.rule_hits_for_window(dict(base, uniq_path=15))[0]["rule_id"], "R_SCAN_PATHS")
        self.assertEqual(fe.rule_hits_for_window(dict(base, n_sens=3))[0]["rule_id"], "R_RECON_SENS")
        self.assertEqual(fe.rule_hits_for_window(dict(base, n_inj=2))[0]["rule_id"], "R_INJECT")

    def test_login_chain_stage_rules(self):
        h = fe.rule_hits_for_login({"login_fails": 5, "login_ok": 1, "idor_attempts": 1})
        ids = [x["rule_id"] for x in h]
        self.assertEqual(ids, ["R_BRUTE", "R_BRUTE_SUCCESS", "R_IDOR"])


class ModelTests(unittest.TestCase):
    def _wins(self):
        import random
        rnd = random.Random(7)
        out = []
        for _ in range(80):
            out.append({"req_cnt": rnd.randint(1, 10), "n404": rnd.choice([0, 0, 1]),
                        "uniq_path": rnd.randint(1, 4), "path_entropy": rnd.random(),
                        "ua_len": 80 + rnd.random() * 20, "avg_rt": rnd.random() * 0.05,
                        "post_ratio": rnd.random() * 0.2, "sens_ratio": 0.0})
        return out

    def test_fit_score_save_load(self):
        wins = self._wins()
        b = mc.fit_model_bundle(wins, seed=7)
        sc = mc.score_windows(b, wins)
        for k in ("ocsvm_score", "iforest_score", "model_score"):
            self.assertEqual(len(sc[k]), len(wins))
            self.assertTrue(float(sc[k].min()) >= 0.0)
            self.assertTrue(float(sc[k].max()) <= 1.0)
        with tempfile.TemporaryDirectory() as td:
            p = os.path.join(td, "bundle.joblib")
            mc.save_bundle(b, p)
            b2 = mc.load_bundle(p)
            sc2 = mc.score_windows(b2, wins)
            for k in ("ocsvm_score", "iforest_score", "model_score"):
                self.assertAlmostEqual(float(sc[k].sum()), float(sc2[k].sum()), places=5)


class ChainTests(unittest.TestCase):
    def _a(self, ts, rid):
        return {"ts": ts, "src_ip": "203.0.113.9", "rule_id": rid, "alert_uid": "a-%s" % ts,
                "category": cc.RULE_STAGE.get(rid, "").lower(), "confidence": 0.8}

    def test_chain_forward(self):
        alerts = [self._a(1000, "R_SCAN_404"), self._a(1060, "R_BRUTE"),
                  self._a(1120, "R_BRUTE_SUCCESS"), self._a(1180, "R_INJECT")]
        chains = cc.build_chains(alerts, idle_sec=1800)
        self.assertEqual(len(chains), 1)
        self.assertEqual([s["stage"] for s in chains[0]["stages"]],
                         ["RECON", "BRUTE", "AUTH", "EXPLOIT"])
        self.assertEqual(chains[0]["stage_count"], 4)
        self.assertEqual(chains[0]["is_broken"], 0)
        self.assertEqual(chains[0]["max_stage"], "EXPLOIT")

    def test_gap_and_broken(self):
        alerts = [self._a(1000, "R_SCAN_404"), self._a(1001, "R_INJECT"),
                  self._a(1002, "R_BRUTE"), self._a(1003, "R_BRUTE_SUCCESS"),
                  self._a(1004, "R_IDOR")]
        ch = cc.build_chains(alerts, idle_sec=1800)[0]
        self.assertGreaterEqual(ch["gap_count"], 2)
        self.assertEqual(ch["is_broken"], 1)

    def test_idle_split(self):
        alerts = [self._a(1000, "R_SCAN_404"), self._a(1000 + 1801, "R_INJECT")]
        chains = cc.build_chains(alerts, idle_sec=1800)
        self.assertEqual(len(chains), 2)

    def test_finalize_idempotent_uid(self):
        alerts = [self._a(1000, "R_SCAN_404")]
        a = cc.build_chains(alerts, idle_sec=1800)[0]
        b = cc.build_chains(alerts, idle_sec=1800)[0]
        self.assertEqual(a["chain_uid"], b["chain_uid"])


if __name__ == "__main__":
    unittest.main()