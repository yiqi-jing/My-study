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
5. 检查宿主机 Flask 靶站 :8000、nginx :8080（reload）、两个 tailer、大屏 Web 服务 :8765（`live_web_server.py`，含 `/api/live/burst`）。
6. 启动自动演示流量 `live_feed.py`，然后打开：

```
http://127.0.0.1:8765/live.html?theme=dark&api=http%3A%2F%2F192.168.88.151%3A8766
```

开关：`-NoBrowser`、`-NoTraffic`、`-HdfsBase <hdfs://…>`、`-Node1 node1`、`-Node1Ip 192.168.88.151`。
前置条件：node1–3 的 HDFS / YARN / Kafka / MySQL 已启动且 node1 SSH 免密可用。

## 七个视图（与原大屏同布局）

| 视图 | 内容 |
|---|---|
| **实时总览** | 5 张 KPI：**总流量**（Kafka 累计 access+login，带构成条和轮询增量）、告警总数、待复核、攻击链、阶段覆盖；60 分钟告警/真值趋势、类别环图、实时告警流、阶段分布、Top 攻击源、**最完整攻击链**（按阶段数优先取 4 阶段链）、数据来源口径 |
| **数据流水线** | 与旧版同款的六节点链路（业务站点 / 日志采集 / 消息队列 / 流式处理 / 双引擎判定 / 融合·存储）+ 顶部弧线与流动粒子（Flow 粒子池）+ 点击节点切换实时详情 + 最近 3 条告警 logbox + 底部三张实时指标卡；带动画开关与**“脉冲 1 秒”真实本机攻击脉冲**（POST `/api/live/burst`，约 152 个请求/1 秒 → nginx/Flask 日志 → Kafka；带进度/结果提示） |
| **告警中心** | 7 个计数卡（告警总数 / 筛选命中 / 待复核 / P0 严重 / P1 高危 / 成功登录 / 公网来源）+ 规则命中次数、攻击类别、来源 IP Top 8（均为 MySQL 全量聚合；点击规则/类别/来源可筛选）+ 告警明细表（关键字、类别、级别筛选；`recent_alerts` 上限 500，当前全量）|
| **攻击链溯源** | 旧版同款：左侧「会话级攻击链」列表（`chain-item`、4 段 `stage-bars`、完整/断链 badge、置信度、底部断链率）；右侧选中链标题/置信 badge/▶回放/`chainGeo` 来源→本机 IP 距离条/`chainTimeline` 固定四阶段（缺失虚线占位、严重级、时间、摘要、规则 chip、断链原因/证据闭合计时）；支持点选链、回放逐条入场、溯源地图跳转 |
| **溯源地图** | Natural Earth 世界地图 + 24 条公网来源弧线（17 个国家/地区）；**缩放**：右上 ＋/－、滚轮（以鼠标为锚点）、双击放大、**拖拽平移**、重置、**定位本机**；左下动态 **km 比例尺 / 1 cm ≈ N km**；来源地排行、未定位内网源列表；目标 = **本机 IP 位置（171.37.72.54 → 广西柳州，GeoIP 估算）** |
| **CIC 数据基准** | 你下载的 `03_数据/CICIDS2017` 8 个官方 CSV 全量聚合：2,830,743 条流 / 557,646 攻击 / 14 标签 / 8 大类 / 8 文件 |
| **实验对比** | 本轮 lake events 离线复算 E0–E4：测试集指标可切换（F1 / 精确率 / 召回率 / 告警量）柱状图、E0–E4 明细表、阈值/权重和 ARR；明确标注“小样本、不能当论文最终结论” |

### 总流量口径

`总流量 = Kafka web-access + web-login 的 end offset 合计`（页面上的 `Kafka` 标签即来源）。
`#tAccessBar/#tLoginBar` 是 access/login 占比条；`#tRate` 是相邻两次 每秒轮询之间的新增消息数。
它包含 topic 建立以来的累计消息，不只是本轮。lake events 的快照行数（本轮 2,716）见“实验对比”的数据行。

## 本轮模拟流量配比（2026-12-25 18:48 重置后）

旧配比里 10 个源每个都跑 `--scenario all`（15 次失败后固定登录成功），所以 `R_BRUTE` / `R_BRUTE_SUCCESS` 数量相同（成功登录占爆破 100%）；而且旧 Flask 进程的 Waitress 清掉了 XFF，所有登录失败/成功都归到 127.0.0.1，不在公网地图上。现在 `live_feed.py` 按角色只跑一种场景：

