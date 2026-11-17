# edu_streaming.py
# 模块开发——实时分析学生答题情况（教材 8.5）
# Structured Streaming 读取 Kafka 的 spark-edu Topic，实时计算教材要求的 4 个指标：
#   指标1 Top10 热点题（Top10_Hot_Question）    -> 各科目窗口内热点题排行榜（1 分钟窗口，科目内 Top10）
#   指标2 答题最活跃的年级（Active_Grade）        -> realtime_active_grade
#   指标3 每个科目的 Top10 热点题（Subject_id）  -> realtime_subject_hot（含 row_num 名次）
#   指标4 每位学生得分最低的题（Minscore）        -> realtime_student_min_score
# 另外：全局实时指标 realtime_edu_index、异常明细 edu_warn_log、原始数据按天落盘 HDFS（流批一体入口）
import os

import pymysql
from pyspark.sql import SparkSession, Window
from pyspark.sql.functions import (
    from_json, col, to_timestamp, count, lit, avg as _avg, sum as _sum,
    round as _round, window, date_format, row_number,
)

from edu_common import (
    RAW_SCHEMA, TIME_FORMAT, clean_condition, dirty_condition, explain_record,
    KAFKA_BOOTSTRAP, KAFKA_TOPIC, WAREHOUSE, CHECKPOINT, MYSQL_CONF,
    TOP_N, WINDOW_SECONDS, WATERMARK_DELAY,
)

# ==================== 0. Spark 初始化（YARN 集群模式） ====================
# 这里不写死 .master(...)：master 由 `spark-submit --master yarn` 决定；
# 本地调试时可以 export SPARK_MASTER="local[*]" 再跑。
_builder = SparkSession.builder \
    .appName("OnlineEduStreaming") \
    .config("spark.sql.shuffle.partitions", os.environ.get("SPARK_SHUFFLE_PARTITIONS", "8")) \
    .config("spark.hadoop.dfs.client.block.write.replace-datanode-on-failure.enable", "false") \
    .config("spark.hadoop.dfs.client.block.write.replace-datanode-on-failure.policy", "NEVER")
if os.environ.get("SPARK_MASTER"):
    _builder = _builder.master(os.environ["SPARK_MASTER"])
spark = _builder.getOrCreate()
spark.sparkContext.setLogLevel("WARN")
print("[INFO] Spark master = {}".format(spark.sparkContext.master))

# ==================== 1. 读取 Kafka ====================
kafka_df = spark.readStream \
    .format("kafka") \
    .option("kafka.bootstrap.servers", KAFKA_BOOTSTRAP) \
    .option("subscribe", KAFKA_TOPIC) \
    .option("startingOffsets", "latest") \
    .option("failOnDataLoss", "false") \
    .load()

# ==================== 2. 解析 JSON + 时间转换 ====================
parsed_df = kafka_df.selectExpr("CAST(value AS STRING) AS json_str") \
    .select(from_json(col("json_str"), RAW_SCHEMA).alias("data")) \
    .select("data.*") \
    .withColumn("answer_ts", to_timestamp(col("answer_time"), TIME_FORMAT))

# 正常流 / 脏数据流（清洗规则来自 edu_common，与离线 ETL 完全一致）
valid_df = parsed_df.filter(clean_condition(parsed_df))
dirty_df = parsed_df.filter(dirty_condition(parsed_df))

# ==================== 3. MySQL 写入工具 ====================
def _conn():
    return pymysql.connect(**MYSQL_CONF)


def _executemany(sql, data):
    """批量写 MySQL：空批次直接返回，避免无谓连接"""
    if not data:
        return
    conn = _conn()
    cur = conn.cursor()
    try:
        cur.executemany(sql, data)
        conn.commit()
    finally:
        cur.close()
        conn.close()


# ==================== 4. 各条流定义 ====================
# 4.1 全局实时指标（累计答题人次 / 平均分 / 异常条数）
def write_global_index(batch_df, batch_id):
    rows = batch_df.collect()
    if not rows:
        return
    r = rows[0]
    _executemany(
        "INSERT INTO realtime_edu_index "
        "(`current_time`, total_answer_cnt, avg_score, error_count) VALUES (NOW(), %s, %s, %s)",
        [(int(r["total_answer_cnt"] or 0), float(r["avg_score"] or 0), int(r["error_count"] or 0))]
    )


