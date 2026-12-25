#!/usr/bin/env python3
# -*- coding: utf-8 -*-
# 运行位置：宿主机（读取 03_数据/CICIDS2017，生成网页快照）
"""从 03_数据/CICIDS2017 的 8 个官方 flow CSV 全量聚合，生成 02_可执行代码/web/assets/cicids-data.js。

数据：CICIDS2017（Canadian Institute for Cybersecurity, University of New Brunswick）
字段：CICFlowMeter 流级统计特征（78 列特征 + Label），不是 Web 访问日志。
本脚本只做读取与聚合，不修改原始 CSV。重新跑：python 02_可执行代码/web/tools/build_cicids_dataset.py
"""
from pathlib import Path
import collections
import csv
import datetime
import json

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[3]
CIC_DIR = ROOT / "03_数据" / "CICIDS2017"
OUT = ROOT / "02_可执行代码" / "web" / "assets" / "cicids-data.js"

FILE_ORDER = [
    "Monday-WorkingHours.pcap_ISCX.csv",
    "Tuesday-WorkingHours.pcap_ISCX.csv",
    "Wednesday-workingHours.pcap_ISCX.csv",
    "Thursday-WorkingHours-Morning-WebAttacks.pcap_ISCX.csv",
    "Thursday-WorkingHours-Afternoon-Infilteration.pcap_ISCX.csv",
    "Friday-WorkingHours-Morning.pcap_ISCX.csv",
    "Friday-WorkingHours-Afternoon-PortScan.pcap_ISCX.csv",
    "Friday-WorkingHours-Afternoon-DDos.pcap_ISCX.csv",
]

FILE_META = {
    "Monday-WorkingHours.pcap_ISCX.csv": ("周一", "正常基线"),
    "Tuesday-WorkingHours.pcap_ISCX.csv": ("周二", "FTP / SSH 爆破"),
    "Wednesday-workingHours.pcap_ISCX.csv": ("周三", "DoS 洪水 / Heartbleed"),
    "Thursday-WorkingHours-Morning-WebAttacks.pcap_ISCX.csv": ("周四上午", "Web 攻击"),
    "Thursday-WorkingHours-Afternoon-Infilteration.pcap_ISCX.csv": ("周四下午", "渗透入侵"),
    "Friday-WorkingHours-Morning.pcap_ISCX.csv": ("周五上午", "Bot 回连"),
    "Friday-WorkingHours-Afternoon-PortScan.pcap_ISCX.csv": ("周五下午 ①", "端口扫描"),
    "Friday-WorkingHours-Afternoon-DDos.pcap_ISCX.csv": ("周五下午 ②", "DDoS"),
}

GROUPS = [
    ("dos", "DoS 拒绝服务", "DoS Hulk / GoldenEye / slowloris / Slowhttptest"),
    ("portscan", "端口扫描", "PortScan"),
    ("ddos", "DDoS 分布式拒绝服务", "DDoS"),
    ("bruteforce", "口令爆破", "FTP-Patator / SSH-Patator"),
    ("webattack", "Web 攻击", "Brute Force / XSS / SQL Injection"),
    ("bot", "Bot 僵尸网络", "Bot"),
    ("infiltration", "渗透入侵", "Infiltration"),
    ("heartbleed", "Heartbleed 心脏出血", "Heartbleed"),
]

LABEL_ZH = {
    "DoS Hulk": "DoS Hulk",
    "DoS GoldenEye": "DoS GoldenEye",
    "DoS slowloris": "DoS slowloris",
    "DoS Slowhttptest": "DoS Slowhttptest",
    "PortScan": "端口扫描 PortScan",
    "DDoS": "DDoS",
    "FTP-Patator": "FTP-Patator 爆破",
    "SSH-Patator": "SSH-Patator 爆破",
    "Bot": "Bot 僵尸网络",
    "Web Attack - Brute Force": "Web Attack · Brute Force",
    "Web Attack - XSS": "Web Attack · XSS",
    "Web Attack - Sql Injection": "Web Attack · SQL Injection",
    "Infiltration": "Infiltration 渗透",
    "Heartbleed": "Heartbleed",
}

FEATURES = [
    ("Flow Duration", "flowDuration", "流持续时间", "µs"),
    ("Total Fwd Packets", "totalFwdPackets", "总前向包数", "pkt"),
    ("Flow Bytes/s", "flowBytesPerSec", "字节速率", "B/s"),
    ("Flow Packets/s", "flowPacketsPerSec", "包速率", "pkt/s"),
    ("Packet Length Mean", "packetLengthMean", "平均包长", "B"),
]

PORT_SERVICE = {80: "HTTP", 21: "FTP", 22: "SSH", 8080: "HTTP-alt", 444: "—", 443: "HTTPS"}


def norm_label(s):
    """CICIDS2017 的 Web Attack 标签在 CSV 内已是 U+FFFD，统一恢复成 '-' 分隔。"""
    if not isinstance(s, str):
        return str(s)
    s = s.strip().replace("\ufffd", "-").replace("\u2013", "-").replace("\u2014", "-")
    return " ".join(s.split())


