# 实时大屏（live.html）· 一键启动

> 这不是 `index.html` 的前端模拟原型。`live.html` 不加载 `sim.js`，页面里没有前端随机数；
> 所有业务数字来自 node1 的只读 API（MySQL + Kafka end offset）或你下载的 CICIDS2017 聚合快照。

## 一键启动

在仓库根目录双击：

```
start_live_dashboard.bat
```

等价于（PowerShell）：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File 02_可执行代码\deploy\scripts\start_live_dashboard.ps1
```

脚本会（可重复执行，已存在则不重复启动）：

1. 检查 SSH node1，并把当前本地代码同步到 `/export/logdet`（spark_jobs、submit.sh、live 相关脚本）。
2. 幂等导入 `chains_demo_20261225/chains.json` 与两份 self 真值到 MySQL。
3. 启动 node1 实时 API（`:8766`）；若 YARN 缺少 lake/detect 流作业，用 `HDFS_BASE=…demo_20261225` 提交。
4. 启动常驻 `alerts_to_mysql.py`（`--batch 1 --timeout-ms 604800000`）和 `live_chain_updater.py`（每 15s 重算链）。
5. 检查宿主机 Flask 靶站 :8000、nginx :8080（reload `logdet.conf`）、两个 tailer、静态服务器 :8765。
6. 启动自动演示流量 `live_feed.py`，最后用默认浏览器打开：

```
http://127.0.0.1:8765/live.html?theme=dark&api=http%3A%2F%2F192.168.88.151%3A8766
```

可选开关：`-NoBrowser`（不自动开浏览器）、`-NoTraffic`（只起服务、不启流量）、
`-HdfsBase <hdfs://…>`、`-Node1 node1`、`-Node1Ip 192.168.88.151`。

> 前置条件：node1–3 的 HDFS / YARN / Kafka / MySQL 已启动且 node1 SSH 免密可用。脚本不会去启动这些集群基础服务。
> 流量链路：靶站日志 → tail_to_kafka → Kafka(web-access/web-login) → Spark `10_to_lake` → 湖 → Spark `20_detect_rules`（sink 含 kafka）→ `alert-events` → `alerts_to_mysql` → MySQL `alert` → 本页 API → 3 秒轮询。
> 新告警要经过 Spark 的事件时间 watermark（access 2 分钟 / login 5 分钟）才能落 Kafka，所以刚打开大屏的前一两条数字不会马上跳。

## 数据来源（全部可追溯）

| 数据 | 来源 | 说明 |
|---|---|---|
| 告警 `alert` | MySQL `logdet.alert` | 规则引擎由 20_detect_rules 实时写入；字段与 schema 一致 |
| 攻击链 `attack_chain` / `chain_stage` | MySQL | `30_chain.py` → `chains.json` → `chains_to_mysql.py`；新告警由 `live_chain_updater.py` 每 15s 重算 |
| 真值 `groundtruth_event` | MySQL | 本轮 self truth JSONL（116 条：RECON 60 / BRUTE 30 / EXPLOIT 24 / AUTH 2） |
| Kafka 接入量 | node1 API 调 Kafka end offset | web-access + web-login 累计消息数（不是前端估算） |
| CIC 数据基准 | `03_数据/CICIDS2017` 8 个官方 CSV | 全量聚合快照 `assets/cicids-data.js`：2,830,743 条流 / 557,646 攻击 / 14 标签 / 8 大类；由 `tools/build_cicids_dataset.py` 生成 |
| 全球地图底图 | Natural Earth 1:110m via world-atlas@2 (ISC) | 离线 `assets/world-map.js`，中心经线 110°E，1000×509 viewBox |
| 攻击源归属 | ip-api.com | API 的 `_geo_warm_loop` 按 `alert.src_ip` 查询并缓存到 node1 `/export/logdet/live_geo_cache.json`；回环 / 内网地址不上图、不编造 |
| 目标位置 | 部署出口公网 IP 的 ip-api 估算 | 本轮出口 `171.37.72.54` → 广西柳州；`approx:true`，不是精确站点坐标 |
| 演练公网源 IP | X-Forwarded-For | `live_feed.py` 用 10 个公网 IP 作为 XFF 源身份（只写日志，不向外发包）；nginx 配 `set_real_ip_from 127.0.0.1; real_ip_header X-Forwarded-For;` 后 access.log 记该 IP |

