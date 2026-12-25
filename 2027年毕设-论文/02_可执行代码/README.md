# 可执行代码目录

> 这里是毕设的**可执行代码、配置和运行入口**，不是报告文件。
> 报告与论文在 [`../01_报告与文档/`](../01_报告与文档/README.md)，原始数据在 [`../03_数据/`](../03_数据/README.md)。

以下命令默认当前目录为工作区根 `F:\My-study\2027年毕设-论文`。

## 目录结构

| 目录 | 是什么 | 入口 / 关键文件 |
|---|---|---|
| `deploy/` | 部署配置、目标靶站、采集器与测试脚本 | `cluster/preflight.sh`、`cluster/submit.sh`、`scripts/`、`site/app.py`、`docker-compose.yml` |
| `spark_jobs/` | Spark Structured Streaming 作业 | `common.py`、`00_smoke.py`、`10_to_lake.py`、`20_detect_rules.py` |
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

## 路径说明

2026-12-24 目录重排后，旧根路径 `deploy/`、`spark_jobs/`、`web/` 已整体移入 `02_可执行代码/`，它们之间的相对关系保持不变。
文档中的普通路径和代码里的路径已同步更新；旧→新对照见 [`../../_archive/2027年毕设-论文/99_归档/2026-12-25_docs_Markdown原件/11-工作区目录整理记录-20261224.md`](../../_archive/2027年毕设-论文/99_归档/2026-12-25_docs_Markdown原件/11-工作区目录整理记录-20261224.md)。

`deploy/scripts/start_all.sh` 与 `demo_attack.sh` 的 `PROJ` 默认值现在指向 `/mnt/f/My-study/2027年毕设-论文/02_可执行代码`，脚本内部的 `$PROJ/deploy/...` 与 `$PROJ/spark_jobs/...` 均按此工作。