| 角色 | 源数 | 场景（sim_attacks.py） | 预期命中 |
|---|---:|---|---|
| 目录扫描 | 10 | `--scenario scan --count 30` | `R_SCAN_404` + `R_RECON_SENS`（RECON） |
| 注入探测 | 6 | `--scenario sqli`（12 个 SQLi/XSS/穿越载荷） | `R_INJECT`（EXPLOIT） |
| 爆破失败 | 6 | `--scenario brute --count 15 --no-success` | `R_BRUTE`（BRUTE），不产生 `R_BRUTE_SUCCESS` |
| 完整链 | 2（1.1.1.1、203.119.1.1） | `--scenario all`：scan → brute → 登录成功 → sqli | 4 阶段链 + `R_BRUTE_SUCCESS`（AUTH） |

首轮每源 1 次；之后循环 `normal 20s → 轮转 scan / inject / brute_fail`（不再自动成功登录），每轮后停 5s。种子轮的 `R_BRUTE_SUCCESS / R_BRUTE` = 2 / 8 = 25%；循环继续轮转 brute_fail 后，**19:05 快照为 2 / 12 = 16.7%**（占全部 75 条告警 2.7%），不再是 100%。24 个演练源覆盖 17 个国家/地区：US×4、AU×2、JP×2、CN×2、KR×2、RU、BR、ZA、DE、CH、CY、CA、PL、NL、SE、PK、HK；完整清单见 `live_feed.py` 的 `SOURCE_PROFILES`。

## 自动流量做了什么（数据流 + 靶机操作）

`live_feed.py` 在本机启动 `sim_attacks.py --target http://127.0.0.1:8080 --xff <演练源>`。

1. **实际连接只到本机**：`--target 127.0.0.1:8080` 是宿主机 nginx，nginx 反代到 Flask `127.0.0.1:8000`；`--xff` 只设置 `X-Forwarded-For` 请求头，**不会向演练源 IP 发包**。nginx `set_real_ip_from 127.0.0.1` 用 XFF 改写 `$remote_addr`；Flask（Waitress）需显式 `trusted_proxy="127.0.0.1"`，否则 Waitress 3 默认清掉 XFF。
2. **对靶机的具体操作**：
   - `scan`：30 个 GET，敏感路径清单（`/.git/config`、`/.env`、`/actuator/env`、`/admin/users` 等），扫描 UA；
   - `brute`：15 个 POST `/login`（admin + 随机错误口令）；只有 `all`（或未加 `--no-success`）才会再 POST 正确口令 `admin/admin123` 拿 `sid` cookie（`login_success`）；`--no-success` 只有 15 次失败；
   - `sqli`：12 个 GET `/search?q=...`（SQLi）与路径穿越载荷（6 SQLi + 3 XSS + 3 穿越）；
   - `normal`：GET 正常路径，5% 概率用 `alice/alice123` 登录（普通用户，不是攻击链）。
3. **日志 → Kafka → Spark → MySQL → 大屏**：nginx `access.log` → `tail_to_kafka.py` → `web-access`；Flask `login.jsonl` → `tail_to_kafka.py` → `web-login`。Spark `10_to_lake` 入 HDFS，`20_detect_rules` 以 1 分钟 access 窗口 / 5 分钟 login 窗口产 `alert-events`（2 / 5 分钟 watermark，新告警有延迟）。`alerts_to_mysql.py` 写 `logdet.alert`（每批 `consumer.commit()` 记位点，重启不重放旧告警）；`live_chain_updater.py` 每 15s 重建 `attack_chain/chain_stage`（`--prune` 删除过期链）；`live_dashboard_api.py` 只读 MySQL + Kafka end offset，供 `live.html` 每秒轮询。

## 脉冲 1 秒（真实本机攻击脉冲）

数据流水线右上角「脉冲 1 秒」现在会真的发流量（不再只是粒子动画）：页面同源 `POST http://127.0.0.1:8765/api/live/burst` → `live_web_server.py` 启线程 → `live_burst.py` 把 **152 个混合攻击请求均匀铺在约 1 秒内** → `127.0.0.1:8080` nginx → Flask 日志 → tail_to_kafka → Kafka。

