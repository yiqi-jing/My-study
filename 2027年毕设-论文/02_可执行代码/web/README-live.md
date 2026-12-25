# 实时大屏（live.html）· 一键启动

> `live.html` 沿用原大屏的布局和主题。它不加载 `sim.js`，页面里没有前端随机数；
> 业务数字来自 node1 的只读 API（MySQL + Kafka end offset）、你下载的 CICIDS2017 聚合快照，
> 以及本轮 lake events 的离线复算结果。

## 一键启动

仓库根目录双击：

```
start_live_dashboard.bat
```

等价于：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File 02_可执行代码\deploy\scripts\start_live_dashboard.ps1
```

脚本可重复执行：已存在的进程/服务不会重复启动。流程：

1. 检查 SSH node1，并把本地代码同步到 `/export/logdet`。
2. 幂等导入 `chains_demo_20261225/chains.json` 与两份 self 真值到 MySQL。
3. 启动 node1 实时 API（`:8766`）；缺 lake/detect YARN 作业时用 `HDFS_BASE=…demo_20261225` 提交。
4. 启动常驻 `alerts_to_mysql.py`（`--batch 1`）和 `live_chain_updater.py`（15s）。
5. 检查宿主机 Flask 靶站 :8000、nginx :8080（reload）、两个 tailer、静态服务器 :8765。
6. 启动自动演示流量 `live_feed.py`，然后打开：

```
http://127.0.0.1:8765/live.html?theme=dark&api=http%3A%2F%2F192.168.88.151%3A8766
```

开关：`-NoBrowser`、`-NoTraffic`、`-HdfsBase <hdfs://…>`、`-Node1 node1`、`-Node1Ip 192.168.88.151`。
前置条件：node1–3 的 HDFS / YARN / Kafka / MySQL 已启动且 node1 SSH 免密可用。

## 七个视图（与原大屏同布局）

| 视图 | 内容 |
|---|---|
| **实时总览** | 5 张 KPI：**总流量**（Kafka 累计 access+login，带构成条和轮询增量）、告警总数、待复核、攻击链、阶段覆盖；60 分钟告警/真值趋势、类别环图、实时告警流、阶段分布、Top 攻击源、最新攻击链、数据来源口径 |
| **数据流水线** | 与旧版同款的六节点链路（业务站点 / 日志采集 / 消息队列 / 流式处理 / 双引擎判定 / 融合·存储）+ 顶部弧线与流动粒子（Flow 粒子池）+ 点击节点切换实时详情 + 最近 3 条告警 logbox + 底部三张实时指标卡；带动画开关与“脉冲 1 秒”（仅动效，不改数据） |
| **告警中心** | MySQL `alert` 明细，支持关键字搜索、级别筛选、证据摘要 |
| **攻击链溯源** | 旧版同款：左侧「会话级攻击链」列表（`chain-item`、4 段 `stage-bars`、完整/断链 badge、置信度、底部断链率）；右侧选中链标题/置信 badge/▶回放/`chainGeo` 来源→本机 IP 距离条/`chainTimeline` 固定四阶段（缺失虚线占位、严重级、时间、摘要、规则 chip、断链原因/证据闭合计时）；支持点选链、回放逐条入场、溯源地图跳转 |
| **溯源地图** | Natural Earth 世界地图 + 10 条公网来源弧线；**缩放**：右上 ＋/－、滚轮（以鼠标为锚点）、双击放大、**拖拽平移**、重置、**定位本机**；左下动态 **km 比例尺 / 1 cm ≈ N km**；来源地排行、未定位内网源列表；目标 = **本机 IP 位置（171.37.72.54 → 广西柳州，GeoIP 估算）** |
| **CIC 数据基准** | 你下载的 `03_数据/CICIDS2017` 8 个官方 CSV 全量聚合：2,830,743 条流 / 557,646 攻击 / 14 标签 / 8 大类 / 8 文件 |
| **实验对比** | 本轮 lake events 离线复算 E0–E4：测试集指标可切换（F1 / 精确率 / 召回率 / 告警量）柱状图、E0–E4 明细表、阈值/权重和 ARR；明确标注“小样本、不能当论文最终结论” |

