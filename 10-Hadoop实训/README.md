# Hadoop 大数据实训

《Hadoop 大数据技术》实训（2025-06-09 ~ 2025-06-20）资料：HDFS 数据管理 → MapReduce 数据清洗 → Hive 电商数据分析 → FineBI 可视化。

## 目录

| 路径 | 内容 |
|---|---|
| `数据科学与大数据2303-29-惠军凯.docx` | 实训报告（原始 Word，包含各阶段代码与结果） |
| `e_commerce.sql` | Hive 建库 / 建表 / 分析查询（E_commerce 库） |
| `Pro/demo` | Maven Java 工程，Hadoop 3.4.1 客户端（Java 8） |
| `Pro/demo/src/main/java/hadoop/project/DataCleaning.java` | MapReduce 数据清洗主程序（含 Counters 统计） |
| `Pro/demo/src/main/java/school/clas/SubjectAverage*.java` | 科目平均分 MapReduce |
| `Pro/demo/src/test/java/aa/studay/hdfs_option.java` | HDFS Java API 练习 |
| `Pro/demo/src/test/java/hadoop/E_commerce.java` | 建目录 / 上传 / 验证 HDFS 数据 |
| `Pro/.vscode/settings.json` | SQLTools 的 Hive 连接配置（已改为 node1:10000） |

## 数据流

1. HDFS 原始目录：`/user/retail/raw_data`（预期放 `retail_data.csv`；**该数据文件没有随源目录提供**）
2. MapReduce 清洗：
   ```bash
   hadoop jar target/demo-1.0-SNAPSHOT.jar hadoop.project.DataCleaning /user/retail/raw_data /user/retail/cleaned
   ```
   （报告 2.5.1 的示例把主类写成了 `DataCleaningMapper`，实际带 `main` 的是 `DataCleaning`）
3. Hive：执行 `e_commerce.sql`，`load data inpath '/user/retail/cleaned/part-m-00000'` 进 `E_commerce.Customers`，再跑分析 SQL。
4. FineBI 可视化（报告第 4 章）。

## 构建 / 运行

```bash
cd Pro/demo
mvn -B -DskipTests package
```

宿主机当前环境：JDK 8 + Maven 3.9.16；已实测能编译并连 `hdfs://node1:9000`。
HDFS/Hive 服务在三台 VM（node1/2/3）；详细检查、端口与注意项见
[../docs/Hadoop运行环境检查.md](../docs/Hadoop运行环境检查.md)。
