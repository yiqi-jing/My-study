# 可执行代码目录

> 这里是毕设的**可执行代码、配置和运行入口**，不是报告文件。
> 报告与论文在 [`../01_报告与文档/`](../01_报告与文档/README.md)，原始数据在 [`../03_数据/`](../03_数据/README.md)。

## 先看：按运行位置分类（2026-12-25）

> **全部文件只在宿主机本目录保留一份，不提前上传。** 你的环境里**靶机就是宿主机**（同一台机器，不另设 target1 / 192.168.88.160）；只有三节点集群需要用的部分以后复制到 VM。不要上传 `web/`、`deploy/host/` 或运行时 `deploy/data/`。
> 每个脚本/配置的文件头都加了 `运行位置：…` 注释，可直接搜索核对。

### 宿主机运行（不用上传）

| 位置 | 用途 | 入口 / 说明 |
|---|---|---|
| `web/index.html`、`web/architecture.html` | 可视化界面 | 宿主机浏览器直接打开（`web/assets`、`web/screenshots` 同目录） |
| `web/tools/build_cicids_dataset.py`、`web/tools/build_worldmap.py` | 生成网页快照 / 世界地图 | 宿主机 Python 运行 |
| `deploy/docker-compose.yml`、`deploy/.env.example` | 单机路线 B：Kafka、MySQL、site、nginx、Filebeat 全容器 | 宿主机 Docker Desktop |
| `deploy/scripts/01-up.ps1` ~ `05-smoke.ps1` | 路线 B 启停、自检、建主题、冒烟 | 宿主机 PowerShell |
| `deploy/scripts/start_all.sh`、`stop_all.sh`、`demo_attack.sh` | 单机路线 A（WSL 原生）启停 / 攻击演示 | 宿主机 WSL |
| `deploy/scripts/sim_attacks.py`、`replay.py`、`alerts_to_mysql.py`、`tail_to_kafka.py` | 攻击模拟、日志回放、告警入库、轻量采集 | 宿主机 Python（WSL 优先） |
| `deploy/host/` | 本机联调残留（nginx、venv、logs） | 宿主机自用，不上传 |

> 路线 B 的 `deploy/site/`、`deploy/nginx/nginx.conf`、`deploy/filebeat/filebeat.yml`、`deploy/mysql/init/01-schema.sql` 会由 Docker Compose 在宿主机容器里运行。

### 靶机运行（靶机 = 你的宿主机）

| 文件 | 用途 | 宿主机运行说明 |
|---|---|---|
| `deploy/site/app.py` | Flask 靶站（主） | 在宿主机 WSL 或 Docker 里运行，不用改业务逻辑 |
| `deploy/nginx/nginx.local.conf` | nginx 反向代理 | WSL 单机路线 A 配置（监听 8080，反代 `127.0.0.1:8000`） |
| `deploy/filebeat/filebeat.yml` | 主采集器 | Docker Desktop 路线 B 的 Filebeat 容器配置（compose 内输出到 `kafka:29092`） |
| `deploy/scripts/tail_to_kafka.py` | 无 Filebeat 时的备采集器 | WSL 路线 A 的轻量采集器（本机运行） |
| `deploy/scripts/sim_attacks.py` | 攻击流量 | 本机攻击源，`--target http://127.0.0.1:8080` |

> **靶机就是宿主机**：上表文件都在本机运行，不需要复制，也没有单独的 target1。

### 上传 VM 运行（三节点集群）

| 文件 / 目录 | 复制到 | 说明 |
|---|---|---|
| `deploy/cluster/preflight.sh` | node1、node2、node3 各一份 | 每台各跑一次 `bash preflight.sh --peers ...` |
| `deploy/cluster/submit.sh` | VM1 | Spark 提交助手（会调用 `spark-submit`） |
| `spark_jobs/`（全部 .py 模块与作业，含新 21/22/30） | VM1，与 `deploy/cluster/` 保持相对位置 | `submit.sh` 用 `../../spark_jobs` 找作业 |
| `deploy/mysql/init/01-schema.sql` | VM1 | 导入 MySQL 建表（9 张表） |

> **相对位置不能变**：上传到 VM1 后要保留 `02_可执行代码/deploy/cluster/submit.sh` 和 `02_可执行代码/spark_jobs/` 的兄弟关系（`submit.sh` 默认的 `JOBS_DIR` 是 `../../spark_jobs`）。
> `spark_jobs/` 在单机 WSL 的 local 模式下也直接在宿主机运行；只有上三节点集群时才需要上传 VM。

详细步骤见 [05-三节点集群部署手册](../../_archive/2027年毕设-论文/99_归档/2026-12-25_docs_Markdown原件/05-三节点集群部署手册.md) 与 [07-靶机与Web日志搭建流程](../../_archive/2027年毕设-论文/99_归档/2026-12-25_docs_Markdown原件/07-靶机与Web日志搭建流程.md)。

> 注：归档的 07 手册按“独立第 4 台 VM（192.168.88.160）”编写；你的实际**靶机 = 宿主机**，按本页分类即可，忽略其中单独 target1 的设定。

以下命令默认当前目录为工作区根 `F:\My-study\2027年毕设-论文`。

## 目录结构

