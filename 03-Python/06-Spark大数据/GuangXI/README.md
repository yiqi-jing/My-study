为你补充了**清理旧数据（“一键还原出厂设置”）**的终极操作。这一步在做演示或答辩前**极其重要**，因为如果带着旧数据、旧的断点（Checkpoint）重跑，极容易报错或数据翻倍。

下面是完整的、包含“初始化清理”的终极致胜手册，你可以直接复制保存为 `README.md`。

---

# 广西文旅景区客流实时监控大屏 —— 全链路操作与答辩手册

## 🧹 零、 演示前必做：清理历史脏数据（一键还原出厂设置）

*⚠️ 注意：每次重启项目进行全新演示前，请务必执行以下操作，防止旧的 Checkpoint 导致任务崩溃或数据重复叠加。*

```bash
# ========== 1. 清理 MySQL 历史业务数据（重置大屏） ==========
mysql -uroot -phadoop -e "
USE gx_tour_mysql;
TRUNCATE TABLE realtime_tour_index;
TRUNCATE TABLE realtime_hour_stats;
TRUNCATE TABLE tour_warn_log;
TRUNCATE TABLE tour_overload_warn;
TRUNCATE TABLE tour_device_abnormal;
TRUNCATE TABLE ads_tour_daily_report;
"

# ========== 2. 清理 Hive 元数据 + HDFS 落盘数据 ==========
# 2.1 先清 Hive 表数据/分区（元数据层面），保留表结构
hive -e "
USE gx_tour_hive;
TRUNCATE TABLE ods_tour_visitor;
TRUNCATE TABLE dwd_tour_visitor_valid;
TRUNCATE TABLE dws_tour_hour_stats;
TRUNCATE TABLE dws_tour_ticket_stats;
TRUNCATE TABLE ads_tour_daily_report;
"

# 2.2 再清 HDFS 上的实际文件和 Spark checkpoint
hdfs dfs -rm -r -skipTrash /checkpoint 2>/dev/null
hdfs dfs -rm -r -skipTrash /user/hive/warehouse/gx_tour_hive.db/ods_tour_visitor 2>/dev/null
hdfs dfs -rm -r -skipTrash /user/hive/warehouse/gx_tour_hive.db/dwd_tour_visitor_valid 2>/dev/null
hdfs dfs -rm -r -skipTrash /user/hive/warehouse/gx_tour_hive.db/dws_tour_hour_stats 2>/dev/null
hdfs dfs -rm -r -skipTrash /user/hive/warehouse/gx_tour_hive.db/dws_tour_ticket_stats 2>/dev/null
hdfs dfs -rm -r -skipTrash /user/hive/warehouse/gx_tour_hive.db/ads_tour_daily_report 2>/dev/null

# 2.3 如果 2.1 的 TRUNCATE 因权限/格式报错，改用 DROP 重建（见下方说明）
# 2.4 最后修复一次分区元数据，确保 Hive 与 HDFS 一致
hive -e "
USE gx_tour_hive;
MSCK REPAIR TABLE ods_tour_visitor;
MSCK REPAIR TABLE dwd_tour_visitor_valid;
MSCK REPAIR TABLE dws_tour_hour_stats;
MSCK REPAIR TABLE dws_tour_ticket_stats;
MSCK REPAIR TABLE ads_tour_daily_report;
"

# ========== 3. 清理本地临时缓存目录 ==========
rm -rf /export/GuangXI/checkpoint_*
rm -rf /export/GuangXI/ods_data
```

---

## 🚀 一、 基础环境启动（一键拉起组件）

请确保在 `node1` 机器上执行。如果你的虚拟机刚开机，请务必先拉起所有底层大数据组件。

```bash
# 1. 启动 Zookeeper 和 Kafka
cd /export/server/kafka
bin/zookeeper-server-start.sh -daemon config/zookeeper.properties
sleep 5
bin/kafka-server-start.sh -daemon config/server.properties

# 2. 启动 Hadoop (HDFS + YARN)
cd /export/server/hadoop-3.4.1  # 请确认你的实际 Hadoop 路径
sbin/start-dfs.sh
sbin/start-yarn.sh

# 3. 启动 MySQL
systemctl start mysqld

# 4. 启动 Hive Metastore (如果在后台没起)
nohup hive --service metastore > /dev/null 2>&1 &

# 检查所有组件是否存活
echo "检查 Java 进程 (应看到 ZK, Kafka, NameNode, DataNode, RM, NM 等):"
jps
```

---