- 4 个 scan 源 × 30 条敏感路径（120 GET，触发 `R_SCAN_404` / `R_RECON_SENS`）；
- 2 个 inject 源 × 12 条 SQLi/XSS/穿越载荷（24 GET `/search?q=…`，触发 `R_INJECT`）；
- 1 个 brute_fail 源 × 8 次错误口令（8 POST `/login`，触发 `R_BRUTE`；**没有成功登录**）；
- 每次从 24 个演练源里随机抽 7 个，XFF 只是日志源身份；只连 `127.0.0.1:8080`，不向公网 IP 发包。

实测（19:12，Kafka=10,779）：`sent=152, skipped=0, errors=0, elapsed=1022ms`；Kafka 从 10,779 涨到 10,959（+152 access +8 login），`rate_per_sec` 6.24 → **81.44** → 27.57 → 0，约 2 秒回落。页面右上总流量与流水线 `req/s` 会在 1–2 秒后跳升再恢复（每秒轮询）。

**告警有 watermark 延迟**：access 2 分钟 / login 5 分钟，所以这批扫描/注入/失败爆破告警会在 2–5 分钟后陆续出现，不是点击后立刻计入“告警总数”。一行提示会显示“脉冲完成 / 发出 152 个… / 错误 0 / 用时 1.02s”。按钮有并发保护（同一时间只能跑一个脉冲，再点返回 409）；如遇到旧 `python -m http.server` 启动的 8765 会提示“脉冲未触发”，重跑一键脚本（已改为启动 `live_web_server.py`）。

## 溯源地图 / 本机 IP 位置

- **底图**：Natural Earth 1:110m via world-atlas@2 (ISC)，离线 `assets/world-map-live.js`（**中央经线 0°、1000×547、全球覆盖**；旧 `world-map.js` 是 110°E，会裁掉美西 9.9.9.9，现仅保留给旧页）。
- **来源归属**：API 的 `_geo_warm_loop` 按 `alert.src_ip` 调 ip-api.com 并把结果缓存到 node1 `/export/logdet/live_geo_cache.json`。回环/内网地址不画图，单列“未定位的告警源”。
- **目标位置（本机 IP）**：本机公网出口 `171.37.72.54`（宿主机 ip-api.com 查询结果与 node1 一致）→ 广西柳州；`approx:true` 是 IP 地理估算，不是精确机房坐标。本机内网地址为 WLAN `172.23.68.95` / VMnet8 `192.168.88.1`。
- **演练源**：`live_feed.py` 用 24 个公网 IP（17 个国家/地区）作为 X-Forwarded-For 源身份（只写日志，不向这些 IP 发包）；nginx 配了 `set_real_ip_from 127.0.0.1; real_ip_header X-Forwarded-For;`，Flask 的 Waitress 也设了 `trusted_proxy="127.0.0.1"`（否则 Waitress 3 会清掉 XFF，登录日志全记成 127.0.0.1）。
- **交互**：`[geoZoomIn]`、`[geoZoomOut]` 以视图中心缩放；滚轮以鼠标为锚点；放大后可拖拽平移；`geoReset` 回 1×；`geoLocate` 跳到本机 IP 3.2×；`geoZoomVal` 显示倍数；`geoScaleTxt/geoScaleCm` 动态比例尺；标签有简单碰撞避让。
- **路线选中**：点地图上的弧线/源点，或右侧来源条目 → 高亮该弧线（其余变暗）→ 自动滚到“选中路线详情”：GeoIP（国家/区域/城市为英文后附中文名，如 “United States (US) 美国”“Ashburn 阿什本”）、告警数/级别、首末时间、规则命中、关联链、本机 IP 位置，以及“在告警中心筛选该 IP”。也可从详情返回地图；默认选中第一条路线。
- **路线悬停**：鼠标移到地图弧线 / 源点（`.lv-geo-hit` 透明 hit path）→ 该路线变青色高亮，光标旁出现 `#geoTip` 摘要：IP、国家/区域/城市中英名、告警数、关联链/最高阶段、前 3 条规则、“点击查看完整路线详情 →”。每秒重绘后保持 hover；移出地图或点击后隐藏；点击同一位置即选中该路线并滚到详情。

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
- 告警中心支持搜索与级别/类别筛选，计数卡与规则、类别、来源分布可点击筛选；实验对比有指标 chip；地图支持缩放/拖拽。
- 攻击链视图用 flex 精确填满可用高度：`#view-chains` 外层不滚，`#chainList` 不再自己滚；只有左侧 `.card-b` 一个滚动条（1680/1850 宽实测）。
- 自测：`live.html?selftest=1` 会在页面内跑 43 项断言，把结果写进隐藏的 `#selftest-out` 与 `data-selftest`（用于 headless Edge `--dump-dom`）。

