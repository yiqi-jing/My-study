# 在线教育学生学习情况分析系统（Online_Edu_Spark）

> 第 8 章综合案例的完整代码实现，技术栈与广西文旅大盘（Kafka + Spark + MySQL + Hive + 大屏）保持同构：
> **Kafka 模拟数据 → Structured Streaming 实时分析 → Spark MLlib ALS 实时推荐 → Spark SQL 离线分析 → MySQL → 可视化大屏**。

## 一、模块与教材章节对应

| 文件 | 教材章节 | 作用 |
|---|---|---|
| `edu_common.py` | 8.3 / 8.4.1 | 项目公共模块：维度数据（科目/年级/教材/章节/题目）、ODS Schema、清洗规则、阈值、集群连接信息、模拟数据生成器（流批共用，体现"流批一体"） |
| `1.edu_producer.py` | 8.4.2 | 模拟生成答题数据并实时写入 Kafka 的 `spark-edu` Topic（5% 概率注入异常数据） |
| `edu_streaming.py` | 8.5 | Structured Streaming 实时分析 4 个指标（Top10 热点题、最活跃年级、各科目 Top10 热点题、每位学生最低分题）+ 异常明细 + 原始数据落盘 HDFS |
| `edu_als_model.py` | 8.6 STEP02 | Spark MLlib ALS 训练推荐模型，评估 RMSE，模型存 HDFS，模型路径/题目索引存 Redis |
| `edu_recommend.py` | 8.6 STEP03 | 实时推荐题目：读 Redis 中的模型，给每位学生最低分题推荐 Top10，结果写 `t_recommended` |
| `edu_offline_etl.py` | 8.7 | 离线分析：① Hive 分层 ETL（ODS→DWD→DWS→ADS）；② 读 `t_recommended` 计算 `hot_question` / `frequency_question` |
| `edu_mysql_init.sql` | 8.5~8.7 | MySQL 业务库 `edu_py` 建表脚本（实时结果、推荐结果、离线结果） |
| `edu_hive_init.sql` | 8.5 / 8.7 | Hive 数仓 `edu_py_hive` 分层建表脚本 |
| `edu_seed_mock.py` | 可选 | 无集群时的演示脚本：把模拟数据 + 分析结果直接灌进 MySQL，先看大屏效果 |
| `web_server.py` | 8.8 | 数据可视化：Flask + ECharts 大屏（FineBI 的替代方案），端口 5001 |

## 二、数据流

```
                    ┌─────────────────────────────────────────────┐
1.edu_producer.py → │ Kafka: spark-edu (3 分区 2 副本)             │
   (模拟答题数据)    └───────────────┬─────────────────────────────┘
                                    │
        ┌───────────────────────────┼────────────────────────────┐
        │                           │                            │
        ▼                           ▼                            ▼
edu_streaming.py            edu_recommend.py              (parquet 落盘)
实时分析 4 大指标            Redis 取模型 + ALS 推荐        HDFS: ods_edu_answer/dt=...
        │                     │                                   │
        ▼                     ▼                                   ▼
  MySQL 实时表           MySQL t_recommended            edu_offline_etl.py
        │                     │                       Hive: ODS→DWD→DWS→ADS
        │                     └──────────► hot_question / frequency_question
        │                                          │
        └──────────────► web_server.py 大屏 ◄──────┘
```

## 三、模拟数据结构（教材 8.4.1）

```json
{"student_id": "学生ID_29", "textbook_id": "教材ID_1", "grade_id": "年级ID_1",
 "subject_id": "科目ID_2_语文", "chapter_id": "章节ID_chapter_1",
 "question_id": "题目ID_12", "score": 8,
 "answer_time": "2023-08-07 13:50:23", "ts": 1691387423}
```

维度规模（`edu_common.py`）：50 名学生、3 个科目、6 个年级、2 本教材、5 个章节、180 道题目（数学 1-60 / 语文 61-120 / 英语 121-180），题目按"热度权重"分布，因此既有热点题也有冷门题，离线热点指标才有区分度。

## 四、运行顺序