valid_stat = valid_df.select(
    lit(1).alias("answer_flag"),
    col("score").cast("int").alias("score"),
    lit(0).alias("err_flag"),
)
dirty_stat = dirty_df.select(
    lit(0).alias("answer_flag"),
    lit(0).alias("score"),
    lit(1).alias("err_flag"),
)
global_df = valid_stat.union(dirty_stat).groupBy().agg(
    _sum("answer_flag").alias("total_answer_cnt"),
    _round(_avg("score"), 2).alias("avg_score"),
    _sum("err_flag").alias("error_count"),
)

q_global = global_df.writeStream \
    .foreachBatch(write_global_index) \
    .outputMode("complete") \
    .option("checkpointLocation", CHECKPOINT + "/edu_global") \
    .trigger(processingTime="5 seconds") \
    .start()

# 4.2 指标1 + 指标3：1 分钟窗口内"各科目热点题"排行榜（科目内 Top10）
#     教材的写法是 groupBy(question_id).count().orderBy(desc).limit(10)，这里按科目分组后
#     用窗口函数取科目内 TopN，指标更完整（既得到 Top10 热点题，也得到各科目 Top10）
hot_df = valid_df \
    .withWatermark("answer_ts", WATERMARK_DELAY) \
    .groupBy(window(col("answer_ts"), WINDOW_SECONDS), col("subject_id"), col("question_id")) \
    .agg(count("*").alias("hot_count")) \
    .select(
        date_format(col("window.start"), "yyyy-MM-dd HH:mm:ss").alias("window_start"),
        "subject_id", "question_id", "hot_count",
    )


def write_subject_hot(batch_df, batch_id):
    """
    批次内是"已触发（水位线已越过）"的窗口聚合结果，属于普通 DataFrame，
    因此可以安全地使用窗口函数排名（流式 DataFrame 本身不支持 row_number）。
    """
    w = Window.partitionBy("window_start", "subject_id") \
        .orderBy(col("hot_count").desc(), col("question_id"))
    ranked = batch_df.withColumn("row_num", row_number().over(w)) \
        .filter(col("row_num") <= TOP_N)
    rows = ranked.collect()
    _executemany(
        "INSERT INTO realtime_subject_hot (window_start, subject_id, question_id, hot_count, row_num) "
        "VALUES (%s,%s,%s,%s,%s) ON DUPLICATE KEY UPDATE "
        "hot_count=VALUES(hot_count), row_num=VALUES(row_num)",
        [(r["window_start"], r["subject_id"], r["question_id"], int(r["hot_count"]), int(r["row_num"]))
         for r in rows]
    )


q_subject_hot = hot_df.writeStream \
    .foreachBatch(write_subject_hot) \
    .outputMode("append") \
    .option("checkpointLocation", CHECKPOINT + "/edu_subject_hot") \
    .trigger(processingTime="10 seconds") \
    .start()

# 4.3 指标2：答题最活跃的年级
grade_df = valid_df \
    .withWatermark("answer_ts", WATERMARK_DELAY) \
    .groupBy(window(col("answer_ts"), WINDOW_SECONDS), col("grade_id")) \
    .agg(count("*").alias("answer_cnt")) \
    .select(
        date_format(col("window.start"), "yyyy-MM-dd HH:mm:ss").alias("window_start"),
        "grade_id", "answer_cnt",
    )


def write_active_grade(batch_df, batch_id):
    rows = batch_df.collect()
    _executemany(
        "INSERT INTO realtime_active_grade (window_start, grade_id, answer_cnt) VALUES (%s,%s,%s) "
        "ON DUPLICATE KEY UPDATE answer_cnt=VALUES(answer_cnt)",
        [(r["window_start"], r["grade_id"], int(r["answer_cnt"])) for r in rows]
    )


q_active_grade = grade_df.writeStream \
    .foreachBatch(write_active_grade) \
    .outputMode("append") \
    .option("checkpointLocation", CHECKPOINT + "/edu_active_grade") \
    .trigger(processingTime="10 seconds") \
    .start()