## 数据来源

| 数据 | 来源 | 说明 |
|---|---|---|
| 总流量 / Kafka | end offset（web-access + web-login） | API 的 `_kafka_counts()`，0.9s 缓存 |
| 告警 | MySQL `logdet.alert` | 规则引擎由 20_detect_rules 实时写入 |
| 攻击链 | MySQL `attack_chain` / `chain_stage` | `30_chain.py` → `chains_to_mysql.py`；新告警由 `live_chain_updater.py` 每 15s 重算 |
| 真值 | MySQL `groundtruth_event` | 18:48–19:05 快照 1,142 条（RECON 720 / BRUTE 240 / EXPLOIT 180 / AUTH 2），由 `live-feed-geo-*.jsonl` 中 `ts_epoch ≥ 18:48:23` 的 truth 导入 node1 `/export/logdet/groundtruth/live-reseed-20261225.jsonl` |
| CIC 数据基准 | `03_数据/CICIDS2017` 8 个 CSV | `assets/cicids-data.js`：2,830,743 流 / 557,646 攻击；由 `tools/build_cicids_dataset.py` 生成 |
| 实验对比 | `experiments/live_20261225/offline_result.json` | `40_offline_experiment.py` 对 lake 导出的本轮 events 离线复算；→ `web/assets/live-exp-result.json` |
| 地图底图 | Natural Earth 1:110m | 离线 `assets/world-map-live.js`（0° 中央经线，1000×547） |
| 来源归属 | ip-api.com | 按 `alert.src_ip` 查；回环/内网不上图 |
| 本机 IP 位置 | ip-api.com | 本机公网出口 `171.37.72.54` → 广西柳州，`approx:true` |
| 演练公网源 | X-Forwarded-For | `live_feed.py` 的 24 个公网 IP 仅写日志；nginx realip 使 access.log 记该 IP，Waitress trusted_proxy 让 login.jsonl 的 ip 同样记 XFF |

`03_数据/AIT-LDS-v2.1` 尚未聚合解析，本页不显示它的数字。

## 文件

| 文件 | 作用 |
|---|---|
| `web/live.html` | 7 视图实时大屏 |
| `web/assets/live.css` / `live.js` | 样式与渲染、轮询、地图缩放、实验对比、交互、selftest |
| `web/assets/live-exp-result.json` | 实验对比页读取的结果（来自 live_20261225/offline_result.json） |
| `deploy/scripts/live_dashboard_api.py` | node1 API :8766（overview/alerts/chains/geo/health） |
| `deploy/scripts/live_chain_updater.py` | node1 常驻链刷新（15s） |
| `deploy/scripts/live_feed.py` | 自动演示流量（24 个 XFF 源：10 scan / 6 inject / 6 brute_fail / 2 all；种子后 normal → 轮转 scan/inject/brute_fail） |
| `deploy/scripts/live_web_server.py` | 宿主机 8765：静态页 + `POST /api/live/burst` / `GET /api/live/burst/status|config` |
| `deploy/scripts/live_burst.py` | “脉冲 1 秒”：1 秒内 152 个混合攻击请求（4 scan×30 + 2 inject×12 + 1 brute×8），不发成功登录 |
| `deploy/scripts/clean_logdet_db.py` / `clean_live_data.ps1` + 根 `clean_live_data.bat` | 清空 MySQL 运行表（默认 dry-run，`-Execute` 先 mysqldump 备份；保留 suppression_rule） |
| `web/tools/build_worldmap_live.py` + `assets/world-map-live.js` | 中心经线 0° 的全球覆盖底图（1000×547） |
| `deploy/scripts/start_live_dashboard.ps1` + 根 `start_live_dashboard.bat` | 一键启动 |
| `deploy/scripts/chains_to_mysql.py` / `groundtruth_to_mysql.py` | 幂等导入 |

## 截图

- `screenshots/live-dark.png` 实时总览
- `screenshots/live-pipeline-dark.png` 数据流水线（含脉冲说明条）
- `screenshots/live-pipeline-pulse-dark.png` “脉冲 1 秒”完成态（152 个请求 · 1.01s · `req/s` 43）
- `screenshots/live-geo-dark.png` 溯源地图（含缩放 / 比例尺 / 本机 IP）
- `screenshots/live-geo-hover-dark.png` 悬停路线摘要（`200.160.2.3` São Paulo 弧线青色高亮 + tooltip）
- `screenshots/live-alerts-dark.png` 告警中心
- `screenshots/live-chains-dark.png` 攻击链溯源
- `screenshots/live-dataset-dark.png` CIC 数据基准
- `screenshots/live-exp-dark.png` 实验对比
- `screenshots/live-geo-light.png` 明亮主题 · 溯源地图
- `screenshots/live-geo-detail-dark.png` 选中路线详情（中英地名；CDP 滚动到详情，含 `Germany (DE) 德国` / `Falkenstein 法尔肯施泰因`）

