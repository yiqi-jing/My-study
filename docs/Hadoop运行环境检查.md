# Hadoop 实训运行环境检查（2026-12-25）

对象：`04-Java/02-Hadoop实训`（原路径 `D:\华为云盘\2024-2025（2）学期\《Hadoop》\《Hadoop实训》\大数据2303-29-惠军凯`，
已复制，原目录不动）。工程：Maven + Java 8，Hadoop 3.4.1 客户端。

## 结论

- **宿主机可以编译、可以连 HDFS**：JDK 8 + Maven 3.9.16 到位，`mvn package` 成功；
  JUnit 宿主客户端连 `hdfs://node1:9000` 成功。
- 3 台 VM 的 Hadoop 集群已经启动（3 个 Live DataNode、3 个 RUNNING YARN 节点，HiveServer2 可查询）。
- 未发现本机 Hadoop/Hive 命令行；**Java/Maven 客户端不依赖它们**。要执行报告里的 `hadoop jar` 可 SSH 到 node1
  （那里有 `/export/server/hadoop-3.4.1/bin/hadoop`）或安装 Hadoop 3.4.1 到宿主机。

## VM 集群（SSH：node1/node2/node3，root）

| 节点 | IP | 角色 / 端口 |
|---|---|---|
| node1 | 192.168.88.151 | NameNode（HDFS 9000，Web 9870）、DataNode、NodeManager、HiveServer2（10000）、Hive Metastore（9083）、ZooKeeper、Kafka、Spark Master / HistoryServer / Worker |
| node2 | 192.168.88.152 | ResourceManager（8032，Web 8088）、DataNode、NodeManager、Kafka、Spark Worker |
| node3 | 192.168.88.153 | SecondaryNameNode、DataNode、NodeManager、Spark Worker |

- `hadoop version` = Hadoop 3.4.1，`fs.defaultFS = hdfs://node1:9000`；`hdfs dfsadmin -report`：Live datanodes 3。
- `yarn node -list`：3 个 RUNNING 节点。
- Hive 3.1.2：`beeline -u jdbc:hive2://node1:10000 -n root -p hadoop` 可连；
  库：`default / e_commerce / edu_py_hive / gx_tour_hive`；`e_commerce` 有 11 张表。
- 备注：`hdfs dfsadmin -report` 在 14:52 报 **Under replicated blocks: 297 / Missing blocks: 0**，
  3 个 DataNode 均在线，属于副本恢复中的告警，不是宿主机问题；可稍后复查。
- HDFS 原本没有 `/user/retail`；宿主 JUnit 测试已创建 `/user/retail/raw_data` 和 `/user/retail/analysis`。
  **原 `retail_data.csv` 不在源目录里**，所以 `DataCleaning` 还不能真跑（缺少输入数据）。

## 宿主机已补的环境

| 项 | 状态 |
|---|---|
| JDK | Temurin `1.8.0_492`（`java`/`javac`），与 pom `maven.compiler.source/target=8` 匹配 |
| Maven | 原先缺失 → 安装 **Maven 3.9.16** 到 `D:\tools\apache-maven-3.9.16`；用户 `MAVEN_HOME`、`PATH` 已加 |
| Maven 镜像 | `%USERPROFILE%\.m2\settings.xml` 配阿里云 `https://maven.aliyun.com/repository/public` |
| Hadoop 客户端 | 无本地 CLI；通过 Maven 的 `hadoop-client 3.4.1` 依赖使用 `FileSystem`/MapReduce |
| 用户环境 | `HADOOP_USER_NAME=root`（与代码 `System.setProperty` 一致） |
| 主机名解析 | 宿主机用 mDNS：`node1.local → 192.168.88.151`（node2/3 同理）。`hadoop1` 不存在 → 把项目里的 SQLTools 连接 host 改为 `node1` |
| 网络端口 | 宿主机直连 9000/9870/10000/9083/8088 全部 OPEN |
| SQLTools 连接 | `Pro/.vscode/settings.json`：host `node1`，port 10000，user root |

> Windows hosts 文件没有加条目（当前非管理员，写 hosts 得 EPERM）；mDNS 已能解析 node1/2/3。
> 如以后 mDNS 不可用，请用管理员在 `C:\Windows\System32\drivers\etc\hosts` 加：
> `192.168.88.151 node1`、`192.168.88.152 node2`、`192.168.88.153 node3`。

## 实际验证结果

1. `mvn -B -DskipTests package` → **BUILD SUCCESS**，生成 `Pro/demo/target/demo-1.0-SNAPSHOT.jar`（约 10.6 KB）。
2. `mvn -B "-Dtest=hadoop.E_commerce#rawDirectory" test` → **Tests run: 1, Failures: 0, Errors: 0**，
   输出“目录创建成功：/user/retail/raw_data”。
3. `mvn -B "-Dtest=hadoop.E_commerce#analysisctory" test` → **1 passed**，创建 `/user/retail/analysis`。
4. 没有跑 `DataCleaning` / 全量测试：缺少 `retail_data.csv`。

## 复查命令

```powershell
ssh node1 "jps"                        # NameNode / DataNode …
ssh node1 "/export/server/hadoop-3.4.1/bin/hdfs dfs -ls /user/retail"
ssh node1 "/export/server/apache-hive-3.1.2-bin/bin/beeline -u jdbc:hive2://node1:10000/default -n root -p hadoop -e 'show databases;'"
& D:\tools\apache-maven-3.9.16\bin\mvn.cmd -version
```
