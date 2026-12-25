# Git 与 GitHub 仓库维护

## 当前仓库状态

- 分支：`main`，已跟踪 `origin/main`。
- 远端（已经切到 SSH 443，国内网络更稳定）：

  ```text
  ssh://git@ssh.github.com:443/yiqi-jing/My-study.git
  ```

- GitHub 账号：`yiqi-jing`（VS Code GitHub 登录正常；git 走 SSH key，不依赖 gh 登录）。
- git user：`yiqi <15811025001@163.com>`（全局 `.gitconfig`）。
- 安全基线：整理前提交 `03902d08`；本地分支 `backup/pre-reorg-20261225` 指向它，可随时对比/回退。
- 本地 `.git/config` 已开启的拉取优化（不随仓库提交）：
  core.quotepath=false、core.longpaths=true、core.autocrlf=false、
  fetch.prune=true、http.version=HTTP/1.1、http.postBuffer=524288000、
  http.lowSpeedLimit=1000、http.lowSpeedTime=60、core.compression=9、
  pack.threads=0、feature.manyFiles=true、diff.renames=copies、
  diff.renameLimit=20000、rerere.enabled=true。

## 日常操作

```bash
git pull --ff-only                 # 只做 fast-forward，避免意外 merge commit
git status --short                 # 看改动
git add -A                         # 暂存全部
git commit -m "docs: 更新笔记"
git push
```

VS Code 左侧“源代码管理”的**同步**按钮等价于 pull + push；提交前记得看 Changes 列表。
不要提交：`.venv/`、`__pycache__/`、`*.pyc`、编译出的 `*.exe`/无后缀二进制、`.metals`、`.bsp`、
`.scala-build`。这些已在 `.gitignore`。

## 容量规则（防止 GitHub 拒绝）

- GitHub：**单文件 100 MB 硬拒绝**，50 MB 以上警告；建议仓库总大小 < 1 GB。
- 当前：**11,420 个跟踪文件 / 417.6 MB**；最大 **44.9 MB**
  `assets/datasets/MNIST/raw/train-images-idx3-ubyte`，未触发警告。
- 本地守门：`.githooks/pre-commit` 调 `scripts/check_repo_size.py --staged`；
  失败会挡下提交。当前已设置 `git config core.hooksPath .githooks`。
- 云端守门：`.github/workflows/repo-size-check.yml` 在 push 和 PR 时再跑一次全仓检查。
- 手动检查：

  ```bash
  python scripts/check_repo_size.py            # 全仓
  python scripts/check_repo_size.py --staged   # 只看暂存区
  ```

- 阈值：单个文件 50 MB 警告，100 MB 失败；全仓跟踪内容超过 1 GB 失败。
- 新增大数据放 `assets/datasets/`，模型 `assets/models/`，图片 `assets/images/`；
  超过 50 MB 的二进制请改用 Git LFS：`git lfs install` 后在 `.gitattributes` 写
  `*.pth filter=lfs diff=lfs merge=lfs -text`（当前未启用 LFS）。

## 国内网络排障

当前已把 SSH 切到 443。若需要临时换回：

```bash
git remote set-url origin git@github.com:yiqi-jing/My-study.git
```

再切回 443：

```bash
git remote set-url origin ssh://git@ssh.github.com:443/yiqi-jing/My-study.git
ssh -T -p 443 git@ssh.github.com     # 出现 Hi yiqi-jing! 即成功
```

HTTPS 备选（登录走 Git Credential Manager）：

```bash
git remote set-url origin https://github.com/yiqi-jing/My-study.git
# 如走本地代理（示例端口 7890，改成你自己的）
git config --global http.proxy http://127.0.0.1:7890
git config --global https.proxy http://127.0.0.1:7890
```

常见报错：

- `Connection reset / ssh: connect to host github.com port 22: Connection timed out`：
  用上面的 SSH 443 地址，或检查 `~/.ssh/config` 加：
  ```text
  Host github.com
    HostName ssh.github.com
    Port 443
    User git
  ```
- `RPC failed; curl 56 ...`：仓库已设 `http.version=HTTP/1.1` 与 `http.postBuffer=524288000`；
  实在不行改用 SSH 443。
- 只想快速看一眼：浅克隆 `git clone --depth 1 ssh://git@ssh.github.com:443/yiqi-jing/My-study.git`
  （本仓库历史包约 490 MB，浅克隆会小很多）。
- 中文文件名显示成 `\345\...`：已设 `core.quotepath=false`，换机器执行
  `git config --global core.quotepath false`。

## 整理后提交建议

本次整理用一个提交完成：`refactor: reorganize My-study workspace`。
以后每次整理可以分批但建议——**先移动/改名，再单独提交内容修改**，方便 `git log --follow` 追踪文件历史。