## 清理 / 重置 MySQL 数据（可选）

清理后从零重跑实时演示（只清 MySQL 运行数据，不清 Kafka/HDFS/日志）：

```powershell
# 先停掉 live dashboard 的所有任务：宿主机 live_feed / live_web_server / tailer / Flask / nginx；
# node1 的 live_dashboard_api / alerts_to_mysql / live_chain_updater（以及两个 YARN 流作业）。
powershell -NoProfile -ExecutionPolicy Bypass -File 02_可执行代码\deploy\scripts\clean_live_data.ps1            # dry-run
powershell -NoProfile -ExecutionPolicy Bypass -File 02_可执行代码\deploy\scripts\clean_live_data.ps1 -Execute  # 备份后清空
```

- 也可以双击根目录 `clean_live_data.bat`（只跑 dry-run）；加参数 `-Execute` 才清。
- 会 TRUNCATE 8 张运行表：`review`、`incident`、`chain_stage`、`attack_chain`、`alert`、`groundtruth_event`、`kpi_daily`、`model_version`；**保留 `suppression_rule` 的 5 条默认配置**（要一起清加 `-IncludeConfig`）及视图。
- 执行前默认先 `mysqldump` 到 `/export/logdet/backups/logdet_before_clean_<时间>.sql`（同目录有 `.counts.json` 行数台账）；`-NoBackup` 可跳过（不推荐）；`-Force` 可忽略“服务仍在跑”的检查。
- 不清 Kafka topic、HDFS lake/alert、宿主机日志与 geo 缓存；重启后沿用已提交的 Kafka consumer offset，不要把加载器重置到 earliest，否则旧 `alert-events` 会重新灌入。
- **注意**：`start_live_dashboard.ps1` 第 2 步目前仍会幂等导入旧 `self-demo` 真值（116 条）与 `chains_demo_20261225/chains.json`；清理后若要彻底全新开始（真值也保持 0），启动前需知悉这一点（链会被 updater prune，真值 116 不会）。下次可把该步改为可开关。

## 已知边界

- 在线告警只来自规则引擎（`model_version=0`）；模型/融合（21/22）仍需单独训练和评估。实验对比页的 E1–E4 是离线复算，不能拿本页的规则告警数量当检测效果证据。
- 地图的演练源 IP 由 X-Forwarded-For 受控写入，24 个公网 IP 的 GeoIP 归属来自 ip-api.com；它们不是实际攻击者。目标点为本机公网出口的 GeoIP 估算（广西柳州），不是精确坐标。
- Windows 下 `20_detect_rules` 的 `ts` 是窗口起点（access 1m / login 5m）：链重建里 login 告警时间可能早于同次攻击的 access，出现 `out_of_order` / 缺阶段占位；链按「同源 IP、相邻告警不超过 30 分钟」自动切会话。
- 2026-12-25 18:48 做过一次模拟告警重置：清空 `alert/attack_chain/chain_stage/groundtruth_event` 并按新配比重灌（旧表 dump 在 node1 `/export/logdet/backup_live_before_rebalance_*.sql`）。Kafka `web-access/web-login` 累计流量与离线实验快照不随重置变化。
- 旧 `index.html` 的原型保留用于界面样式与论文截图；在线大屏请看 `live.html`。
- 脉冲 `live_burst.py` 不写 `groundtruth_event`（只是压力动作），因此真值快照仍是 seed/循环中 sim_attacks 的 JSONL；它也不做登录成功，不会抬升 `R_BRUTE_SUCCESS`。

- 实时总览的告警类别环图：按数量降序，数量并列时按固定 `CAT_ORDER`（scan → brute → auth → inject → unauth → pivot → exfil → anomaly → bot）稳定排序；donut/图例带 `data-sig`，数据与配色不变时不重建，避免每秒轮询时扇区互换跳动。API 的 `by_category`/`by_rule`/`by_status`/`by_engine`/`by_stage` 也都补了 `ORDER BY n DESC, key ASC` tie-break。
