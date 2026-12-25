# VS Code 扩展整理（2026-12-25）

环境：VS Code Insiders 1.138.0-insider，工作区 `F:\My-study`。

## 结论

- 整理前：有效扩展 **40** 个 + 5 个未被索引的旧版本目录；扩展目录 **1113 MB**。
- 清理后：有效扩展 **39** 个，扩展目录 **917.1 MB**（释放约 **195.9 MB**）。
- 没有卸载任何“低频但可能课程还会用”的扩展；只清确定冗余。

## 已清理的冗余

### 升级残留的旧版本目录（5 个，191.3 MB）

这些目录不在 `extensions.json` 里，VS Code CLI 也不列出，属于升级/卸载后的垃圾：

| 目录 | 原扩展 | 旧版本 | 大小 |
|---|---|---:|---:|
| `.3e0e89b7-…` | CMake Tools | 1.26.3 | 9.0 MB |
| `.5dd16a45-…` | Python | 2026.7.2026082601 | 27.2 MB |
| `.c4607280-…` | Language Support for Java | 1.55.0 | 102.3 MB |
| `.eac4f3f5-…` | Pylance | 2026.3.100 | 31.2 MB |
| `eamodio.gitlens-2026.12.230408` | GitLens | 2026.12.230408 | 21.6 MB |

当前有效版本分别是 CMake Tools 1.26.9、Python 2026.14.0、Java 1.59.0、Pylance 2026.4.101、GitLens 2026.12.240408。

### 已卸载：`ms-edgedevtools.vscode-edge-devtools` 2.1.14（4.6 MB）

- 和浏览器自带的 DevTools 功能重叠，仓库只有静态 HTML 页面；
- 每次启动都被 `onStartupFinished` 激活，日志里出现过
  `Activating extension ... failed: TypeError: Cannot read properties of undefined (reading 'uri')`；
- 已用 `code-insiders --uninstall-extension ms-edgedevtools.vscode-edge-devtools` 卸载，
  并删掉 CLI 留下的 4.6 MB 目录。
- 以后真要做浏览器网页调试时，可在扩展商店重新安装。

## 核心保留（和仓库内容直接对应）

| 扩展 | 为什么保留 |
|---|---|
| `ms-python.python`、`ms-python.vscode-pylance`、`ms-python.debugpy`、`ms-python.vscode-python-envs` | Python 主力；`.venv` 自动选择、Pylance 提示、调试 |
| `ms-toolsai.jupyter`、`jupyter-keymap`、`jupyter-renderers` | 仓库有 23 个 `.ipynb` |
| `ms-vscode.cpptools`、`cpptools-themes`、`cpp-devtools`、`cpptools-extension-pack` | C/C++ 核心；c 文件几十个，需要 IntelliSense/调试 |
| `redhat.java`、`vscjava.vscode-java-pack`、`java-debug`、`java-test`、`java-dependency` | 4 个 `.java`，已验证 Java: Ready 与 javac 编译 |
| `reditorsupport.r`、`reditorsupport.r-syntax` | 52 个 R 脚本 |
| `leetcode.vscode-leetcode` | 力扣测试/提交工作流 |
| `ms-ceintl.vscode-language-pack-zh-hans` | 中文界面 |
| `eamodio.gitlens`、`github.vscode-pull-request-github` | Git 历史/Blame 与 GitHub PR |
| `ms-vscode-remote.remote-ssh`、`remote-ssh-edit`、`ms-vscode.remote-explorer` | 远端 SSH 配置里有 11 台主机 |
| `huawei-developer.arkts-language-client` | `08-密码学/02-cryptoframework-demo/arkts/CryptoDemo.ets` |
| `mechatroner.rainbow-csv` | 46 个 CSV |
| `cweijan.vscode-database-client2`、`cweijan.dbclient-jdbc` | 5 个 SQL 文件 + MySQL 环境 |
| `dbaeumer.vscode-eslint` | 有 8 个 JS 文件（无 ESLint 配置，见“可选”） |

## 可选 / 低频（建议保留，不用时可在扩展面板“禁用（工作区）”）

| 扩展 | 依据 |
|---|---|
| `ms-vscode.cmake-tools` | 当前仓库没有 CMakeLists.txt（是 C++ 扩展包自带的） |
| `vscjava.vscode-maven`、`vscjava.vscode-gradle` | 没有 `pom.xml` / `build.gradle` |
| `ms-azuretools.vscode-containers` | 没有 Dockerfile / docker-compose；Docker 未在用 |
| `ms-toolsai.vscode-jupyter-cell-tags`、`jupyter-slideshow` | Jupyter 的 niche 功能，课程基本用不到 |
| `josephtbradley.hive-sql` | 没有 .hql；SQL 主要是 Hive 语法但 5 个 .sql 已够用 |
| `christian-kohler.npm-intellisense` | 只有 1 个很小的 JS 包 |
| `dotjoshjohnson.xml` | 仓库只有 1 个 XML |
| `dbaeumer.vscode-eslint` | 有 JS，但仓库未配置 ESLint；需要时再配 |

> 这 9 组都是**可选**，不是明确冗余；很多是 `cpptools-extension-pack` / `java-pack` 的组成部分。
> 不要单独卸 pack 的子扩展，否则扩展包会提示缺件。若不用，直接用“禁用（工作区）”。

## 内置 / 不列入 CLI 扩展清单

- `github.copilot-chat` 是 VS Code 内置的 Copilot Chat（AI 助手），不在 40 个扩展里；
  账号已登录，可保留。若想省内存可在扩展面板禁用它（不是卸载问题）。
- Git、GitHub Authentication、Markdown、TypeScript 等也是 VS Code 内置，不算第三方扩展。
- 40→39 的计数只包含 `code-insiders --list-extensions` 能列出的扩展。

## 复查命令

```powershell
& 'D:\Program Files\Microsoft VS Code Insiders\bin\code-insiders.cmd' --list-extensions --show-versions
Get-ChildItem "$env:USERPROFILE\.vscode-insiders\extensions" -Directory |
  Sort-Object Name | Select-Object Name
```

若 `extensions.json` 条目数 < 目录数，多出来的就是未被索引的旧版本残留，可先确认版本再删。
