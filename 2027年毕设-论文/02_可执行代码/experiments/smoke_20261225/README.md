# 合成试跑记录（2026-12-25）

> **仅为合成数据冒烟，不是论文实验结果。** 数据来自 `web/assets/sim.js` 的 `buildDay`
> （4 天、seeds 123–126，7636 个事件，其中 520 个带 stage 真值）。用来验证新补的
> 窗口特征 → 模型 → 融合 → 攻击链 → 指标 全链路能跑通，同时留作回归证据。
> 真实集群 / 真实日志的指标必须重新跑，不能引用本页数字。

## 数据集与切分

- `sim_events.json`：4 天合成事件（7460 access + 176 login），由 `sim.js buildDay` 固定种子导出；
- 1 分钟窗口 × 源 IP 共 **3476** 个窗口，其中 16 个正样本（access 窗口含 stage 真值）；
- 按 window_start 时间切分 **1738 / 869 / 869**（train / val / test）；
  正样本 **8 / 4 / 4**（训练集内正样本不参与训练，只用 val 选阈值/权重）；
- `spark_events.parquet`、`spark_truth.jsonl`：`make_spark_inputs.py` 生成的 Spark 输入
  （21_train_models.py 读入）；
- `models/model_bundle.joblib`、`models/model_meta.json`：`21_train_models.py` 用
  Spark 时间切分（1734/869/873）训练的 bundle，验证集 AUC：OCSVM 0.9822 / IForest 0.9948 / model_score 0.9864（修正 path_entropy 后重训）。

## 怎么复现

在 `F:\My-study\2027年毕设-论文` 下（用工作区 `.venv`，pyspark/sklearn 需要先装）：

```powershell
# 1) 纯 Python 离线冒烟（不需要 Spark/Kafka）
.venv\Scripts\python.exe 02_可执行代码\spark_jobs\40_offline_experiment.py `
  --events 02_可执行代码\experiments\smoke_20261225\sim_events.json `
  --outdir 02_可执行代码\experiments\smoke_20261225

# 2) Spark 训练（Windows 本地还需 HADOOP_HOME 指向带 winutils.exe/hadoop.dll 的目录）
.venv\Scripts\python.exe 02_可执行代码\spark_jobs\21_train_models.py `
  --events 02_可执行代码\experiments\smoke_20261225\spark_events.parquet `
  --groundtruth 02_可执行代码\experiments\smoke_20261225\spark_truth.jsonl `
  --outdir 02_可执行代码\experiments\smoke_20261225\models --version smoke-20261225

# 3) 用离线试跑的 alerts 再跑一遍链重建 CLI
.venv\Scripts\python.exe 02_可执行代码\spark_jobs\30_chain.py `
  --alerts 02_可执行代码\experiments\smoke_20261225\chain_alerts.json `
  --outdir 02_可执行代码\experiments\smoke_20261225\chain_cli_test

# 4) 单元测试（11 项：解析 / 在线特征 / 规则阈值 / 模型序列化 / 状态机）
.venv\Scripts\python.exe -m unittest discover -s 02_可执行代码\tests -v
```

## 离线验证集 / 测试集结果（窗口级）

固定：`c_rule=0.8`，`s_model=mean(calibrated_ocsvm, calibrated_iforest)`；
验证集选出：`w1=0.45, w2=0.55, tau=0.75`，`tau_ocsvm=0.65`，`tau_iforest=0.95`，`tau_union=0.95`。

| 配置 | 测试集告警 | 精确率 | 召回 | F1 | AUC |
|---|---:|---:|---:|---:|---:|
| E0 规则 | 76 | 0.053 | 1.000 | 0.100 | 0.9584 |
| E1 OCSVM | 19 | 0.158 | 0.750 | 0.261 | 0.9857 |
| E2 IForest | 25 | 0.160 | 1.000 | 0.276 | 0.9931 |
| E3 规则∪模型 | 85 | 0.047 | 1.000 | 0.090 | — |
| E4 加权融合 | 9 | 0.444 | 1.000 | 0.615 | 0.9983 |

- 验证集选出的最优单引擎：E2 IForest，test 25 条告警；E4 9 条 → **ARR=1−9/25=0.64**；
  召回差 0 pp（要求 ≤2pp）。这两个目标在本合成数据上过线，但测试集只有 **4 个正样本**，不能当论文结果。
- 链重建（test 段，state 按 IP 聚合，idle=1800s）：11 条链、3 条覆盖 ≥3 阶段、1 条断链；
  stage 计数 RECON 8 / BRUTE 4 / AUTH 3 / EXPLOIT 4 / PIVOT 0。
- 完整数值：`offline_result.json`；告警输入 `chain_alerts.json`；链详情 `chains.json`、`chain_summary.json`。

## 限制

- sim.js 的合成流量与攻击链是“同一台机器、单 IP”构造，不能代表真实分布；
- 验证/测试各 4 个正样本，指标方差大（阈值是在只有 4 个正样本的验证集上选的）；
- 真实场景需先 `10_to_lake.py` 写入 Parquet，再跑 `21_train_models.py` → `22_detect_models.py`；
- Web 继续使用现有 `web/assets/sim.js` 模拟样式，本轮不接后端真实接口（按 2026-12-25 要求）。

## Spark 与纯 Python 口径核对

`verify_parity.py` 用同一个 `spark_events.parquet` 跑了 3476 个窗口：

- `req_cnt / n404 / uniq_path / n_sens / n_inj / n4xx / n403 / post_ratio` 的 max_abs=0；
- `path_entropy` max_abs 5e-7，`avg_rt` 5e-7，`ua_len` 4.3e-4，`sens_ratio` 4.7e-7
  （最后三项差异来自纯 Python 端的小数四舍五入）；
- 22_detect_models 的 pandas UDF 打分 vs 直接 `model_core.score_matrix`：max_abs=0。

> 核对时发现并修了一个真正的 bug：Spark 端原先用 `collect_set(path_template)` 后算熵，
> 相当于把每个模板出现次数当成 1；已改成 `collect_list(path_template)`，
> `uniq_path` 用 `size(array_distinct(templates))`。20_detect_rules.py 的熵也同步修复。
