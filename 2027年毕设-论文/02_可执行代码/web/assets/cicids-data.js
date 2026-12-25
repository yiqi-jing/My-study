/* CICIDS2017 全量聚合快照 —— 自动生成，勿手改。
 * 由 02_可执行代码/web/tools/build_cicids_dataset.py 读取 03_数据/CICIDS2017/ 的 8 个官方 flow CSV 生成。
 * 原始数据：Canadian Institute for Cybersecurity, University of New Brunswick（CICIDS2017）。
 * 注意：这是 CICFlowMeter 的流级统计特征，不含 IP / URL / UA / 状态码。
 */
window.LDCICIDS = {
 "meta": {
  "name": "CICIDS2017",
  "org": "Canadian Institute for Cybersecurity · University of New Brunswick",
  "sourceUrl": "https://www.unb.ca/cic/datasets/ids-2017.html",
  "datasetDir": "03_数据/CICIDS2017",
  "fileCount": 8,
  "rows": 2830743,
  "columns": 79,
  "featureColumns": 78,
  "benign": 2273097,
  "attack": 557646,
  "labelCount": 14,
  "groupCount": 8,
  "bytes": 884645759,
  "generatedAt": "2026-12-23"
 },
 "groups": [
  {
   "key": "dos",
   "name": "DoS 拒绝服务",
   "hint": "DoS Hulk / GoldenEye / slowloris / Slowhttptest",
   "count": 252661,
   "labelCount": 4
  },
  {
   "key": "portscan",
   "name": "端口扫描",
   "hint": "PortScan",
   "count": 158930,
   "labelCount": 1
  },
  {
   "key": "ddos",
   "name": "DDoS 分布式拒绝服务",
   "hint": "DDoS",
   "count": 128027,
   "labelCount": 1
  },
  {
   "key": "bruteforce",
   "name": "口令爆破",
   "hint": "FTP-Patator / SSH-Patator",
   "count": 13835,
   "labelCount": 2
  },
  {
   "key": "webattack",
   "name": "Web 攻击",
   "hint": "Brute Force / XSS / SQL Injection",
   "count": 2180,
   "labelCount": 3
  },
  {
   "key": "bot",
   "name": "Bot 僵尸网络",
   "hint": "Bot",
   "count": 1966,
   "labelCount": 1
  },
  {
   "key": "infiltration",
   "name": "渗透入侵",
   "hint": "Infiltration",
   "count": 36,
   "labelCount": 1
  },
  {
   "key": "heartbleed",
   "name": "Heartbleed 心脏出血",
   "hint": "Heartbleed",
   "count": 11,
   "labelCount": 1
  }
 ],
 "labels": [
  {
   "label": "DoS Hulk",
   "name": "DoS Hulk",
   "group": "dos",
   "count": 231073,
   "groupName": "DoS 拒绝服务"
  },
  {
   "label": "PortScan",
   "name": "端口扫描 PortScan",
   "group": "portscan",
   "count": 158930,
   "groupName": "端口扫描"
  },
  {
   "label": "DDoS",
   "name": "DDoS",
   "group": "ddos",
   "count": 128027,
   "groupName": "DDoS 分布式拒绝服务"
  },
  {
   "label": "DoS GoldenEye",
   "name": "DoS GoldenEye",
   "group": "dos",
   "count": 10293,
   "groupName": "DoS 拒绝服务"
  },
  {
   "label": "FTP-Patator",
   "name": "FTP-Patator 爆破",
   "group": "bruteforce",
   "count": 7938,
   "groupName": "口令爆破"
  },
  {
   "label": "SSH-Patator",
   "name": "SSH-Patator 爆破",
   "group": "bruteforce",
   "count": 5897,
   "groupName": "口令爆破"
  },
  {
   "label": "DoS slowloris",
   "name": "DoS slowloris",
   "group": "dos",
   "count": 5796,
   "groupName": "DoS 拒绝服务"
  },
  {
   "label": "DoS Slowhttptest",
   "name": "DoS Slowhttptest",
   "group": "dos",
   "count": 5499,
   "groupName": "DoS 拒绝服务"
  },
  {
   "label": "Bot",
   "name": "Bot 僵尸网络",
   "group": "bot",
   "count": 1966,
   "groupName": "Bot 僵尸网络"
  },
  {
   "label": "Web Attack - Brute Force",
   "name": "Web Attack · Brute Force",
   "group": "webattack",
   "count": 1507,
   "groupName": "Web 攻击"
  },
  {
   "label": "Web Attack - XSS",
   "name": "Web Attack · XSS",
   "group": "webattack",
   "count": 652,
   "groupName": "Web 攻击"
  },
  {
   "label": "Infiltration",
   "name": "Infiltration 渗透",
   "group": "infiltration",
   "count": 36,
   "groupName": "渗透入侵"
  },
  {
   "label": "Web Attack - Sql Injection",
   "name": "Web Attack · SQL Injection",
   "group": "webattack",
   "count": 21,
   "groupName": "Web 攻击"
  },
  {
   "label": "Heartbleed",
   "name": "Heartbleed",
   "group": "heartbleed",
   "count": 11,
   "groupName": "Heartbleed 心脏出血"
  }
 ],
 "files": [
  {
   "file": "Monday-WorkingHours.pcap_ISCX.csv",
   "short": "周一",
   "note": "正常基线",
   "total": 529918,
   "benign": 529918,
   "attack": 0,
   "topLabel": null,
   "topCount": 0
  },
  {
   "file": "Tuesday-WorkingHours.pcap_ISCX.csv",
   "short": "周二",
   "note": "FTP / SSH 爆破",
   "total": 445909,
   "benign": 432074,
   "attack": 13835,
   "topLabel": "FTP-Patator",
   "topCount": 7938
  },
  {
   "file": "Wednesday-workingHours.pcap_ISCX.csv",
   "short": "周三",
   "note": "DoS 洪水 / Heartbleed",
   "total": 692703,
   "benign": 440031,
   "attack": 252672,
   "topLabel": "DoS Hulk",
   "topCount": 231073
  },
  {
   "file": "Thursday-WorkingHours-Morning-WebAttacks.pcap_ISCX.csv",
   "short": "周四上午",
   "note": "Web 攻击",
   "total": 170366,
   "benign": 168186,
   "attack": 2180,
   "topLabel": "Web Attack - Brute Force",
   "topCount": 1507
  },
  {
   "file": "Thursday-WorkingHours-Afternoon-Infilteration.pcap_ISCX.csv",
   "short": "周四下午",
   "note": "渗透入侵",
   "total": 288602,
   "benign": 288566,
   "attack": 36,
   "topLabel": "Infiltration",
   "topCount": 36
  },
  {
   "file": "Friday-WorkingHours-Morning.pcap_ISCX.csv",
   "short": "周五上午",
   "note": "Bot 回连",
   "total": 191033,
   "benign": 189067,
   "attack": 1966,
   "topLabel": "Bot",
   "topCount": 1966
  },
  {
   "file": "Friday-WorkingHours-Afternoon-PortScan.pcap_ISCX.csv",
   "short": "周五下午 ①",
   "note": "端口扫描",
   "total": 286467,
   "benign": 127537,
   "attack": 158930,
   "topLabel": "PortScan",
   "topCount": 158930
  },
  {
   "file": "Friday-WorkingHours-Afternoon-DDos.pcap_ISCX.csv",
   "short": "周五下午 ②",
   "note": "DDoS",
   "total": 225745,
   "benign": 97718,
   "attack": 128027,
   "topLabel": "DDoS",
   "topCount": 128027
  }
 ],
 "topPorts": {
  "items": [
   {
    "port": 80,
    "service": "HTTP",
    "count": 383239
   },
   {
    "port": 21,
    "service": "FTP",
    "count": 8181
   },
   {
    "port": 22,
    "service": "SSH",
    "count": 6140
   },
   {
    "port": 8080,
    "service": "HTTP-alt",
    "count": 1421
   },
   {
    "port": 444,
    "service": "—",
    "count": 256
   }
  ],
  "topSum": 399237,
  "unique": 1690
 },
 "features": [
  {
   "key": "flowDuration",
   "name": "Flow Duration",
   "zh": "流持续时间",
   "unit": "µs",
   "benign": 30996.0,
   "attack": 317768.5
  },
  {
   "key": "totalFwdPackets",
   "name": "Total Fwd Packets",
   "zh": "总前向包数",
   "unit": "pkt",
   "benign": 2.0,
   "attack": 3.0
  },
  {
   "key": "flowBytesPerSec",
   "name": "Flow Bytes/s",
   "zh": "字节速率",
   "unit": "B/s",
   "benign": 5149.77,
   "attack": 144.37
  },
  {
   "key": "flowPacketsPerSec",
   "name": "Flow Packets/s",
   "zh": "包速率",
   "unit": "pkt/s",
   "benign": 122.53,
   "attack": 24.83
  },
  {
   "key": "packetLengthMean",
   "name": "Packet Length Mean",
   "zh": "平均包长",
   "unit": "B",
   "benign": 58.6,
   "attack": 6.0
  }
 ],
 "quality": {
  "naCells": 1358,
  "infCells": 4376,
  "affectedRows": 2867,
  "naByColumn": {
   "Flow Bytes/s": 1358
  },
  "infByColumn": {
   "Flow Bytes/s": 1509,
   "Flow Packets/s": 2867
  },
  "duplicateColumns": [
   "Fwd Header Length"
  ]
 },
 "samples": [
  {
   "group": "dos",
   "label": "DoS slowloris",
   "file": "Wednesday-workingHours.pcap_ISCX.csv",
   "fileShort": "周三",
   "port": 80,
   "durationUs": 5169956.0,
   "fwdPackets": 8,
   "bwdPackets": 6,
   "fwdBytes": 1101,
   "bwdBytes": 4222,
   "bytesPerSec": 1029.602573,
   "packetsPerSec": 2.707953414,
   "packetLenMean": 354.8666667
  },
  {
   "group": "portscan",
   "label": "PortScan",
   "file": "Friday-WorkingHours-Afternoon-PortScan.pcap_ISCX.csv",
   "fileShort": "周五下午 ①",
   "port": 80,
   "durationUs": 5021059.0,
   "fwdPackets": 6,
   "bwdPackets": 5,
   "fwdBytes": 703,
   "bwdBytes": 1414,
   "bytesPerSec": 421.6242032,
   "packetsPerSec": 2.190772903,
   "packetLenMean": 176.4166667
  },
  {
   "group": "ddos",
   "label": "DDoS",
   "file": "Friday-WorkingHours-Afternoon-DDos.pcap_ISCX.csv",
   "fileShort": "周五下午 ②",
   "port": 80,
   "durationUs": 1293792.0,
   "fwdPackets": 3,
   "bwdPackets": 7,
   "fwdBytes": 26,
   "bwdBytes": 11607,
   "bytesPerSec": 8991.398927,
   "packetsPerSec": 7.72921768,
   "packetLenMean": 1057.545455
  },
  {
   "group": "bruteforce",
   "label": "FTP-Patator",
   "file": "Tuesday-WorkingHours.pcap_ISCX.csv",
   "fileShort": "周二",
   "port": 80,
   "durationUs": 5216127.0,
   "fwdPackets": 3,
   "bwdPackets": 1,
   "fwdBytes": 0,
   "bwdBytes": 0,
   "bytesPerSec": 0.0,
   "packetsPerSec": 0.766852494,
   "packetLenMean": 0.0
  },
  {
   "group": "webattack",
   "label": "Web Attack - Brute Force",
   "file": "Thursday-WorkingHours-Morning-WebAttacks.pcap_ISCX.csv",
   "fileShort": "周四上午",
   "port": 80,
   "durationUs": 5185118.0,
   "fwdPackets": 7,
   "bwdPackets": 7,
   "fwdBytes": 1022,
   "bwdBytes": 2321,
   "bytesPerSec": 644.7297824,
   "packetsPerSec": 2.700034985,
   "packetLenMean": 222.8666667
  },
  {
   "group": "bot",
   "label": "Bot",
   "file": "Friday-WorkingHours-Morning.pcap_ISCX.csv",
   "fileShort": "周五上午",
   "port": 8080,
   "durationUs": 60202640.0,
   "fwdPackets": 9,
   "bwdPackets": 9,
   "fwdBytes": 322,
   "bwdBytes": 256,
   "bytesPerSec": 9.600907867,
   "packetsPerSec": 0.29899021,
   "packetLenMean": 30.42105263
  },
  {
   "group": "infiltration",
   "label": "Infiltration",
   "file": "Thursday-WorkingHours-Afternoon-Infilteration.pcap_ISCX.csv",
   "fileShort": "周四下午",
   "port": 444,
   "durationUs": 42664070.0,
   "fwdPackets": 5,
   "bwdPackets": 6,
   "fwdBytes": 141,
   "bwdBytes": 291,
   "bytesPerSec": 10.12561624,
   "packetsPerSec": 0.257828191,
   "packetLenMean": 36.0
  },
  {
   "group": "heartbleed",
   "label": "Heartbleed",
   "file": "Wednesday-workingHours.pcap_ISCX.csv",
   "fileShort": "周三",
   "port": 444,
   "durationUs": 119302728.0,
   "fwdPackets": 2685,
   "bwdPackets": 1729,
   "fwdBytes": 8299,
   "bwdBytes": 7556917,
   "bytesPerSec": 63411.92802,
   "packetsPerSec": 36.99831575,
   "packetLenMean": 1713.525708
  }
 ]
};
