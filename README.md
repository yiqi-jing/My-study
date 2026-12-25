# My-study · 学习与课程仓库

个人学习资料与课程代码的统一仓库。按**开发语言 → 课程 / 项目**组织，配套 Windows 与 Linux 都能工作的 VS Code 配置。

- 维护者：yiqi-jing
- 最近整理：2026-12-25
- 分支：`main`（跟踪 `origin/main`）
- 体量：约 **11,420** 个跟踪文件 / **417.6 MB**
- 最大单文件：**44.9 MB**（`assets/datasets/MNIST/raw/train-images-idx3-ubyte`）

## 目录总览

```text
My-study/
├── 01-C语言/                 C 语言练习与 LeetCode
├── 02-数据结构与算法/         408 数据结构实验
├── 03-Python/                 数据采集、数据可视化、ML、DL、机器视觉、Spark、调研项目
├── 04-Java/                   Java 基础
├── 05-R语言/                  R 语言课堂练习与笔记
├── 06-SQL/                    SQL 练习
├── 07-Web前端/                HTML 练习
├── 08-密码学/                 408 密码学、cryptoframework-demo
├── 09-工具与环境/             镜像源、环境安装脚本
├── assets/                    dataset / model / image 统一存放
├── docs/                      环境、Git、迁移文档
├── scripts/                   仓库检查脚本
├── .vscode/                   跨平台 VS Code 配置
├── .githooks/                 pre-commit 体积检查
├── .github/workflows/         GitHub Actions 体积检查
├── README.md
├── .gitignore
└── .gitattributes
```

## 课程与语言索引

| 目录 | 课程 / 内容 | 主要技术 |
|---|---|---|
| `01-C语言/01-C_Windows` | C 基础练习（Windows） | C / GCC |
| `01-C语言/02-C_Linux` | C 基础练习（Linux） | C / GCC |
| `01-C语言/03-LeetCode` | LeetCode C 题解（当前 20. 有效的括号） | C |
| `02-数据结构与算法/01-408-数据结构` | 链表、栈、队列、树、并查集、排序等 408 实验 | C / C++ |
| `03-Python/01-数据采集与预处理` | 爬虫、数据采集、清洗与预处理实验 | Python, Scrapy, Selenium, pandas |
| `03-Python/02-数据可视化` | NumPy / Pandas / Matplotlib / Pyecharts / 文本分析 | Python |
| `03-Python/03-机器学习` | KNN、决策树、SVM、回归等实验与 LFW 人脸分类 | scikit-learn, PyTorch |
| `03-Python/04-深度学习` | CNN / MNIST / OpenVINO NPU / GAN | PyTorch, OpenVINO |
| `03-Python/05-机器视觉` | 图像处理、棋盘相机标定、拼接、边缘检测、车牌识别 | OpenCV |
| `03-Python/06-Spark大数据` | Spark / Spark SQL / Hive / MySQL 综合项目 | PySpark, SQL |
| `03-Python/07-Python自学` | Python 小练习（含火箭轨迹等） | Python |
| `03-Python/08-消费者调研24级` | 草本洗发水消费者问卷、情感分析、回归/决策树/朴素贝叶斯 | pandas, scikit-learn |
| `04-Java/01-Java基础/hello` | Java 入门练习 | Java |
| `05-R语言` | 按日期整理的 R 课堂练习、作业与课堂笔记 | R |
| `06-SQL` | SQL 练习（日志恢复测试） | SQL |
| `07-Web前端` | HTML 页面练习 | HTML |
| `08-密码学/01-408-密码学` | AES、AES-GCM 实现 | C |
| `08-密码学/02-cryptoframework-demo` | 多语言加解密示例 | Java, JavaScript, Python, ArkTS |
| `09-工具与环境` | 国内镜像源、MySQL 安装脚本 | PowerShell |

### 两个 Spark 项目

- `03-Python/06-Spark大数据/大数据2303 23490329 惠军凯/Online_Edu_Spark`：在线教育学生学习情况分析系统（包含结课报告）。
- `03-Python/06-Spark大数据/GuangXI`：广西文旅景区客流实时统计项目。

### assets 资源区

| 路径 | 内容 | 大小 |
|---|---|---:|
| `assets/datasets/MNIST` | MNIST 原始数据（4 对 .gz + 解压文件） | 63.5 MB |
| `assets/datasets/lfw/lfw_funneled` | sklearn LFW 人脸数据（9970 个文件） | 180.3 MB |
| `assets/models/gan-mnist` | GAN 训练权重、ONNX/OpenVINO 模型 | 25.1 MB |
| `assets/images/gan-mnist` | GAN 生成的样本与损失曲线 | 0.2 MB |

脚本已改为用 `Path(__file__)` 指向这些位置，不再依赖 `F:\My-study` 绝对路径。

## 快速开始

### 1. 克隆并打开

```bash
git clone ssh://git@ssh.github.com:443/yiqi-jing/My-study.git
cd My-study
code .   # Linux；Windows 可用 "code-insiders ."
```

VS Code 打开**仓库根目录**即可；`.vscode/extensions.json` 会推荐需要的扩展。

### 2. Python 环境

`.venv` 不进 Git（见 `.gitignore`）。首次克隆后重新创建：

```powershell
# Windows PowerShell
py -3 -m venv .venv
.\.venv\Scripts\python -m pip install -U pip
.\.venv\Scripts\python -m pip install numpy pandas matplotlib seaborn scikit-learn jupyter
```

