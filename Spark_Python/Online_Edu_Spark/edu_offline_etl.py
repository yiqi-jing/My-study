# edu_offline_etl.py
# 模块开发——离线分析学生答题情况（教材 8.7）
# 两条链路：
#   链路A（Hive 分层）：ods_edu_answer -> dwd_edu_answer_valid -> dws_edu_question_stats
#                       -> dws_edu_subject_stats -> ads_edu_subject_report（同步 MySQL）
#   链路B（教材 8.7 指标）：读 MySQL 的 t_recommended 推荐结果，用 Spark SQL 计算
#       各科目热点题目数量（hot_question_count） -> hot_question 表
#       各科目推荐题目数量（frequency）         -> frequency_question 表
import os
import sys
from datetime import datetime

import pymysql
from pyspark.sql import SparkSession
from pyspark.sql.functions import (
    col, to_timestamp, count, countDistinct, avg as _avg, round as _round,
    split, explode, trim, coalesce,
)
from pyspark.sql.types import StructType, StructField, StringType

from edu_common import (
    TIME_FORMAT, clean_condition, QUESTIONS, WAREHOUSE, MYSQL_CONF,
    MYSQL_JDBC_HOST, HOT_QUESTION_THRESHOLD,
)

# JDBC 连接：驱动版本要与 --jars 里的 mysql-connector-java 一致
#   5.1.x（课本环境自带的 mysql-connector-java-5.1.32.jar）-> com.mysql.jdbc.Driver
#   8.x                                                  -> com.mysql.cj.jdbc.Driver
# 需要换驱动时直接改环境变量，不用改代码：
#   export MYSQL_JDBC_DRIVER=com.mysql.cj.jdbc.Driver
MYSQL_JDBC_DRIVER = os.environ.get("MYSQL_JDBC_DRIVER", "com.mysql.jdbc.Driver")

# ⚠️ YARN 模式下 JDBC 是在 **executor** 上连 MySQL 的，所以地址必须是可路由的 IP，
#    绝不能用 127.0.0.1（那样只有 node1 上的容器能连上，跑到 node3 就 Connection refused）
MYSQL_JDBC_URL = os.environ.get(
    "MYSQL_JDBC_URL",
    "jdbc:mysql://{host}:{port}/{database}?useUnicode=true&characterEncoding=utf8&useSSL=false"
    .format(host=MYSQL_JDBC_HOST, port=MYSQL_CONF["port"],
            database=MYSQL_CONF["database"]))

# ==================== 0. Spark 初始化（YARN 集群模式） ====================
# 不写死 .master(...)：由 `spark-submit --master yarn` 决定，本地调试用 export SPARK_MASTER="local[*]"
_builder = SparkSession.builder \
    .appName("OnlineEduOfflineETL") \
    .config("spark.sql.shuffle.partitions", os.environ.get("SPARK_SHUFFLE_PARTITIONS", "8"))
if os.environ.get("SPARK_MASTER"):
    _builder = _builder.master(os.environ["SPARK_MASTER"])
spark = _builder.getOrCreate()
spark.sparkContext.setLogLevel("WARN")
print("[INFO] Spark master = {}".format(spark.sparkContext.master))

dt = sys.argv[1] if len(sys.argv) > 1 else datetime.now().strftime("%Y-%m-%d")
print("========== 开始处理离线数据: dt={} ==========".format(dt))


def mysql_execute_many(sql_delete, sql_insert, delete_args, insert_rows):
    """删除旧分区 + 批量写入（幂等重跑）"""
    if not insert_rows:
        return
    conn = pymysql.connect(**MYSQL_CONF)
    cur = conn.cursor()
    try:
        cur.execute(sql_delete, delete_args)
        cur.executemany(sql_insert, insert_rows)
        conn.commit()
    finally:
        cur.close()
        conn.close()


# ==================== 链路A：ODS -> DWD -> DWS -> ADS ====================
# 1) ODS -> DWD（清洗）
ods_path = "{}/ods_edu_answer/dt={}".format(WAREHOUSE, dt)
ods_df = spark.read.parquet(ods_path) \
    .withColumn("answer_ts", to_timestamp(col("answer_time"), TIME_FORMAT))

