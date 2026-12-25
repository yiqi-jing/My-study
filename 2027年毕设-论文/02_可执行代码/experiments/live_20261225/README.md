# live_20261225 · 本轮 lake 数据离线复算

这是 2026-12-25 18:00 左右对 data lake（`hdfs://node1:9000/app/logdet/demo_20261225/lake/events`）做的一次快照实验，供大屏“实验对比”页使用。**小样本演示，不是论文最终实验结果。**

## 输入与标签

- `live_events_export.jsonl`：Spark 导出的 lake events，2,716 条（access 2,234 / login 482），91.9 万字节
- `build_live_events.py`：把导出 events 转为 `40_offline_experiment.py` 的 sim 输入格式；只把攻击 truth 的 `RECON/BRUTE/AUTH/EXPLOIT` 按 `(src_ip, 分钟)` attach 到 access events（`NORMAL` 不当正样本）
- `live_events.json`：转换后的输入（924 条 access event 有攻击 stage）

## 运行

```powershell
F:\My-study\.venv\Scripts\python.exe 02_可执行代码\experiments\live_20261225\build_live_events.py `
  --events 02_可执行代码\experiments\live_20261225\live_events_export.jsonl `
  --out 02_可执行代码\experiments\live_20261225\live_events.json
F:\My-study\.venv\Scripts\python.exe 02_可执行代码\spark_jobs\40_offline_experiment.py `
  --events 02_可执行代码\experiments\live_20261225\live_events.json `
  --outdir 02_可执行代码\experiments\live_20261225 `
  --version live-20261225 --seed 123 --split 0.5,0.25,0.25 `
  --note "本轮实时数据（lake events 2716 条）离线复算，仅用于演示，不是论文最终实验结果"
```

## 结果（test）

数据集：47 个 1 分钟窗口，20 个正样本；时间切分 train 18 / val 17 / test 12；test 正样本 4。

| 配置 | 告警量 | TP | FP | FN | 精确率 | 召回率 | F1 | AUC |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| E0 规则 | 7 | 4 | 3 | 0 | .571 | 1.000 | .727 | .813 |
| E1 OCSVM | 9 | 4 | 5 | 0 | .444 | 1.000 | .615 | .813 |
| E2 IForest | 4 | 4 | 0 | 0 | 1.000 | 1.000 | 1.000 | 1.000 |
| E3 并集 | 12 | 4 | 8 | 0 | .333 | 1.000 | .500 | — |
| E4 加权 | 4 | 4 | 0 | 0 | 1.000 | 1.000 | 1.000 | 1.000 |

- best single by validation F1：E2_iforest；E4 与它告警量同为 4 → ARR 0.0%，未达 40% 目标。
- 本轮数据只跑离线复算，**没有写回 MySQL alert 表**；在线告警仍是规则引擎。
- 阈值/权重：ocsvm .05、iforest .25、union .05、fused .65；w1 .05、w2 .95。

## 文件

- `offline_result.json`：40 的完整输出 → 复制到 `web/assets/live-exp-result.json`
- `chains.json` / `chain_alerts.json` / `test_windows.json`：40 的附属输出
- `live_events_export.jsonl` / `live_events.json`：输入快照
- `build_live_events.py`：可复现的转换脚本

> 这个快照的 47 窗口/12 测试窗口样本很小，指标方差大；只能说明本轮链路能跑通评估，不能当论文的最终实验结论。