def group_of(label):
    if label == "BENIGN":
        return "benign"
    if label.startswith("DoS "):
        return "dos"
    if label == "PortScan":
        return "portscan"
    if label == "DDoS":
        return "ddos"
    if label.endswith("-Patator"):
        return "bruteforce"
    if label.startswith("Web Attack"):
        return "webattack"
    if label == "Bot":
        return "bot"
    if label == "Infiltration":
        return "infiltration"
    if label == "Heartbleed":
        return "heartbleed"
    raise ValueError("unknown label: %r" % label)


def main():
    files = [f for f in FILE_ORDER if (CIC_DIR / f).exists()]
    if len(files) != 8:
        raise SystemExit("CICIDS2017 CSV 不齐：期望 8 个，找到 %d 个" % len(files))

    labels_all = collections.Counter()
    file_labels = {}
    port_attack = collections.Counter()
    na_cols = collections.Counter()
    inf_cols = collections.Counter()
    na_cells = inf_cells = affected_rows = 0
    samples = {}
    feat_buff = {"BENIGN": [], "ATTACK": []}
    feature_cols = [f[0] for f in FEATURES]
    group_keys = [g[0] for g in GROUPS]

    for fn in files:
        path = CIC_DIR / fn
        fc = collections.Counter()
        for ch in pd.read_csv(path, chunksize=150000, low_memory=False):
            ch.columns = [c.strip() for c in ch.columns]
            lab = ch["Label"].map(norm_label)
            fc.update(lab.value_counts().to_dict())
            is_atk = lab.ne("BENIGN")

            port_attack.update(ch.loc[is_atk, "Destination Port"].astype(str).value_counts().to_dict())

            # 质量统计：NaN / Inf（所有 78 个数值特征）
            num = ch.drop(columns=["Label"])
            arr = num.to_numpy(dtype=np.float64, na_value=np.nan)
            nna = np.isnan(arr)
            ninf = np.isinf(arr)
            na_cells += int(nna.sum())
            inf_cells += int(ninf.sum())
            affected_rows += int((nna.any(axis=1) | ninf.any(axis=1)).sum())
            if nna.any():
                na_cols.update({c: int(x) for c, x in zip(num.columns, nna.sum(axis=0)) if x})
            if ninf.any():
                inf_cols.update({c: int(x) for c, x in zip(num.columns, ninf.sum(axis=0)) if x})
            del nna, ninf, arr

            # 特征中位数用的样本缓冲（全量 8 列，float32 以省内存；只读不写回）
            farr = ch[feature_cols].to_numpy(dtype=np.float32)
            mA = is_atk.to_numpy()
            feat_buff["ATTACK"].append(farr[mA])
            feat_buff["BENIGN"].append(farr[~mA])
            del farr

            # 每个攻击大类取第一条有效流做样本（非随机，用于字段回显）
            gs = lab.map(group_of).to_numpy()
            for gk in group_keys:
                if gk in samples:
                    continue
                idxs = np.where(gs == gk)[0]
                for i in idxs[:200]:
                    row = ch.iloc[i]
                    vals = [row[c] for c in feature_cols] + [row["Destination Port"]]
                    if any(pd.isna(v) or (isinstance(v, (int, float, np.number)) and not np.isfinite(v)) for v in vals):
                        continue
                    samples[gk] = {
                        "group": gk,
                        "label": str(lab.iloc[i]),
                        "file": fn,
                        "fileShort": FILE_META[fn][0],
                        "port": int(row["Destination Port"]),
                        "durationUs": float(row["Flow Duration"]),
                        "fwdPackets": int(row["Total Fwd Packets"]),
                        "bwdPackets": int(row["Total Backward Packets"]),
                        "fwdBytes": int(row["Total Length of Fwd Packets"]),
                        "bwdBytes": int(row["Total Length of Bwd Packets"]),
                        "bytesPerSec": float(row["Flow Bytes/s"]),
                        "packetsPerSec": float(row["Flow Packets/s"]),
                        "packetLenMean": float(row["Packet Length Mean"]),
                    }
                    break

        file_labels[fn] = dict(fc)
        labels_all.update(fc)
        print("read", fn, sum(fc.values()))

    total = sum(labels_all.values())
    benign = labels_all.get("BENIGN", 0)
    attack = total - benign
    if total != 2830743:
        raise SystemExit("总行数异常：%d（预期 2,830,743）" % total)

    label_items = []
    for label, count in labels_all.items():
        if label == "BENIGN":
            continue
        gk = group_of(label)
        label_items.append({"label": label, "name": LABEL_ZH.get(label, label), "group": gk, "count": int(count)})
    label_items.sort(key=lambda x: -x["count"])
    group_name = {g[0]: g[1] for g in GROUPS}
    for it in label_items:
        it["groupName"] = group_name[it["group"]]

    group_items = []
    for gk, gname, hint in GROUPS:
        cnt = sum(it["count"] for it in label_items if it["group"] == gk)
        group_items.append({"key": gk, "name": gname, "hint": hint, "count": int(cnt), "labelCount": sum(1 for it in label_items if it["group"] == gk)})
    group_items.sort(key=lambda x: -x["count"])

    # 特征中位数：全量（浮点数组拼接后先去掉 NaN/Inf）
    feat_med = {}
    for k in ("BENIGN", "ATTACK"):
        arr = np.concatenate(feat_buff[k])
        arr[~np.isfinite(arr)] = np.nan
        feat_med[k] = [float(np.nanmedian(arr[:, i])) if np.isfinite(np.nanmedian(arr[:, i])) else None for i in range(len(FEATURES))]
        del arr
    features = []
    for i, (col, key, zh, unit) in enumerate(FEATURES):
        features.append({"key": key, "name": col, "zh": zh, "unit": unit,
                         "benign": round(feat_med["BENIGN"][i], 2), "attack": round(feat_med["ATTACK"][i], 2)})

    # 文件汇总
    file_items = []
    for fn in files:
        fc = file_labels[fn]
        tot = int(sum(fc.values()))
        ben = int(fc.get("BENIGN", 0))
        atk = tot - ben
        atk_labels = sorted(((k, int(v)) for k, v in fc.items() if k != "BENIGN"), key=lambda kv: -kv[1])
        top = atk_labels[0] if atk_labels else None
        file_items.append({
            "file": fn, "short": FILE_META[fn][0], "note": FILE_META[fn][1],
            "total": tot, "benign": ben, "attack": atk,
            "topLabel": top[0] if top else None, "topCount": top[1] if top else 0,
        })

    # 攻击目的端口 Top 5
    top_ports = []
    for p, n in port_attack.most_common(5):
        pn = int(p)
        top_ports.append({"port": pn, "service": PORT_SERVICE.get(pn, "—"), "count": int(n)})
    top_sum = sum(x["count"] for x in top_ports)

    # 原始表头中重复列名（只统计，不修改数据）
    with open(CIC_DIR / files[0], "r", encoding="utf-8", newline="") as fh:
        raw_head = [c.strip() for c in next(csv.reader(fh))]
    cnt = collections.Counter(raw_head)
    dups = sorted(k for k, v in cnt.items() if v > 1)

    sample_items = []
    for gk in group_keys:
        if gk in samples:
            sample_items.append(samples[gk])

    bytes_total = sum((CIC_DIR / f).stat().st_size for f in files)

    payload = {
        "meta": {
            "name": "CICIDS2017",
            "org": "Canadian Institute for Cybersecurity · University of New Brunswick",
            "sourceUrl": "https://www.unb.ca/cic/datasets/ids-2017.html",
            "datasetDir": "03_数据/CICIDS2017",
            "fileCount": len(files), "rows": int(total), "columns": int(len(raw_head)),
            "featureColumns": int(len(raw_head) - 1),
            "benign": int(benign), "attack": int(attack),
            "labelCount": len(label_items), "groupCount": len(group_items),
            "bytes": int(bytes_total),
            "generatedAt": datetime.date.today().isoformat(),
        },
        "groups": group_items,
        "labels": label_items,
        "files": file_items,
        "topPorts": {"items": top_ports, "topSum": int(top_sum), "unique": len(port_attack)},
        "features": features,
        "quality": {
            "naCells": int(na_cells), "infCells": int(inf_cells), "affectedRows": int(affected_rows),
            "naByColumn": dict(na_cols), "infByColumn": dict(inf_cols),
            "duplicateColumns": dups,
        },
        "samples": sample_items,
    }

    OUT.write_text(
        "/* CICIDS2017 全量聚合快照 —— 自动生成，勿手改。\n"
        " * 由 02_可执行代码/web/tools/build_cicids_dataset.py 读取 03_数据/CICIDS2017/ 的 8 个官方 flow CSV 生成。\n"
        " * 原始数据：Canadian Institute for Cybersecurity, University of New Brunswick（CICIDS2017）。\n"
        " * 注意：这是 CICFlowMeter 的流级统计特征，不含 IP / URL / UA / 状态码。\n"
        " */\n"
        "window.LDCICIDS = " + json.dumps(payload, ensure_ascii=False, indent=1) + ";\n",
        encoding="utf-8",
    )
    print("wrote", OUT, "bytes", OUT.stat().st_size)
    print("rows", total, "benign", benign, "attack", attack, "groups", len(group_items), "labels", len(label_items))
    print("quality", na_cells, inf_cells, affected_rows, dict(na_cols), dict(inf_cols), dups)
    print("top ports", top_ports, "unique attack ports", len(port_attack))
    print("features", features)
    print("samples", len(sample_items), [s["label"] for s in sample_items])


if __name__ == "__main__":
    main()