valid_df = ods_df.filter(clean_condition(ods_df)) \
    .select("student_id", "textbook_id", "grade_id", "subject_id", "chapter_id",
            "question_id", "score", "answer_time", "ts")

dwd_path = "{}/dwd_edu_answer_valid/dt={}".format(WAREHOUSE, dt)
valid_df.write.mode("overwrite").parquet(dwd_path)
print("[OK] DWD 层写入完成: {}".format(dwd_path))

# 2) DWD -> DWS（题目粒度：答题人次、平均分）
dwd_df = spark.read.parquet(dwd_path)

dws_question_df = dwd_df.groupBy("subject_id", "question_id").agg(
    count("*").alias("answer_cnt"),
    _round(_avg("score"), 2).alias("avg_score"),
)
dws_question_path = "{}/dws_edu_question_stats/dt={}".format(WAREHOUSE, dt)
dws_question_df.write.mode("overwrite").parquet(dws_question_path)
print("[OK] DWS 题目粒度写入完成: {}".format(dws_question_path))

# 3) DWD -> DWS（科目粒度：答题人次、学生数、平均分）
dws_subject_df = dwd_df.groupBy("subject_id").agg(
    count("*").alias("answer_cnt"),
    countDistinct("student_id").alias("student_cnt"),
    _round(_avg("score"), 2).alias("avg_score"),
)
dws_subject_path = "{}/dws_edu_subject_stats/dt={}".format(WAREHOUSE, dt)
dws_subject_df.write.mode("overwrite").parquet(dws_subject_path)
print("[OK] DWS 科目粒度写入完成: {}".format(dws_subject_path))

# 4) DWS -> ADS（各科目日报：热点题数量 = 答题人次超过阈值的题目数）
hot_cnt_df = dws_question_df.filter(col("answer_cnt") >= HOT_QUESTION_THRESHOLD) \
    .groupBy("subject_id").agg(count("*").alias("hot_question_count"))

ads_df = dws_subject_df.join(hot_cnt_df, on="subject_id", how="left") \
    .fillna({"hot_question_count": 0}) \
    .select("subject_id", "answer_cnt", "student_cnt", "avg_score", "hot_question_count")

ads_path = "{}/ads_edu_subject_report/dt={}".format(WAREHOUSE, dt)
ads_df.write.mode("overwrite").parquet(ads_path)
print("[OK] ADS 层写入完成: {}".format(ads_path))

# 5) ADS 同步到 MySQL（大屏离线板块）
ads_rows = [(dt, r["subject_id"], int(r["answer_cnt"]), int(r["student_cnt"]),
             float(r["avg_score"] or 0), int(r["hot_question_count"]))
            for r in ads_df.collect()]
mysql_execute_many(
    "DELETE FROM ads_edu_subject_report WHERE dt=%s",
    "INSERT INTO ads_edu_subject_report "
    "(dt, subject_id, answer_cnt, student_cnt, avg_score, hot_question_count) "
    "VALUES (%s,%s,%s,%s,%s,%s)",
    (dt,), ads_rows,
)
print("[OK] ADS 已同步 MySQL ads_edu_subject_report，共 {} 条".format(len(ads_rows)))

# ==================== 链路B：MySQL t_recommended -> 教材 8.7 两个指标 ====================
# 说明：Spark 读 MySQL 需要 mysql-connector-java 驱动，提交时用 --jars 指定
REC_SCHEMA = StructType([
    StructField("student_id", StringType()),
    StructField("subject_id", StringType()),
    StructField("recommendations", StringType()),
])


def read_recommended_by_pymysql():
    """
    driver 侧读取（pymysql）：不经过 executor，不依赖 --jars 和 MySQL 远程权限，
    是 JDBC 读不动时的兜底方案。数据量很小（几千行），放 driver 内存完全没问题。
    """
    conn = pymysql.connect(**MYSQL_CONF)
    cur = None
    try:
        cur = conn.cursor()
        cur.execute("SELECT student_id, subject_id, recommendations FROM t_recommended")
        rows = [(r[0], r[1], r[2]) for r in cur.fetchall()]
    finally:
        if cur is not None:
            cur.close()
        conn.close()
    return spark.createDataFrame(rows, REC_SCHEMA), len(rows)