### 总流量口径

`总流量 = Kafka web-access + web-login 的 end offset 合计`（页面上的 `Kafka` 标签即来源）。
`#tAccessBar/#tLoginBar` 是 access/login 占比条；`#tRate` 是相邻两次 3 秒轮询之间的新增消息数。
它包含 topic 建立以来的累计消息，不只是本轮。lake events 的快照行数（本轮 2,716）见“实验对比”的数据行。

## 溯源地图 / 本机 IP 位置

- **底图**：Natural Earth 1:110m via world-atlas@2 (ISC)，离线 `assets/world-map-live.js`（**中央经线 0°、1000×547、全球覆盖**；旧 `world-map.js` 是 110°E，会裁掉美西 9.9.9.9，现仅保留给旧页）。
- **来源归属**：API 的 `_geo_warm_loop` 按 `alert.src_ip` 调 ip-api.com 并把结果缓存到 node1 `/export/logdet/live_geo_cache.json`。回环/内网地址不画图，单列“未定位的告警源”。
- **目标位置（本机 IP）**：本机公网出口 `171.37.72.54`（宿主机 ip-api.com 查询结果与 node1 一致）→ 广西柳州；`approx:true` 是 IP 地理估算，不是精确机房坐标。本机内网地址为 WLAN `172.23.68.95` / VMnet8 `192.168.88.1`。
- **演练源**：`live_feed.py` 用 10 个公网 IP 作为 X-Forwarded-For 源身份（只写日志，不向这些 IP 发包）；nginx 配了 `set_real_ip_from 127.0.0.1; real_ip_header X-Forwarded-For;`。
- **交互**：`[geoZoomIn]`、`[geoZoomOut]` 以视图中心缩放；滚轮以鼠标为锚点；放大后可拖拽平移；`geoReset` 回 1×；`geoLocate` 跳到本机 IP 3.2×；`geoZoomVal` 显示倍数；`geoScaleTxt/geoScaleCm` 动态比例尺；标签有简单碰撞避让。
- **路线选中**：点地图上的弧线/源点，或右侧来源条目 → 高亮该弧线（其余变暗）→ 自动滚到“选中路线详情”：GeoIP、告警数/级别、首末时间、规则命中、关联链、本机 IP 位置，以及“在告警中心筛选该 IP”。也可从详情返回地图；默认选中第一条路线。

## 实验对比（本轮真实数据的小样本复算）

`experiments/live_20261225/` 是 2026-12-25 18:00 左右用 lake 快照跑出的结果（详细见该目录 README）：

- 2,716 events（access 2,234 / login 482）→ 47 个 1 分钟窗口（20 个正样本）
- 时间切分 50/25/25：train 18 / val 17 / test 12（test 正样本 4）
- test：E0 规则 F1 .727 · E1 OCSVM .615 · E2 IForest 1.000 · E3 并集 .500 · E4 加权 1.000
- E4 告警量 4 / 最佳单引擎 4 → ARR 0.0%（未达 ≥40% 目标）

**这是小样本演示复算，不是论文最终结果**：test 只有 12 窗口/4 正，方差大；E1–E4 只在离线复算里，没有写回 MySQL `alert` 表；在线告警目前只有规则引擎（`by_engine.rule`）。结果文件：`web/assets/live-exp-result.json`。

## 其他交互

- 顶栏可切暗夜/明亮/纸感主题；全屏；**自动刷新**可暂停/恢复；**刷新**立即拉数。
- **快捷键**：`1`–`7` 按侧栏顺序切视图；`R` 刷新；`F` 全屏。地址 hash 可直接打开视图（`#geo`、`#exp`…）。
- 告警中心支持搜索与级别过滤；实验对比有指标 chip；地图支持缩放/拖拽。
- 自测：`live.html?selftest=1` 会在页面内跑 31 项断言，把结果写进隐藏的 `#selftest-out` 与 `data-selftest`（用于 headless Edge `--dump-dom`）。

## 数据来源

