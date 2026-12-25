# tour_streaming.py
# B组文旅：Structured Streaming 流批一体实时任务 + 自动落盘 HDFS
from pyspark.sql import SparkSession
from pyspark.sql.functions import (
    from_json, col, to_timestamp, sum as _sum, count, lit,
    window, date_format
)
import pymysql
from tour_common import (
    RAW_SCHEMA, TIME_FORMAT, clean_condition, dirty_condition,
    OVERLOAD_THRESHOLD, DEVICE_REPORT_THRESHOLD
)

# ============ 0. Spark 初始化 ============
spark = SparkSession.builder \
    .appName("GuangxiTourStreaming") \
    .master("local[*]") \
    .config("spark.sql.shuffle.partitions", "4") \
    .config("spark.hadoop.dfs.client.block.write.replace-datanode-on-failure.enable", "false") \
    .config("spark.hadoop.dfs.client.block.write.replace-datanode-on-failure.policy", "NEVER") \
    .getOrCreate()
spark.sparkContext.setLogLevel("WARN")

# ============ 1. 读取 Kafka ============
kafka_df = spark.readStream \
    .format("kafka") \
    .option("kafka.bootstrap.servers", "192.168.88.151:9092") \
    .option("subscribe", "guangxi-tour-stream") \
    .option("startingOffsets", "latest") \
    .option("failOnDataLoss", "false") \
    .load()

# ============ 2. 解析 + 时间转换 ============
parsed_df = kafka_df.selectExpr("CAST(value AS STRING) AS json_str") \
    .select(from_json(col("json_str"), RAW_SCHEMA).alias("data")) \
    .select("data.*") \
    .withColumn("in_time_ts", to_timestamp(col("in_time"), TIME_FORMAT))

# 正常流 / 脏数据流
valid_df = parsed_df.filter(clean_condition(parsed_df))
dirty_df = parsed_df.filter(dirty_condition(parsed_df))

# ============ 3. MySQL 工具函数 ============
MYSQL_CONF = dict(
    host="127.0.0.1", port=3306, user="root",
    password="hadoop", database="gx_tour_mysql", charset="utf8mb4"
)

def _conn():
    return pymysql.connect(**MYSQL_CONF)

def write_global_index(batch_df, batch_id):
    rows = batch_df.collect()
    if not rows: return
    r = rows[0]
    conn = _conn(); cur = conn.cursor()
    cur.execute("INSERT INTO realtime_tour_index (`current_time`, total_visitors, error_count) VALUES (NOW(), %s, %s)",
                (int(r["total_visitors"] or 0), int(r["error_count"] or 0)))
    conn.commit(); cur.close(); conn.close()

def write_hour_stats(batch_df, batch_id):
    rows = batch_df.collect()
    if not rows: return
    conn = _conn(); cur = conn.cursor()
    sql = "INSERT INTO realtime_hour_stats (window_start, scenic_code, scenic_name, city, hour_total) VALUES (%s,%s,%s,%s,%s) ON DUPLICATE KEY UPDATE hour_total=VALUES(hour_total)"
    data = [(r["window_start"], r["scenic_code"], r["scenic_name"], r["city"], int(r["hour_total"] or 0)) for r in rows]
    cur.executemany(sql, data); conn.commit(); cur.close(); conn.close()

def write_overload_warn(batch_df, batch_id):
    rows = batch_df.collect()
    if not rows: return
    conn = _conn(); cur = conn.cursor()
    sql = "INSERT INTO tour_overload_warn (window_start, scenic_name, hour_total) VALUES (%s,%s,%s)"
    data = [(r["window_start"], r["scenic_name"], int(r["hour_total"])) for r in rows]
    cur.executemany(sql, data); conn.commit(); cur.close(); conn.close()

def write_warn_log(batch_df, batch_id):
    rows = batch_df.collect()
    if not rows: return
    conn = _conn(); cur = conn.cursor()
    sql = "INSERT INTO tour_warn_log (scenic_name, in_time, in_count, scenic_code, reason) VALUES (%s,%s,%s,%s,%s)"
    data = []
    for r in rows:
        reason = []
        if (r["in_count"] or 0) <= 0: reason.append("人数<=0")
        if r["scenic_code"] not in ["S001","S002","S003","S004","S005"]: reason.append("编码非法")
        if r["in_time_ts"] is None: reason.append("时间非法")
        data.append((r["scenic_name"], r["in_time"], r["in_count"], r["scenic_code"], ",".join(reason) or "未知"))
    cur.executemany(sql, data); conn.commit(); cur.close(); conn.close()

