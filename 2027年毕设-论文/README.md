# 面向 Web 访问日志的双引擎异常检测与攻击链溯源系统

2027 届本科毕业设计。规则引擎 + 无监督模型并行判定，按会话聚合告警，
重建扫描/爆破/越权攻击链，输出可复核的事件时间线。

> 目录于 **2026-12-24** 按“报告 / 可执行代码 / 数据”重排；**2026-12-25** 已将技能库迁至 DSH 全局目录、归档移出毕设目录。
> 本目录只保留毕设交付物：开题报告、后续的论文报告与开题 / 答辩 PPT、可执行代码、支撑数据和 Web 界面。
> 迁移前后的路径对照见 [工作区目录整理记录](../_archive/2027年毕设-论文/99_归档/2026-12-25_docs_Markdown原件/11-工作区目录整理记录-20261224.md) 与 [目录清理记录](../_archive/2027年毕设-论文/99_归档/2026-12-25_docs_Markdown原件/12-目录清理记录-20261225.md)。
> 2026-12-25：`01_报告与文档/docs/` 下原有 Markdown 草稿已移入归档，`docs/` 现在只保留 3 个 Word 文档。

## 目录总览

```
F:\My-study\2027年毕设-论文\
├─ 01_报告与文档\      报告文件（Markdown / Word / PDF，不可执行）
│  ├─ docs\            选题分析、开题报告、部署手册、答辩问答、整理记录
│  ├─ literature\      文献检索报告与阅读优先级
│  └─ 文献\            参考文献 PDF
├─ 02_可执行代码\      可执行代码（脚本 / PySpark / HTML+JS）
│  ├─ deploy\          部署与运行脚本、靶站、nginx / filebeat / mysql 配置
│  ├─ spark_jobs\      Spark 流式作业（解析归一 / 入湖 / 规则检测）
│  └─ web\             离线交互演示页 index.html + 架构图 architecture.html
├─ 03_数据\            CICIDS2017（8 CSV）· AIT-LDS-v2.1（8 个 no-pcaps zip）· README
├─ README.md
└─ .gitignore
```

| 想找什么 | 看哪里 | 说明 |
|---|---|---|
| **报告文件** | `01_报告与文档/` | 选题、开题、手册、答辩问答、文献检索报告、参考文献 PDF；完整清单见 [报告文件索引](01_报告与文档/README.md) |
| **可执行代码** | `02_可执行代码/` | `deploy/`、`spark_jobs/`、`web/`；入口说明见 [代码目录说明](02_可执行代码/README.md) |
| **数据** | `03_数据/` | 只存放原始数据与数据说明，不会自动运行 |

> 已移出的内容：外部学术技能库在 DSH 全局目录 `C:\Users\huawei\.dsh\skill-libraries\`；归档在 `F:\My-study\_archive\2027年毕设-论文\99_归档\`（已由仓库根 `.gitignore` 忽略）。详见 [目录清理记录](../_archive/2027年毕设-论文/99_归档/2026-12-25_docs_Markdown原件/12-目录清理记录-20261225.md)。

以下路径均以本目录 `F:\My-study\2027年毕设-论文` 为当前目录。

## 当前状态（2026-12-25 代码状态）

| 项 | 状态 |
|---|---|
| 三台 VM（CentOS Stream 9） | ✅ node1/2/3 = 192.168.88.151/152/153 |
| Hadoop 3.4.1 / Spark 3.1.3 / Kafka | ✅ 已安装于 `/export/server/` |
| MySQL | ⬜ 待配置并建库 |
| Web 靶站 + 采集器 | ⬜ 待启动 |
| 业务功能 | ✅ 核心代码已补全，合成数据本地冒烟通过（未上 VM 实测） |

**环境特有的两个坑**（不处理必然跑不起来）：
1. Spark 是 `bin-without-hadoop`，必须设 `SPARK_DIST_CLASSPATH`
2. Kafka 连接器坐标是 `spark-sql-kafka-0-10_2.12:3.1.3`，不是 3.5.3

详见 [你的环境核对清单](../_archive/2027年毕设-论文/99_归档/2026-12-25_docs_Markdown原件/06-你的环境核对清单.md)。**下一步**：三台各跑一次自检。

```bash
bash 02_可执行代码/deploy/cluster/preflight.sh --peers vm2,vm3 --out /tmp/preflight-$(hostname).log
```

## 快速开始（三节点集群）

```bash
# 1. 集群自检（三台各跑一遍）
bash 02_可执行代码/deploy/cluster/preflight.sh --peers vm2,vm3

# 2. 建 HDFS 目录与 Kafka 主题后，用提交助手跑作业
bash 02_可执行代码/deploy/cluster/submit.sh smoke     # 冒烟：Spark 能读 Kafka
bash 02_可执行代码/deploy/cluster/submit.sh lake      # 入湖：Kafka → HDFS
bash 02_可执行代码/deploy/cluster/submit.sh detect    # 规则检测 → 告警

# 模型+加权融合检测（先在 VM1 用 21_train_models.py 训练出 bundle，见该文件头）
MODEL_BUNDLE=~/models/model_bundle.joblib bash 02_可执行代码/deploy/cluster/submit.sh detect-models

