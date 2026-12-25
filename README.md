# My-study

> 本科课程上机实验与自我学习代码仓库：C/C++、Python 数据分析、机器学习、深度学习、机器视觉、Spark 与 Hadoop、Java、R、SQL、密码学、LeetCode。
>
> 按「**开发语言 → 课程 / 项目**」组织 · 作者：惠军凯 · GitHub：[@yiqi-jing](https://github.com/yiqi-jing)

## 仓库速览

- 主分支 `main`，远端 `origin`；最近一次结构整理：2026-12-25
- 约 **1.14 万个文件 / 418 MB**，最大单文件 **44.9 MB**（MNIST 训练集）
- 主要语言：Python、C / C++、Java、R、SQL、HTML / JavaScript、ArkTS
- 仓库入口：按 `01-C语言` → `09-工具与环境` 的编号目录浏览；
  `assets` 存数据 / 模型 / 图片；
  `docs` 放环境、Git 与迁移说明

## 课程地图

| 课程 / 主题 | 目录 | 内容 |
|---|---|---|
| C 语言基础 | [`01-C语言`](<01-C语言>) | Windows / Linux 下的 C 练习，以及 [LeetCode](<01-C语言/03-LeetCode>) C 题解（按题号命名） |
| 数据结构（408） | [`02-数据结构与算法/01-408-数据结构`](<02-数据结构与算法/01-408-数据结构>) | 链表、栈、队列、树、并查集、快速排序等 C/C++ 实验，按日期归档 |
| 数据采集与预处理 | [`03-Python/01-数据采集与预处理`](<03-Python/01-数据采集与预处理>) | 爬虫（Scrapy / Selenium）、数据清洗、分箱、文本预处理实验 |
| Python 数据可视化 | [`03-Python/02-数据可视化`](<03-Python/02-数据可视化>) | NumPy / Pandas / Matplotlib / Pyecharts / 文本分析实验，含「中国经济发展数据分析与可视化」课程设计 |
| 机器学习 | [`03-Python/03-机器学习`](<03-Python/03-机器学习>) | KNN、决策树、SVM、回归、集成学习；No6 是 LFW 人脸分类（CPU / GPU / NPU） |
| 深度学习 | [`03-Python/04-深度学习`](<03-Python/04-深度学习>) | PyTorch CNN 手写数字识别、迁移学习、OpenVINO NPU、GAN（按日期归档） |
| 机器视觉 | [`03-Python/05-机器视觉`](<03-Python/05-机器视觉>) | OpenCV 图像处理、相机标定、图像拼接、边缘检测、Harris 角点；car_number 车牌识别 |
| Spark 大数据 | [`03-Python/06-Spark大数据`](<03-Python/06-Spark大数据>) | Spark SQL 笔记 + 两个完整项目（见下）+ 课程 PPT |
| Hadoop 大数据（Java） | [`04-Java/02-Hadoop实训`](<04-Java/02-Hadoop实训>) | 《Hadoop 大数据技术》实训（Java / Maven 工程）：HDFS 数据管理 → MapReduce 数据清洗 → Hive 电商数据分析 → FineBI 可视化（附实训报告与 SQL） |
| 消费者调研（24 级） | [`03-Python/08-消费者调研24级`](<03-Python/08-消费者调研24级>) | 草本洗发水问卷清洗、情感分析、回归 / 决策树 / 朴素贝叶斯建模 |
| Java 基础 | [`04-Java/01-Java基础/hello`](<04-Java/01-Java基础/hello>) | Java 入门项目（`src` / `bin`） |
| R 语言 | [`05-R语言`](<05-R语言>) | 按日期归档的课堂练习、作业、课堂笔记与期末复习 |
| SQL | [`06-SQL`](<06-SQL>) | 日志恢复测试脚本 |
| Web 前端 | [`07-Web前端`](<07-Web前端>) | HTML 练习页面 |
| 密码学 | [`08-密码学`](<08-密码学>) | 408 密码学（AES / AES-GCM 的 C 实现）；cryptoframework-demo 多语言加解密示例 |
| 工具与环境 | [`09-工具与环境`](<09-工具与环境>) | 国内镜像源地址、MySQL 安装脚本 |

## 独立项目

| 项目 | 目录 | 说明 |
|---|---|---|
| 2027 届本科毕业设计：面向 Web 访问日志的双引擎异常检测与攻击链溯源系统 | [`2027年毕设-论文`](<2027年毕设-论文>) | 独立顶层目录，不归入任何语言 / 课程分类；含报告、代码、数据与部署文档 |

## 值得先看的项目

- **在线教育学生学习情况分析系统** — `Online_Edu_Spark`：Kafka → Structured Streaming → Spark MLlib ALS 推荐 → Spark SQL / Hive → MySQL → Flask + ECharts 大屏，含结课报告与运行手册。
- **广西文旅景区客流实时监控大屏** — `GuangXI`：Kafka + Spark + Hive / MySQL 的实时客流统计与告警大屏，含操作 / 答辩手册。
- **中国经济发展数据分析与可视化** — `03-Python/02-数据可视化/23490329 惠军凯 实训（最新）`：基于国家统计局年度数据，统计 + 机器学习 + 10 张图表 + 报告。
- **草本洗发水消费者调研** — `03-Python/08-消费者调研24级`：问卷数据清洗 → 情感分析 → 三套模型对比。
- **加密解密示例程序** — `08-密码学/02-cryptoframework-demo`：Python / Java / JavaScript / ArkTS 四语言的 AES、RSA、SM2/SM3/SM4/SM9 等示例。
- **Hadoop 电商数据清洗与分析** — `04-Java/02-Hadoop实训`：HDFS 原始数据管理 → MapReduce 数据清洗（DataCleaning）→ Hive `E_commerce` 11 张分析表 → FineBI 大屏，附原始实训报告与 SQL（环境检查见 docs）。
- **LeetCode C 题解** — `01-C语言/03-LeetCode`：带 `@lc` 头，可直接在 VS Code 力扣扩展里 Test / Submit。

## 数据与资源

| 路径 | 内容 | 大小 |
|---|---|---:|
| `assets/datasets/MNIST` | MNIST 原始数据（训练 / 测试集） | 63.5 MB |
| `assets/datasets/lfw/lfw_funneled` | sklearn LFW 人脸图像数据集 | 180.3 MB |
| `assets/models/gan-mnist` | GAN 训练权重、ONNX / OpenVINO 模型 | 25.1 MB |
| `assets/images/gan-mnist` | GAN 生成样本、损失曲线、NPU 结果图 | 0.2 MB |

- 数据、模型、生成图集中放在 `assets`，不散落在代码目录。
- 课程脚本用 `Path(__file__)` 定位这些资源，不依赖 `F:\My-study` 绝对路径。
- 大文件不要直接提交：`scripts/check_repo_size.py` + `.githooks/pre-commit` + GitHub Actions 会在 50 MB 警告、100 MB 拒绝。

## 快速开始

```bash
git clone ssh://git@ssh.github.com:443/yiqi-jing/My-study.git
cd My-study
```

在 VS Code 里打开仓库根目录即可；推荐扩展、跨 Windows/Linux 配置见 [docs/环境配置.md](docs/环境配置.md) 与 [docs/VS Code扩展整理.md](<docs/VS Code扩展整理.md>)。

- Python：工作区 `.venv`（不进 Git），用 `.venv\Scripts\python` 或 `.venv/bin/python` 运行；依赖按脚本 `import` 安装。
- C/C++：`.vscode/tasks.json` 的「C/C++: 编译当前文件」+ `launch.json` 的 GDB 调试。
- Java：JDK 8 起（当前 `JAVA_HOME=F:\Java_JDK`）；R：R 4.6.0；Spark：`pyspark` + Java。
- LeetCode：`leetcode.workspaceFolder` 指向 `01-C语言/03-LeetCode`，文件名模板 `${id}.${name}.${ext}`。

## 文档索引

| 文档 | 说明 |
|---|---|
| [docs/环境配置.md](docs/环境配置.md) | Windows / Linux 工具路径、VS Code 配置、LeetCode 保存路径 |
| [docs/Git与仓库维护.md](docs/Git与仓库维护.md) | 分支 / 远端、SSH 443、容量守门、拉取推送排障 |
| [docs/VS Code扩展整理.md](<docs/VS Code扩展整理.md>) | 27 个保留扩展、已卸载的低频扩展、推荐清单 |
| [docs/Hadoop运行环境检查.md](docs/Hadoop运行环境检查.md) | Hadoop 实训的 VM 集群状态、宿主机 Maven/JDK/HDFS 验证 |
| [docs/目录迁移对照.md](docs/目录迁移对照.md) | 旧目录 → 新目录的完整对照与清理记录 |
| [docs/README.md](docs/README.md) | 文档总索引 |

## 已知事项

- 04-Java/02-Hadoop实训 依赖 VM 集群 node1–node3（HDFS:9000、Hive:10000）；原 `retail_data.csv` 未随目录提供，现 HDFS 已建 `/user/retail/raw_data`、`/user/retail/analysis`。宿主环境：JDK 8 + Maven 3.9.16，详见 docs。

- `03-Python/05-机器视觉/No3/棋盘识别矫正.py` 需要的 `data/distort_images/*.bmp` 在仓库里缺失，只有标定结果图。
- Java 目前是 JDK 8；RSA / GAN / OpenVINO 相关代码依赖本机 GPU / NPU 与驱动。
- Git 历史没有重写；`.git` 历史约 588 MB，当前工作树约 418 MB，浅克隆更省流量。