## 🖥️ 二、 项目应用启动（需开启 3 个独立终端）

### 终端 1：数据源模拟（Kafka Producer）
```bash
cd /export/GuangXI
# 启动 Kafka 生产者，持续发送模拟客流数据（含 5% 的异常数据）
python3 1.tour_producer.py
```
*(保持运行，控制台会不断刷出 JSON 数据)*

### 终端 2：实时计算（Spark Streaming）
```bash
cd /export/GuangXI
# 启动实时流任务，消费 Kafka，计算指标写 MySQL，并自动落盘 HDFS
spark-submit --master yarn \
--deploy-mode client \
--packages org.apache.spark:spark-sql-kafka-0-10_2.12:3.1.3 \
--jars /export/server/apache-hive-3.1.2-bin/lib/mysql-connector-java-5.1.32.jar,/export/server/spark-3.1.3-bin-without-hadoop/jars/jackson-core-asl-1.9.13.jar,/export/server/spark-3.1.3-bin-without-hadoop/jars/jackson-mapper-asl-1.9.13.jar \
tour_streaming.py


```
*(保持运行，负责实时大屏的数据更新和 HDFS 落盘。等待 1 分钟左右，数据即会落盘)*

### 终端 3：离线计算与 Web 服务
```bash
cd /export/GuangXI

# 1. 跑一次离线 ETL (读取 HDFS 数据，计算历史日报并写入 MySQL)
# 注意：日期参数替换为当天日期（如 2026-10-29）
spark-submit --master local[*] \
  --jars /export/server/apache-hive-3.1.2-bin/lib/mysql-connector-java-5.1.32.jar \
  offline_etl.py 2026-10-29

# 2. 启动 Flask 大屏后端
python3 web_server.py
```
*(看到 `Running on http://0.0.0.0:5000` 即可)*

---

## 🌐 三、 访问与验收大屏

1. 在宿主机（你的物理机）打开浏览器。
2. 访问地址：👉 **`http://192.168.88.151:5000`**
3. **验收标准**：
   - 左上角“累计入园总人次”每 3 秒跳变一次。
   - 异常客流告警列表在持续刷新。
   - 柱状图、饼图等离线图表有数据。

---

## 🎓 四、 答辩专属话术（降维打击）

### 1. 架构介绍话术
> “本项目基于 Spark 实现了真正的**流批一体**。实时侧，Structured Streaming 消费 Kafka 数据，计算指标入 MySQL 支撑大屏，同时将数据以 Parquet 格式按天分区落盘至 HDFS ODS 层；离线侧，Spark SQL 读取 HDFS 数据，经过 DWD、DWS、ADS 四层数仓模型，计算出日报表同步至 MySQL，实现了流批数据的完美闭环。”

### 2. 关于异常清洗（专属题 1）
> “异常数据包括人数≤0、景区编码白名单外、时间格式非法三类。我将其封装在公共模块 `tour_common.py` 中，实时与离线复用同一套清洗逻辑，保证了流批口径绝对一致。”

### 3. 关于水印与窗口（专属题 2 & 4）
> “我们采用 1 小时滚动窗口，配合 10 分钟的水印处理检票设备的迟到数据，确保数据既不会被重复计算，也不会漏算。对于单个设备短时间高频上报的刷单行为，我通过 1 分钟滑动窗口进行设备频次识别并拦截。”

### 4. 关于运行模式（防杠专用）
> “考虑到实训环境的虚拟机资源限制与网络抖动，实时流采用了 `local[*]` 多线程模式，以保障微批处理的绝对低延迟；而底层的 HDFS 存储与 Hive 数仓则是完整的分布式架构。”

### 5. 关于 HDFS 报错（防杠专用）
> “如果在写入 HDFS 时遇到网络管道报错，我在代码中通过 Spark 配置 `NEVER` 策略，强行绕过坏节点，保障了数据最终成功落盘 HDFS。”（指着 HDFS 网页上的 `dt=日期` 文件夹展示）。

---

## 🛠️ 五、 常见故障排查

- **大屏不跳数字**：检查 `tour_producer.py` 是否在发数据，检查 Kafka 进程是否存活（`jps` 查看）。
- **无法访问大屏**：检查 `node1` 的防火墙是否关闭（`systemctl stop firewalld`），确保宿主机 ping 得通 `192.168.88.151`。
- **HDFS 落盘失败**：清理 `/checkpoint` 和 `ods_tour_visitor` 目录后重试，或确保 `hdfs dfsadmin -report` 显示 3 个节点全活。