# 3. 告警入库（在能连到 VM1:3306 的机器上）
python 02_可执行代码/deploy/scripts/alerts_to_mysql.py --mysql 192.168.1.11
```

单机 / 无集群时改用 WSL 或 Docker Desktop 方案：

```powershell
cd 02_可执行代码\deploy; Copy-Item .env.example .env
pwsh -File .\scripts\01-up.ps1
pwsh -File .\scripts\05-smoke.ps1
```

完整步骤：**三节点集群**见 [三节点集群部署手册](../_archive/2027年毕设-论文/99_归档/2026-12-25_docs_Markdown原件/05-三节点集群部署手册.md)；单机 WSL/Docker 见 [部署搭建手册](../_archive/2027年毕设-论文/99_归档/2026-12-25_docs_Markdown原件/03-部署搭建手册.md)。

## 两个网页

| 文件 | 内容 | 用途 |
|---|---|---|
| [web/index.html](02_可执行代码/web/index.html) | 系统运行界面：态势总览 / 数据流水线 / 告警中心 / 攻击链溯源 / 溯源地图 / CIC 数据基准 / 实验对比 | 第 6 章系统展示 |
| [web/architecture.html](02_可执行代码/web/architecture.html) | 系统搭建可视化：架构分层 / 部署拓扑 / 端到端数据流 / 搭建路线 / 技术栈 | 第 3 章总体设计 |
| [web/live.html](02_可执行代码/web/live.html) | **实时大屏**：实时总览（总流量）/ 数据流水线 / 告警中心 / 攻击链溯源 / 溯源地图（缩放）/ CIC 数据基准 / 实验对比；不加载 sim.js | 可执行系统展示（一键启动） |

三套主题（暗夜 / 明亮 / 纸感）可在页面右上角切换，`?theme=paper` 适合直接截图进论文。
双击打开即可，不依赖服务器和网络。
自检：地址后加 `?selftest=1`（运行界面 47 条断言，架构图 32 条断言）。
截图在 `02_可执行代码/web/screenshots/`，说明见 [web/README.md](02_可执行代码/web/README.md) 与 [web/README-architecture.md](02_可执行代码/web/README-architecture.md)。

### 实时大屏（一键启动）

2026-12-25 新增实时大屏 **`02_可执行代码/web/live.html`**：3 秒轮询 node1 的只读 API，展示 MySQL 的告警/攻击链/真值、Kafka 总流量和你下载的 CICIDS2017 全量聚合；7 个视图：实时总览（总流量）、数据流水线、告警中心、攻击链溯源、溯源地图（滚轮缩放/拖拽/比例尺/本机 IP 定位）、CIC 数据基准、实验对比（本轮 lake 快照离线复算）。不加载 `sim.js`、没有前端随机数。

```powershell
# 在仓库根目录双击 start_live_dashboard.bat（等价命令）
powershell -NoProfile -ExecutionPolicy Bypass -File 02_可执行代码\deploy\scripts\start_live_dashboard.ps1
```

脚本会自动确保 node1 API / Spark 流作业 / 常驻告警入库 / 链刷新 / 宿主机靶站与 nginx / 采集器 / 静态服务器 / 自动演示流量，并打开 `http://127.0.0.1:8765/live.html?theme=dark`。细节、数据口径与边界见 [web/README-live.md](02_可执行代码/web/README-live.md)。

## 组件与端口

| 端口 | 组件 |
|---|---|
| 8080 | nginx（靶站入口） |
| 8000 | Flask 靶站 |
| 9092 | Kafka |
| 3306 | MySQL（db=logdet） |
| 9000 | Kafka UI（仅 compose） |
| 8001 | FastAPI 后端（待实现） |
| 5173 | Vite 前端（待实现） |

## 已实现 / 待实现

- [x] 靶站（登录、越权 IDOR、后台鉴权、可扫描路径）
- [x] 日志采集（Filebeat 与轻量 tailer 两种）
- [x] 解析与归一（compat Apache/nginx，URL 模板化，时区无关时间解析）
- [x] 入湖作业、规则基线检测（6 条 E0 规则 + R_BRUTE_SUCCESS / R_IDOR 两条链阶段规则 + 窗口基线）
- [x] 告警入库消费者、真值生成器、日志回放器
- [x] OCSVM / IsolationForest 训练与流式打分（`21_train_models.py` / `22_detect_models.py`）
- [x] 双引擎加权融合与收敛实验（`40_offline_experiment.py`；合成冒烟结果见 `02_可执行代码/experiments/smoke_20261225/README.md`）
- [x] 会话状态机与攻击链重建（`chain_core.py` / `30_chain.py`，含 R_BRUTE_SUCCESS / R_IDOR 阶段规则）
- [x] 分级抑制策略与前端四视图（当前为交互原型，见 `02_可执行代码/web/`）
- [ ] 原型接后端真实接口（前端读 MySQL，替换 sim.js）—— 2026-12-25 按用户要求保持 sim.js 模拟样式，本轮不做