```bash
# Linux
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -U pip
```

具体作业用到的包（torch、opencv-python、openvino、pyspark 等）按对应脚本的 import 安装即可，仓库未固定 requirements 版本。

### 3. 其他语言

| 语言 | 依赖 |
|---|---|
| C / C++ | Windows：WinLibs GCC 16.1；Linux：`build-essential`（gcc/g++/gdb） |
| Java | JDK 8 起；当前机器 `JAVA_HOME=F:\Java_JDK`（JavaSE-1.8） |
| R | R 4.6.0，另需 `jsonlite`、`languageserver` 两个 R 包 |
| CMake | CMake 4.3.2（可用 WinLibs 自带或 Linux 包管理器） |
| Spark | Python 的 pyspark + Java；集群相关课程代码原样保留 |

更细的 Windows / Linux 设置见 [docs/环境配置.md](docs/环境配置.md)。

## 用 VS Code 开发

- `.vscode/c_cpp_properties.json` 有 **Win32 / Linux 两套配置**，C/C++ 扩展会按操作系统自动选。
- `.vscode/tasks.json` 的 `C/C++: 编译当前文件` 用 `windows` / `linux` 覆盖块：Windows 用 WinLibs g++，Linux 用系统 g++。
- `.vscode/launch.json` 的 GDB 调试同样分 Windows / Linux。
- 终端默认 profile 分开设置：Windows = PowerShell，Linux = bash。
- 机器专属路径（Java JDK、R、CMake、额外 PATH）放在**用户级** settings，不进仓库；见 docs 说明。
- 推荐扩展见 `.vscode/extensions.json`；扩展取舍（核心/可选/已清冗余）见 [docs/VS Code扩展整理.md](docs/VS%20Code扩展整理.md)；根目录 `.vscode` 已取代旧的子目录 Windows-only 配置。

### 编码和换行

- 默认文件编码 UTF-8（不再全局带 BOM；Java 等语言更安全）。
- `.gitattributes` 用 `text=auto eol=lf` 统一文本换行；二进制/图片/Office 文件标记为 `binary`。
- 已有课程文件中历史 CRLF 会在下一次 checkout 由 Git 规范化，无需手工处理。

## Git / GitHub

当前 `origin` 已切到 **GitHub SSH 443**（国内网络下比 22 端口更稳）：

```text
ssh://git@ssh.github.com:443/yiqi-jing/My-study.git
```

日常流程：

```bash
git pull --ff-only                 # 拉取
git status --short                 # 看改动
git add -A                         # 暂存
git commit -m "feat: ..."          # 提交
git push                           # 上传
```

也可以在 VS Code 左侧“源代码管理”里用提交 / 同步按钮。

**容量守门（双保险）**

- `.githooks/pre-commit`：提交前检查暂存文件（>50 MB 警告，≥100 MB 拒绝）。
- `.github/workflows/repo-size-check.yml`：push / PR 时在 GitHub Actions 再检查一遍。
- 手动：`python scripts/check_repo_size.py` 或 `python scripts/check_repo_size.py --staged`。
- 启用本地 hook：`git config core.hooksPath .githooks`（当前仓库已设置）。

> GitHub 硬限制单文件 100 MB，超过 50 MB 会警告，仓库建议保持 1 GB 以下。
> 新增数据请放 `assets/datasets/`、模型放 `assets/models/`、图片放 `assets/images/`，超大文件改用 Git LFS。
> 当前仓库最大文件 44.9 MB，未触发 50 MB 警告。

更完整的网络排障与提交约定见 [docs/Git与仓库维护.md](docs/Git与仓库维护.md)。

## 整理记录

本次整理（2026-12-25）：

- 顶层从 20 多个混合命名文件夹整理为 **语言 → 课程** 的编号目录；
- 数据、模型、生成图统一到 `assets/`；
- 删除 16 个缓存目录（`__pycache__`、`.metals` 等）、27 个编译产物、重复嵌套副本和重复 Spark 副本，约 **24.7 MB**；
- 删除 3 个失效的局部 `.vscode`（Windows 专用）并重写根配置为 Windows/Linux 双平台；
- 将 20+ 处 `F:\My-study` 绝对路径改为 `Path(__file__)` 相对定位；
- 修复 `crypto_demo.py` 的 `uufrom` 拼写、`gan_mnist_amd.py` 的双 BOM，删掉空 stub；
- 新增 `.gitignore`、`.gitattributes`、体积检查、pre-commit、workflow、README、docs。

完整目录迁移表见 [docs/目录迁移对照.md](docs/目录迁移对照.md)。

## 已知限制

- `03-Python/05-机器视觉/No3/棋盘识别矫正.py` 读取的 `data/distort_images/*.bmp` 在整理前就不存在（仓库只有 `camera_calibration_results/`），需要自己补原图。
- Java 目前只有 JDK 8；如果要写 Java 17/21 语法需要另装 JDK 并在本机用户设置里加 `java.configuration.runtimes`。
- RSA/GAN/OpenVINO 等代码依赖本机硬件（NPU/GPU）与驱动，换机器未必可直接跑。
- Git 历史没有重写：`.git` 历史包仍有约 490 MB（当前工作树 417.6 MB）。更推荐浅克隆（`git clone --depth 1`）来减少下载。