**没有使用**：`assets/sim.js`、旧 `assets/geo.js` 的 DEMO 归属、任何写死的前端业务数字。
`03_数据/AIT-LDS-v2.1` 的原始 zip 尚未聚合解析，所以本页不显示它的数字（不编造）。

## 文件

| 文件 | 作用 |
|---|---|
| `web/live.html` | 实时大屏：实时总览 / 全球攻击路线 / 告警中心 / 攻击链溯源 / CIC 数据基准 / 数据链路 |
| `web/assets/live.css` | 实时大屏补充样式（复用 style.css + theme.css 的主题变量） |
| `web/assets/live.js` | 3 秒轮询 overview、渲染 KPI/趋势/环图/告警/链/数据基准/管线/世界地图弧线 |
| `deploy/scripts/live_dashboard_api.py` | node1 只读 API :8766（标准库 ThreadingHTTPServer + mysql.connector + kafka-python；带 CORS） |
| `deploy/scripts/live_chain_updater.py` | node1 常驻：读 MySQL alert → chain_core.build_chains → 写回 attack_chain / chain_stage（15s） |
| `deploy/scripts/chains_to_mysql.py` / `groundtruth_to_mysql.py` | 批处理幂等导入 |
| `deploy/scripts/live_feed.py` | 自动演示流量：10 个公网源 IP 的 XFF 种子轮，然后 normal ↔ all 循环 |
| `deploy/scripts/start_live_dashboard.ps1` + 根目录 `start_live_dashboard.bat` | 一键启动 |

API 端点（`http://192.168.88.151:8766`）：

- `GET /api/live/health`：MySQL 心跳
- `GET /api/live/overview`：告警 KPI/趋势/类别、链、sources、geo、groundtruth、models、kafka
- `GET /api/live/alerts?limit=200`：告警明细
- `GET /api/live/chains`：链 + 阶段
- `GET /api/live/geo`：公网源 GeoIP 归属 + 内网未定位列表 + 目标出口近似

## 截图

- `screenshots/live-dark.png`：实时总览
- `screenshots/live-geo-dark.png`：全球攻击路线
- `screenshots/live-alerts-dark.png`：告警中心
- `screenshots/live-chains-dark.png`：攻击链溯源
- `screenshots/live-dataset-dark.png`：CIC 数据基准（下载数据）
- `screenshots/live-pipeline-dark.png`：数据链路

## 已知边界（诚实说明）

- 本页只展示**规则引擎**当前这批告警；`model_version` 目前为 0。模型/融合检测（21/22）是论文实验的主线，仍需单独训练与评估，**不能拿本页的规则告警数量当作检测效果证据**。
- 全球地图的源 IP 由 `live_feed.py` 以 X-Forwarded-For 受控写入（10 个真实公网 IP 的归属由 ip-api.com 查询），目的只是验证“真实日志 → 告警 → GeoIP → 地图弧线”这条链路；这些地址不是实际攻击者。
- 目标点为部署出口 IP 的 GeoIP 估算（ip-api.com，广西柳州），不是精确机房位置，已标 `approx:true`。
- 回到窗口对齐：`20_detect_rules` 的 `ts` 是事件时间窗的起点（access 1 分钟、login 5 分钟），所以链重建中 login 告警的时间戳可能早于同一次攻击的 access 告警，会出现 `out_of_order`（当前首条链的 confidence=0.77）。这是真实数据流的已知口径问题，未用真值去改时间。
- 旧 `index.html` 的模拟原型仍保留用于界面样式与论文截图；**实时数据请看 `live.html`**。