### 0. 前置环境
- **节点**：`node1 = 192.168.88.151`（NameNode / Kafka Broker / MySQL / Redis / 大屏）、`node2 = 192.168.88.152`（DataNode / Kafka Broker）；两台机器互相能 `ping node1`、`ping node2`
- 组件已启动：HDFS + **YARN**（4 个 Spark 作业都提交到 YARN 跑）、Hive Metastore、Kafka（node1、node2 两个 Broker）、Redis、MySQL
- 每个提交终端都要设：`export HADOOP_CONF_DIR=/export/server/hadoop-3.4.1/etc/hadoop`、`export PYSPARK_PYTHON=$(which python3)`
- Python 依赖：`pip install kafka-python pymysql redis flask flask-cors`
- **MySQL 账号密码：`root / hadoop`**（库 `edu_py`，脚本默认值；如不同用 `export MYSQL_PASSWORD=xxx` 覆盖）；Redis 无密码（`node1:6379`）
- 离线 ETL 读 MySQL 需要 JDBC 驱动（驱动版本决定类名）：
  `--jars /export/server/apache-hive-3.1.2-bin/lib/mysql-connector-java-5.1.32.jar` → `com.mysql.jdbc.Driver`（脚本默认）；
  若用 8.x 驱动则 `export MYSQL_JDBC_DRIVER=com.mysql.cj.jdbc.Driver`

连接信息默认写的是 node1 的 IP，可用环境变量覆盖，不必改代码：
`KAFKA_BOOTSTRAP`、`HDFS_BASE`、`MYSQL_HOST`、`REDIS_HOST`（如 `export KAFKA_BOOTSTRAP=node1:9092,node2:9092`）。

> 4 个 Spark 脚本都没有写死 `.master("local[*]")`，master 由 `--master yarn` 决定；
> 想本地不带集群调试：`export SPARK_MASTER="local[*]"`，命令里的 `--master yarn` 去掉即可。

### 1. 初始化库表
```bash
mysql -uroot -p < edu_mysql_init.sql
hive -f edu_hive_init.sql
```

### 2. 创建 Kafka Topic（教材 8.4.2）
```bash
kafka-topics.sh --create --topic spark-edu --partitions 3 --replication-factor 2 \
  --bootstrap-server node1:9092,node2:9092
# 验证
kafka-console-consumer.sh --bootstrap-server node1:9092,node2:9092 \
  --from-beginning --topic spark-edu
```

### 3. 依次启动各模块（YARN 提交，完整参数见 `运行手册.md`）
```bash
# 统一前缀（每个终端都先执行）
export HADOOP_CONF_DIR=/export/server/hadoop-3.4.1/etc/hadoop PYSPARK_PYTHON=$(which python3)
YARN="--master yarn --deploy-mode client --num-executors 2 --executor-cores 1 --executor-memory 1g --py-files edu_common.py"
PKG="org.apache.spark:spark-sql-kafka-0-10_2.12:3.1.3"

python3 1.edu_producer.py                       # ① 实时发数据（普通 Python，不走 YARN）

spark-submit $YARN --name edu_streaming --driver-memory 1g \
  --packages $PKG edu_streaming.py              # ② 实时分析（4 大指标 → MySQL + HDFS 落盘，常驻）

spark-submit $YARN --name edu_als_model --driver-memory 2g \
  edu_als_model.py                              # ③ 训练模型（HDFS + Redis，跑完退出）

spark-submit $YARN --name edu_recommend --driver-memory 1g \
  --packages $PKG edu_recommend.py              # ④ 实时推荐（→ t_recommended，常驻）

spark-submit $YARN --name edu_offline_etl --driver-memory 1g \
  --jars /export/server/apache-hive-3.1.2-bin/lib/mysql-connector-java-5.1.32.jar \
  edu_offline_etl.py $(date +%F)                # ⑤ 离线分析（参数为 dt，缺省为当天）

python3 web_server.py                           # ⑥ 大屏 http://192.168.88.151:5001

yarn application -list -appStates RUNNING       # 观察 2 个常驻实时作业
```

> 顺序说明：③ 只依赖训练数据，可在 ② 之前或之后执行；④ 必须在 ③ 之后（要读 Redis 中的模型路径）；
> ⑤ 依赖 ② 落盘的 ODS 分区（约 1 分钟后才有）和 ④ 写入的 `t_recommended`（约 10 秒后才有）。