| 数据 | 来源 | 说明 |
|---|---|---|
| 总流量 / Kafka | end offset（web-access + web-login） | API 的 `_kafka_counts()`，8s 缓存 |
| 告警 | MySQL `logdet.alert` | 规则引擎由 20_detect_rules 实时写入 |
| 攻击链 | MySQL `attack_chain` / `chain_stage` | `30_chain.py` → `chains_to_mysql.py`；新告警由 `live_chain_updater.py` 每 15s 重算 |
| 真值 | MySQL `groundtruth_event` | 本轮 self truth JSONL 116 条（RECON 60 / BRUTE 30 / EXPLOIT 24 / AUTH 2） |
| CIC 数据基准 | `03_数据/CICIDS2017` 8 个 CSV | `assets/cicids-data.js`：2,830,743 流 / 557,646 攻击；由 `tools/build_cicids_dataset.py` 生成 |
| 实验对比 | `experiments/live_20261225/offline_result.json` | `40_offline_experiment.py` 对 lake 导出的本轮 events 离线复算；→ `web/assets/live-exp-result.json` |
| 地图底图 | Natural Earth 1:110m | 离线 `assets/world-map.js` |
| 来源归属 | ip-api.com | 按 `alert.src_ip` 查；回环/内网不上图 |
| 本机 IP 位置 | ip-api.com | 本机公网出口 `171.37.72.54` → 广西柳州，`approx:true` |
| 演练公网源 | X-Forwarded-For | `live_feed.py` 的 10 个公网 IP 仅写日志；nginx realip 使 access.log 记该 IP |

`03_数据/AIT-LDS-v2.1` 尚未聚合解析，本页不显示它的数字。

## 文件

| 文件 | 作用 |
|---|---|
| `web/live.html` | 7 视图实时大屏 |
| `web/assets/live.css` / `live.js` | 样式与渲染、轮询、地图缩放、实验对比、交互、selftest |
| `web/assets/live-exp-result.json` | 实验对比页读取的结果（来自 live_20261225/offline_result.json） |
| `deploy/scripts/live_dashboard_api.py` | node1 API :8766（overview/alerts/chains/geo/health） |
| `deploy/scripts/live_chain_updater.py` | node1 常驻链刷新（15s） |
| `deploy/scripts/live_feed.py` | 自动演示流量（10 个 XFF 源 + normal↔all 循环） |
| `web/tools/build_worldmap_live.py` + `assets/world-map-live.js` | 中心经线 0° 的全球覆盖底图（1000×547） |
| `deploy/scripts/start_live_dashboard.ps1` + 根 `start_live_dashboard.bat` | 一键启动 |
| `deploy/scripts/chains_to_mysql.py` / `groundtruth_to_mysql.py` | 幂等导入 |

## 截图

- `screenshots/live-dark.png` 实时总览
- `screenshots/live-pipeline-dark.png` 数据流水线
- `screenshots/live-geo-dark.png` 溯源地图（含缩放 / 比例尺 / 本机 IP）
- `screenshots/live-alerts-dark.png` 告警中心
- `screenshots/live-chains-dark.png` 攻击链溯源
- `screenshots/live-dataset-dark.png` CIC 数据基准
- `screenshots/live-exp-dark.png` 实验对比
- `screenshots/live-geo-light.png` 明亮主题 · 溯源地图
- `screenshots/live-geo-detail-dark.png` 选中路线详情（1380 高窗口）

## 已知边界

- 在线告警只来自规则引擎（`model_version=0`）；模型/融合（21/22）仍需单独训练和评估。实验对比页的 E1–E4 是离线复算，不能拿本页的规则告警数量当检测效果证据。
- 地图的演练源 IP 由 X-Forwarded-For 受控写入，10 个公网 IP 的 GeoIP 归属来自 ip-api.com；它们不是实际攻击者。目标点为本机公网出口的 GeoIP 估算（广西柳州），不是精确坐标。
- Windows 下 `20_detect_rules` 的 `ts` 是窗口起点（access 1m / login 5m）：链重建里 login 告警时间可能早于同次攻击的 access，出现 `out_of_order`（首条链 confidence=0.77），未用真值改时间。
- 旧 `index.html` 的原型保留用于界面样式与论文截图；在线大屏请看 `live.html`。