def write_device_abnormal(batch_df, batch_id):
    rows = batch_df.collect()
    if not rows: return
    conn = _conn(); cur = conn.cursor()
    sql = "INSERT INTO tour_device_abnormal (window_start, device_id, report_cnt) VALUES (%s,%s,%s)"
    data = [(r["window_start"], r["device_id"], int(r["report_cnt"])) for r in rows]
    cur.executemany(sql, data); conn.commit(); cur.close(); conn.close()

# ============ 4. 各条流定义 ============
# 4.1 全局累计 + 异常计数
global_df = valid_df.select(col("in_count").cast("int"), lit(0).alias("err_flag")) \
    .union(dirty_df.select(lit(0).alias("in_count"), lit(1).alias("err_flag"))) \
    .groupBy().agg(_sum("in_count").alias("total_visitors"), _sum("err_flag").alias("error_count"))

q_global = global_df.writeStream.foreachBatch(write_global_index).outputMode("complete") \
    .option("checkpointLocation", "hdfs://node1:9000/checkpoint/tour_global").trigger(processingTime="5 seconds").start()

# 4.2 分时窗口
hour_df = valid_df.withWatermark("in_time_ts", "10 minutes") \
    .groupBy(window(col("in_time_ts"), "1 hour"), col("scenic_code"), col("scenic_name"), col("city")) \
    .agg(_sum("in_count").alias("hour_total")) \
    .select(date_format(col("window.start"), "yyyy-MM-dd HH:mm:ss").alias("window_start"),
            "scenic_code", "scenic_name", "city", "hour_total")

q_hour = hour_df.writeStream.foreachBatch(write_hour_stats).outputMode("append") \
    .option("checkpointLocation", "hdfs://node1:9000/checkpoint/tour_hour").trigger(processingTime="10 seconds").start()

# 4.3 超载预警
q_overload = hour_df.filter(col("hour_total") > OVERLOAD_THRESHOLD) \
    .writeStream.foreachBatch(write_overload_warn).outputMode("append") \
    .option("checkpointLocation", "hdfs://node1:9000/checkpoint/tour_overload").trigger(processingTime="10 seconds").start()

# 4.4 异常明细
q_warn = dirty_df.select("scenic_name", "in_time", "in_count", "scenic_code", "in_time_ts") \
    .writeStream.foreachBatch(write_warn_log).outputMode("append") \
    .option("checkpointLocation", "hdfs://node1:9000/checkpoint/tour_warn").trigger(processingTime="5 seconds").start()

# 4.5 刷单识别
device_df = valid_df.withWatermark("in_time_ts", "1 minute") \
    .groupBy(window(col("in_time_ts"), "1 minute"), col("device_id")) \
    .agg(count("*").alias("report_cnt")).filter(col("report_cnt") > DEVICE_REPORT_THRESHOLD) \
    .select(date_format(col("window.start"), "yyyy-MM-dd HH:mm:ss").alias("window_start"), "device_id", "report_cnt")

q_device = device_df.writeStream.foreachBatch(write_device_abnormal).outputMode("append") \
    .option("checkpointLocation", "hdfs://node1:9000/checkpoint/tour_device").trigger(processingTime="10 seconds").start()

# ============ 新增 4.6：自动落盘 HDFS（流批一体核心）============
# 将数据按天（dt）分区写入 HDFS 的 ODS 目录，使用 snappy 压缩的 parquet 格式提高效率
hdfs_sink_df = parsed_df.withColumn("dt", date_format("in_time_ts", "yyyy-MM-dd"))

q_hdfs = hdfs_sink_df.writeStream \
    .format("parquet") \
    .option("path", "hdfs://192.168.88.151:9000/user/hive/warehouse/gx_tour_hive.db/ods_tour_visitor") \
    .option("checkpointLocation", "hdfs://192.168.88.151:9000/checkpoint/tour_hdfs_sink") \
    .partitionBy("dt") \
    .outputMode("append") \
    .trigger(processingTime="1 minute") \
    .start()

spark.streams.awaitAnyTermination()