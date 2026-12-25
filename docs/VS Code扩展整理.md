# VS Code 扩展整理（2026-12-25）

环境：VS Code Insiders 1.138.0-insider，工作区 `F:\My-study`。
最终：**27 个有效扩展**，扩展目录 **814.0 MB**（最初 40 个 / 1113 MB，共减 299 MB）。

## 最终结果

- 第一轮：删掉 5 个升级残留的旧版本目录（191.3 MB），卸载并删掉 Edge DevTools（4.6 MB）。
- 第二轮（用户要求“低频全部卸载”）：卸载 10 个低频扩展 → 39 → 29；
  同时发现 CLI 卸载 meta 扩展包会连带卸载包内扩展，于是重新装回 7 个核心扩展，
  并卸掉 2 个已失去意义的 meta 包。最终 **27** 个。
- 所有磁盘上未被 `extensions.json` 索引的目录（卸载残留）都已删除，目录数 = 有效扩展数 = 27。
- [.vscode/extensions.json](../.vscode/extensions.json) 已改成直接推荐去 pack 后的核心扩展；
  被卸掉的 10 个低频 + 2 个 meta 包 + Edge DevTools 放入 `unwantedRecommendations`。

## 当前 27 个保留扩展

- Python：`ms-python.python`、`ms-python.vscode-pylance`、`ms-python.debugpy`、`ms-python.vscode-python-envs`
- Jupyter：`ms-toolsai.jupyter`、`jupyter-keymap`、`jupyter-renderers`
- C/C++：`ms-vscode.cpptools` (1.36.0)、`ms-vscode.cpp-devtools` (0.10.2)、`ms-vscode.cpptools-themes`
- Java：`redhat.java`、`vscjava.vscode-java-debug`、`vscjava.vscode-java-test`、`vscjava.vscode-java-dependency`
- R：`reditorsupport.r`、`reditorsupport.r-syntax`
- 其他：`leetcode.vscode-leetcode`、`ms-ceintl.vscode-language-pack-zh-hans`、`eamodio.gitlens`、
  `github.vscode-pull-request-github`、`mechatroner.rainbow-csv`、`cweijan.vscode-database-client2`、
  `cweijan.dbclient-jdbc`、`ms-vscode-remote.remote-ssh`、`ms-vscode-remote.remote-ssh-edit`、
  `ms-vscode.remote-explorer`、`huawei-developer.arkts-language-client`

## 第二轮卸载的 10 个低频扩展

| 扩展 | 原版本 | 依据 |
|---|---:|---|
| `ms-vscode.cmake-tools` | 1.26.9 | 无 CMakeLists.txt |
| `vscjava.vscode-maven` | 0.46.0 | 无 pom.xml |
| `vscjava.vscode-gradle` | 3.19.0 | 无 build.gradle |
| `ms-azuretools.vscode-containers` | 2.5.3 | 无 Dockerfile/Docker |
| `ms-toolsai.vscode-jupyter-cell-tags` | 0.1.9 | Jupyter 小众附加功能 |
| `ms-toolsai.vscode-jupyter-slideshow` | 0.1.6 | Jupyter 小众附加功能 |
| `josephtbradley.hive-sql` | 0.0.4 | 无 .hql 文件 |
| `christian-kohler.npm-intellisense` | 1.4.5 | 仅 1 个 JS 小包 |
| `dotjoshjohnson.xml` | 2.5.1 | 仅 1 个 XML |
| `dbaeumer.vscode-eslint` | 3.0.34 | 有 JS 但仓库未配 ESLint |

同时移除 2 个已缺件的 meta 包：`ms-vscode.cpptools-extension-pack`、`vscjava.vscode-java-pack`。
**经验：不要用 CLI 直接卸 meta 扩展包**——VS Code 会连带卸掉包内所有扩展（本次一度掉了 cpptools/redhat.java 等 7 个核心，已立刻重装并 pin 回原版本）。
C/C++ 核心版本已恢复为 cpptools 1.36.0、cpp-devtools 0.10.2；Java 核心版本不变。

## 第一轮清理（已保留记录）

- 5 个旧版本残留目录：旧 Pylance 2026.3.100、旧 redhat.java 1.55.0、旧 Python 2026.7.x、旧 CMake Tools 1.26.3、旧 GitLens 2026.12.230408。
- 卸载 `ms-edgedevtools.vscode-edge-devtools` 2.1.14（与浏览器 DevTools 重叠，且日志出现过激活失败）。
- 删掉所有卸载/升级留下的未索引目录。

## 注意：Jupyter 的缺件提示

`ms-toolsai.jupyter` 自身的 extensionPack 仍列出已卸载的 `jupyter-cell-tags` / `jupyter-slideshow`。
因此扩展面板里 Jupyter 可能显示“扩展包有 2 个未安装成员”，属预期，不影响 Notebook 功能；
重新装上它们即可消除提示（但用户已要求低频全部卸载，故保持卸载）。

## 恢复低频扩展（如需）

```powershell
$cli = 'D:\Program Files\Microsoft VS Code Insiders\bin\code-insiders.cmd'
& $cli --install-extension ms-vscode.cmake-tools
& $cli --install-extension vscjava.vscode-maven
& $cli --install-extension vscjava.vscode-gradle
& $cli --install-extension ms-azuretools.vscode-containers
& $cli --install-extension ms-toolsai.vscode-jupyter-cell-tags
& $cli --install-extension ms-toolsai.vscode-jupyter-slideshow
& $cli --install-extension josephtbradley.hive-sql
& $cli --install-extension christian-kohler.npm-intellisense
& $cli --install-extension dotjoshjohnson.xml
& $cli --install-extension dbaeumer.vscode-eslint
```

查看当前扩展清单：`& $cli --list-extensions --show-versions`
；当前扩展目录约 814 MB，最大项是 cpptools、redhat.java、Pylance、Python、Jupyter。
