# 数据集下载记录（2026-12-23）

开题报告里提到的三块数据：

1. **CICIDS2017** —— 已下载（8 个官方 flow-feature CSV，已解压）
2. **AIT-LDS v2.1** —— 已下载（Zenodo 官方记录，8 个 `*_no-pcaps.zip`）
3. **自建 Web 日志** —— 非现成数据集，等靶站搭好后自行产生

---

## 1. CICIDS2017

- 论文用途：流量侧基线与泛化对照（CICFlowMeter 流级统计特征，不含 URL/UA/状态码）。
- 官方页面：https://www.unb.ca/cic/datasets/ids-2017.html
- 下载来源（Kaggle 公共镜像）：https://www.kaggle.com/datasets/shadman1028/cicids2017-official-flow-feature-csv-files
  - Kaggle 页面标注许可：CC BY 4.0
  - 官方 UNB/CIC 下载页需要填表登记后才会给文件，故使用该镜像；文件名与官方 8 个官方 flow CSV 一致。
- 文件位置：`03_数据\CICIDS2017\`（8 个 CSV，已解压；原 Kaggle 压缩包与重复的 extracted 副本已清理）
- 网页聚合快照：`02_可执行代码/web/assets/cicids-data.js`（约 11 KB，由 `02_可执行代码/web/tools/build_cicids_dataset.py` 全量读取 8 个 CSV 生成；网页「CIC 数据基准」视图读取它，不直接加载 884 MB 原始 CSV）
- 合计：8 个 CSV，884,645,759 字节，**2,830,743 行（不含表头）、79 列**（最后一列为 Label）。

| 文件 | 行数（不含表头） |
|---|---:|
| Monday-WorkingHours.pcap_ISCX.csv | 529,918 |
| Tuesday-WorkingHours.pcap_ISCX.csv | 445,909 |
| Wednesday-workingHours.pcap_ISCX.csv | 692,703 |
| Thursday-WorkingHours-Morning-WebAttacks.pcap_ISCX.csv | 170,366 |
| Thursday-WorkingHours-Afternoon-Infilteration.pcap_ISCX.csv | 288,602 |
| Friday-WorkingHours-Morning.pcap_ISCX.csv | 191,033 |
| Friday-WorkingHours-Afternoon-PortScan.pcap_ISCX.csv | 286,467 |
| Friday-WorkingHours-Afternoon-DDos.pcap_ISCX.csv | 225,745 |
| **合计** | **2,830,743** |

## 2. AIT-LDS v2.1（AIT Log Data Set V2.1）

- Zenodo 记录：https://zenodo.org/records/19483937
- DOI：10.5281/zenodo.19483937
- 许可：CC BY-NC-SA 4.0；发布日期：2026-04-09
- 数据来源：https://zenodo.org/api/records/19483937
- 论文计划里用的是 **no-pcaps** 版本（`*_no-pcaps.zip`）——已全部下载 8 个；
  带完整 pcap 的版本约 137 GB，未下载。

| 文件 | 大小（字节） | MD5（与 Zenodo 元数据一致） |
|---|---:|---|
| fox_no-pcaps.zip | 688,586,900 | 27b09dd2876ec08ee99a9b53e8718c92 |
| harrison_no-pcaps.zip | 667,985,140 | 4e837053ce4c5496227e0a3b65048c1c |
| russellmitchell_no-pcaps.zip | 522,084,364 | abb43a46c70939ad9f98669e3510d2b7 |
| santos_no-pcaps.zip | 576,734,274 | cb484a2c55ea03c63c556f0531fe8367 |
| shaw_no-pcaps.zip | 1,319,137,852 | f890a1f52bc9f893b44254ad86118e39 |
| wardbeck_no-pcaps.zip | 818,462,147 | 14eeacd83571a83615c2cce1f6a6eacf |
| wheeler_no-pcaps.zip | 767,673,839 | 774a146275a22707ee78bcb4574aca23 |
| wilson_no-pcaps.zip | 1,083,526,183 | 98285593473dc05d0a6899f7cdefcd2d |
| **合计** | **6,444,190,699** | 全部 MD5 已校验通过 |

**未解压**：8 个压缩包解压后约 72.4 GB，当前 F: 盘剩余 69.9 GB，不够；先保留 zip。
如果要看内容，建议一次只解压一个（单个约 6.7–11.7 GB，fox 例约 9.5 GB）。

引用：Landauer M, Skopik F, Wurzenberger M, et al. Maintainable log datasets for evaluation
of intrusion detection systems[J]. IEEE Transactions on Dependable and Secure Computing,
2023, 20(4): 3278-3293.

## 3. 自建 Web 日志

不是现成数据集：需要部署靶机（就是宿主机；nginx + Flask），用正常流量 + 扫描/爆破/越权/注入脚本生成；
对应 `../../_archive/2027年毕设-论文/99_归档/2026-12-25_docs_Markdown原件/07-靶机与Web日志搭建流程.md`。待靶站搭好后再产出。