### 4. 只想看大屏效果（无集群）
```bash
mysql -uroot -p < edu_mysql_init.sql
python edu_seed_mock.py 3000        # 灌入 3000 条模拟答题及其分析结果
python web_server.py
```

## 五、关键实现说明

1. **流批一体**：`edu_common.clean_condition()` 同时被 `edu_streaming.py`（流）和 `edu_offline_etl.py`（批）调用，两条链路的清洗口径（分数 0~10、科目/年级/题目白名单、时间可解析、学生ID非空）完全一致。
2. **异常数据**：生产者按 5% 注入 6 类异常（分数越界/科目非法/年级非法/题目非法/时间非法/学生为空），实时流把明细写入 `edu_warn_log`，并计入 `realtime_edu_index.error_count`；离线 ETL 用同一规则过滤。
3. **窗口 TopN**：流式 DataFrame 不支持窗口函数，因此"科目内 Top10"在 `foreachBatch` 的批次 DataFrame 上用 `row_number()` 计算（批次数据已由水位线触发，属普通批数据）。
4. **最低分题"只降不升"**：`realtime_student_min_score` 用 `ON DUPLICATE KEY UPDATE ... LEAST()` + `IF()` 实现，后到的更低分能刷新记录（MySQL 按书写顺序赋值，故先判断再更新 `min_score`）。
5. **模型只加载一次**：`edu_recommend.py` 在模块级加载 `PipelineModel`；模型路径与题目索引（`item_id → 题目ID`）存在 Redis，正是教材 8.6 中"把推荐模型存 Redis、减少读本地磁盘"的做法。
6. **推荐口径**：ALS 用 `StringIndexer` 把学生/题目编码成数值 id；`recommendForUserSubset` 批量给学生出 Top10；`handleInvalid="keep"` + 空推荐视为冷启动，避免新学生让任务报错。
7. **离线两个指标**（链路B，读 `t_recommended`）：
   - `hot_question.hot_question_count` = 该科目被推荐过的**不同题目数**（`countDistinct`）
   - `frequency_question.frequency` = 该科目被推荐的**总次数**（`count`）
   科目取自"被推荐题目自身的科目"（`QUESTIONS` 维表），而不是原记录科目，跨科目推荐也不会算错。
   注意区分：Hive 链路A 里 `ads_edu_subject_report.hot_question_count` 是"答题人次 ≥ `HOT_QUESTION_THRESHOLD` 的题目数"，衡量的是**答题热度**；`hot_question` 表衡量的是**推荐热度**，两者口径不同、互不影响。
8. **与广西文旅大盘的差异**：多了 Redis（模型缓存）和 ALS 推荐链路；离线部分除 Hive 分层外，还要回读 MySQL 的推荐结果，形成"实时推荐 → 离线分析"的闭环（教材 8.6→8.7）。

## 六、表结构速查

**MySQL `edu_py`**

| 表 | 说明 | 写入方 |
|---|---|---|
| `realtime_edu_index` | 累计答题人次、平均分、异常条数 | edu_streaming.py |
| `realtime_subject_hot` | 窗口内各科目热点题 Top10 | edu_streaming.py |
| `realtime_active_grade` | 窗口内各年级答题数 | edu_streaming.py |
| `realtime_student_min_score` | 每位学生得分最低的题 | edu_streaming.py |
| `edu_warn_log` | 异常答题明细 | edu_streaming.py |
| `t_recommended` | 最低分题 + 推荐 Top10 | edu_recommend.py |
| `hot_question` | 各科目热点题目数量（离线） | edu_offline_etl.py |
| `frequency_question` | 各科目推荐题目数量（离线） | edu_offline_etl.py |
| `ads_edu_subject_report` | 各科目离线日报 | edu_offline_etl.py |

**Hive `edu_py_hive`**：`ods_edu_answer` → `dwd_edu_answer_valid` → `dws_edu_question_stats` / `dws_edu_subject_stats` → `ads_edu_subject_report`（均按 `dt` 分区、PARQUET 存储）。