# 4.4 指标4：每位学生得分最低的题（Minscore）
#     注意：流是持续到来的，后到的数据可能刷新最低分，所以用 MySQL 的 LEAST/IF 做"只降不升"更新
def write_min_score(batch_df, batch_id):
    w = Window.partitionBy("student_id") \
        .orderBy(col("score").asc(), col("answer_time").desc())
    min_rows = batch_df.withColumn("rn", row_number().over(w)).filter(col("rn") == 1).drop("rn")
    rows = min_rows.select("student_id", "question_id", "subject_id", "score", "answer_time").collect()
    _executemany(
        "INSERT INTO realtime_student_min_score "
        "(student_id, question_id, subject_id, min_score, answer_time, update_time) "
        "VALUES (%s,%s,%s,%s,%s,NOW()) ON DUPLICATE KEY UPDATE "
        # MySQL 按顺序执行赋值，所以先判断再更新 min_score
        "question_id = IF(VALUES(min_score) < min_score, VALUES(question_id), question_id), "
        "subject_id  = IF(VALUES(min_score) < min_score, VALUES(subject_id),  subject_id),  "
        "answer_time = IF(VALUES(min_score) < min_score, VALUES(answer_time), answer_time), "
        "min_score   = LEAST(min_score, VALUES(min_score)), "
        "update_time = NOW()",
        [(r["student_id"], r["question_id"], r["subject_id"], int(r["score"]), str(r["answer_time"]))
         for r in rows]
    )


q_min_score = valid_df.select("student_id", "question_id", "subject_id", "score", "answer_time") \
    .writeStream \
    .foreachBatch(write_min_score) \
    .outputMode("append") \
    .option("checkpointLocation", CHECKPOINT + "/edu_min_score") \
    .trigger(processingTime="5 seconds") \
    .start()

# 4.5 异常答题明细（告警列表数据源）
def write_warn_log(batch_df, batch_id):
    data = []
    for r in batch_df.collect():
        record = r.asDict()
        reasons = explain_record(record)
        data.append((record.get("student_id"), record.get("question_id"), record.get("subject_id"),
                     record.get("score"), record.get("answer_time"),
                     ",".join(reasons) if reasons else "未知"))
    _executemany(
        "INSERT INTO edu_warn_log (student_id, question_id, subject_id, score, answer_time, reason) "
        "VALUES (%s,%s,%s,%s,%s,%s)", data
    )


q_warn = dirty_df \
    .select("student_id", "question_id", "subject_id", "score", "answer_time") \
    .writeStream \
    .foreachBatch(write_warn_log) \
    .outputMode("append") \
    .option("checkpointLocation", CHECKPOINT + "/edu_warn") \
    .trigger(processingTime="5 seconds") \
    .start()

# 4.6 原始数据自动落盘 HDFS（流批一体的核心：流作业写入 ODS，离线作业再读 ODS 做 ETL）
#     先按答题时间算出分区字段 dt，再丢弃辅助列 answer_ts，保持 ODS 与 Kafka 原始结构一致
hdfs_sink_df = parsed_df \
    .withColumn("dt", date_format(col("answer_ts"), "yyyy-MM-dd")) \
    .drop("answer_ts")

q_hdfs = hdfs_sink_df.writeStream \
    .format("parquet") \
    .option("path", WAREHOUSE + "/ods_edu_answer") \
    .option("checkpointLocation", CHECKPOINT + "/edu_hdfs_sink") \
    .partitionBy("dt") \
    .outputMode("append") \
    .trigger(processingTime="1 minute") \
    .start()

print("========== 实时分析任务已全部启动 ==========")
print("1) 全局指标 -> realtime_edu_index")
print("2) 各科目热点题 Top{} -> realtime_subject_hot".format(TOP_N))
print("3) 活跃年级 -> realtime_active_grade")
print("4) 每位学生最低分题 -> realtime_student_min_score")
print("5) 异常明细 -> edu_warn_log")
print("6) 原始数据 -> {}/ods_edu_answer (按 dt 分区)".format(WAREHOUSE))

spark.streams.awaitAnyTermination()