| 目录 | 是什么 | 入口 / 关键文件 |
|---|---|---|
| `deploy/` | 部署配置、目标靶站、采集器与测试脚本 | `cluster/preflight.sh`、`cluster/submit.sh`、`scripts/`、`site/app.py`、`docker-compose.yml` |
| `spark_jobs/` | Spark Structured Streaming 作业 + 特征/模型/链核心 | `common.py`、`feature_engineering.py`、`model_core.py`、`chain_core.py`、`00/10/20/21/22/30/40` 等 `*.py` |
| `web/` | 离线交互演示页（HTML + JS，浏览器中运行） | `index.html`、`architecture.html`、`assets/`、`tools/` |

`deploy/` 的子目录：
- `cluster/`：三节点自检与 `spark-submit` 提交助手；
- `scripts/`：单机启动/停止脚本、模拟攻击、日志回放、采集、告警入库；
- `site/`：Flask 漏洞靶站；`nginx/`、`filebeat/`、`mysql/init/`：配置和建表 SQL；
- `data/`：运行时数据（已 `.gitignore`）；
- `host/`：本机联调留下的运行环境（`nginx-1.30.9/`、`venv/`、`logs/`），不是手写源码，不需要提交。

`web/` 的子目录：`assets/`（JS/CSS/生成好的 CIC 快照）、`screenshots/`（三套主题截图）、`tools/`（数据/地图生成脚本及 countries-110m.json）。

## 常用入口

```bash
# 三节点集群自检（每台各跑一遍）
bash 02_可执行代码/deploy/cluster/preflight.sh --peers vm2,vm3

# 提交 Spark 作业
bash 02_可执行代码/deploy/cluster/submit.sh smoke
bash 02_可执行代码/deploy/cluster/submit.sh lake
bash 02_可执行代码/deploy/cluster/submit.sh detect

# 单机 WSL：一键启动 / 攻击演示 / 停止
bash 02_可执行代码/deploy/scripts/start_all.sh
bash 02_可执行代码/deploy/scripts/demo_attack.sh
bash 02_可执行代码/deploy/scripts/stop_all.sh
```

```powershell
# Windows + Docker Desktop 单机方案
cd 02_可执行代码\deploy; Copy-Item .env.example .env
pwsh -File .\scripts\01-up.ps1
pwsh -File .\scripts\05-smoke.ps1
```

网页直接双击打开：`02_可执行代码/web/index.html`、`02_可执行代码/web/architecture.html`；地址后加 `?selftest=1` 可跑内置自检。

重新生成 CIC 数据基准快照：`python 02_可执行代码/web/tools/build_cicids_dataset.py`（读取 `03_数据/CICIDS2017`，写 `02_可执行代码/web/assets/cicids-data.js`）。

## 模型 / 融合 / 攻击链入口（2026-12-25 补全）

| 文件 | 作用 |
|---|---|
| `spark_jobs/feature_engineering.py` | 1 分钟窗口特征（8 维 `FEATURE_COLUMNS` + `n_sens`/`n_inj` 辅助计数），纯 Python 与 Spark 共口径 |
| `spark_jobs/model_core.py` | OCSVM（rbf, nu=.1）/ IsolationForest（200 树, contamination=.05）拟合、0–1 校准、joblib 存取 |
| `spark_jobs/chain_core.py` | 会话状态机：RECON→BRUTE→AUTH→EXPLOIT→PIVOT，gap_count>2 断链 |
| `spark_jobs/21_train_models.py` | Spark 批量训练：events parquet + truth JSONL → `model_bundle.joblib` + `model_meta.json` |
| `spark_jobs/22_detect_models.py` | 流式打分 + 加权融合：`engine=model` / `engine=fused`，写 alert-events / parquet / console |
| `spark_jobs/30_chain.py` | 告警 → 攻击链：本地 alerts JSON、Spark parquet、Kafka foreachBatch 三种入口 |
| `spark_jobs/40_offline_experiment.py` | 无 Spark 的 E0–E4 对照 + ARR + 链重建离线试跑 |
| `tests/test_core.py` | 核心单测（11 项：解析 / 窗口 / 规则阈值 / 模型序列化 / 状态机） |

口径：E0=规则、E1=OCSVM、E2=IForest、E3=规则∪模型、E4=`w1*c_rule + w2*s_model >= tau`。
`s_model = (ocsvm_score + iforest_score) / 2`，`c_rule = 0.8`；权重/阈值只在验证集选，测试集只报一次。
`20_detect_rules.py` 新增 `R_BRUTE_SUCCESS`（AUTH）与 `R_IDOR`（EXPLOIT）两条链阶段规则。

本轮合成试跑（**不是论文结果**）见 [合成试跑记录](experiments/smoke_20261225/README.md)。

## 路径说明

2026-12-24 目录重排后，旧根路径 `deploy/`、`spark_jobs/`、`web/` 已整体移入 `02_可执行代码/`，它们之间的相对关系保持不变。
文档中的普通路径和代码里的路径已同步更新；旧→新对照见 [`../../_archive/2027年毕设-论文/99_归档/2026-12-25_docs_Markdown原件/11-工作区目录整理记录-20261224.md`](../../_archive/2027年毕设-论文/99_归档/2026-12-25_docs_Markdown原件/11-工作区目录整理记录-20261224.md)。

`deploy/scripts/start_all.sh` 与 `demo_attack.sh` 的 `PROJ` 默认值现在指向 `/mnt/f/My-study/2027年毕设-论文/02_可执行代码`，脚本内部的 `$PROJ/deploy/...` 与 `$PROJ/spark_jobs/...` 均按此工作。