print("读取 MySQL 推荐结果表 edu_py.t_recommended ...")
print("[INFO] JDBC URL = {}".format(MYSQL_JDBC_URL))

rec_df, rec_count = None, 0
try:
    rec_df = spark.read.format("jdbc") \
        .option("url", MYSQL_JDBC_URL) \
        .option("dbtable", "t_recommended") \
        .option("user", MYSQL_CONF["user"]) \
        .option("password", MYSQL_CONF["password"]) \
        .option("driver", MYSQL_JDBC_DRIVER) \
        .load() \
        .cache()
    # 早点触发一次 action：JDBC 连接失败会在这里暴露（而不是到后面 show 时才炸）
    rec_count = rec_df.count()
    print("[OK] JDBC 读取成功，条数: {}".format(rec_count))
except Exception as e:
    first_line = str(e).splitlines()[0] if str(e) else repr(e)
    print("[WARN] JDBC 读取失败: {}".format(first_line))
    print("       常见原因：1) URL 用了 127.0.0.1，executor(如 node3) 连不上本机 MySQL；"
          "2) MySQL 未允许 root 远程登录；3) 3306 被防火墙拦；4) --jars 驱动缺失")
    rec_df = None

if rec_df is None:
    print("[INFO] 自动回退到 pymysql 在 driver 侧读取 ...")
    rec_df, rec_count = read_recommended_by_pymysql()
    print("[OK] pymysql 读取成功，条数: {}".format(rec_count))

if rec_count == 0:
    print("[WARN] t_recommended 为空：请先运行 edu_recommend.py，否则离线两个指标会为空")

# 题目维度表：用 edu_common.QUESTIONS 把"推荐出来的题目"翻译成它自己的科目
dim_df = spark.createDataFrame([(q, s) for q, s in QUESTIONS.items()],
                              ["question_id", "dim_subject"])

# 推荐结果里 recommendations 是逗号分隔的题目列表，先炸开成明细
detail_df = rec_df.select("student_id", "subject_id", "recommendations") \
    .withColumn("rec_question_id", explode(split(col("recommendations"), ","))) \
    .withColumn("rec_question_id", trim(col("rec_question_id"))) \
    .filter(col("rec_question_id") != "")

detail_df = detail_df.join(dim_df, detail_df.rec_question_id == dim_df.question_id, "left") \
    .withColumn("subject_key", coalesce(col("dim_subject"), col("subject_id")))

# 指标1：各科目热点题目数量（hot_question_count）= 该科目被推荐过的不同题目数
hot_question_df = detail_df.groupBy(col("subject_key").alias("subject_id")) \
    .agg(countDistinct("rec_question_id").alias("hot_question_count"))

print("\n各科目热点题目数量")
hot_question_df.orderBy(col("hot_question_count").desc()).show(truncate=False)

# 指标2：各科目推荐题目数量（frequency）= 该科目被推荐的总次数
frequency_df = detail_df.groupBy(col("subject_key").alias("subject_id")) \
    .agg(count("*").alias("frequency"))

print("各科目推荐题目数量")
frequency_df.orderBy(col("frequency").desc()).show(truncate=False)

# 6) 写入 MySQL 的 hot_question / frequency_question（大屏与 FineBI 的数据源）
hot_rows = [(r["subject_id"], int(r["hot_question_count"])) for r in hot_question_df.collect()]
freq_rows = [(r["subject_id"], int(r["frequency"])) for r in frequency_df.collect()]

conn = pymysql.connect(**MYSQL_CONF)
cur = conn.cursor()
try:
    cur.execute("DELETE FROM hot_question")
    cur.executemany("INSERT INTO hot_question (subject_id, hot_question_count) VALUES (%s,%s)",
                    hot_rows)
    cur.execute("DELETE FROM frequency_question")
    cur.executemany("INSERT INTO frequency_question (subject_id, frequency) VALUES (%s,%s)",
                    freq_rows)
    conn.commit()
finally:
    cur.close()
    conn.close()

print("[OK] 各科目热点题数量已写入 hot_question，共 {} 条".format(len(hot_rows)))
print("[OK] 各科目推荐题数量已写入 frequency_question，共 {} 条".format(len(freq_rows)))
print("========== 离线分析执行完毕 ==========")
spark.stop()
