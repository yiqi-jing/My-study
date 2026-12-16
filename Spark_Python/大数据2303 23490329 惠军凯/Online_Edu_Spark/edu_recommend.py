# edu_recommend.py
# 模块开发——实时推荐题目（教材 8.6 STEP03）
# 逻辑：流式读取 Kafka -> 找出每位学生当前得分最低的题 -> 用 Redis 中记录的 ALS 模型
#       为每位学生推荐 Top10 题目 -> 结果写入 MySQL 的 t_recommended 表。
import json
import os
import pymysql
import redis
from pyspark.ml import PipelineModel
from pyspark.sql import SparkSession, Window
from pyspark.sql.functions import from_json, col, to_timestamp, row_number
from edu_common import (
    RAW_SCHEMA, TIME_FORMAT, clean_condition,
    KAFKA_BOOTSTRAP, KAFKA_TOPIC, CHECKPOINT, MYSQL_CONF,
    REDIS_CONF, REDIS_MODEL_PATH_KEY, REDIS_ITEM_LABELS_KEY,
    DEFAULT_MODEL_PATH, TOP_N,
)

# ==================== 0. Spark 初始化（YARN 集群模式） ====================
# 不写死 .master(...)：由 `spark-submit --master yarn` 决定，本地调试用 export SPARK_MASTER="local[*]"
_builder = SparkSession.builder \
    .appName("OnlineEduStreamingRecommend") \
    .config("spark.sql.shuffle.partitions", os.environ.get("SPARK_SHUFFLE_PARTITIONS", "8"))
if os.environ.get("SPARK_MASTER"):
    _builder = _builder.master(os.environ["SPARK_MASTER"])
spark = _builder.getOrCreate()
spark.sparkContext.setLogLevel("WARN")
print("[INFO] Spark master = {}".format(spark.sparkContext.master))

# ==================== 1. 从 Redis 取出模型路径 / 题目索引 ====================
# 关键修复：显式指定 host / password / decode_responses，覆盖 REDIS_CONF 里可能缺的配置
r = redis.Redis(**{
    **REDIS_CONF,
    "host": "192.168.88.151",   # 与 redis-server 监听地址一致
    "port": 6379,
    "password": "123456",       # 上一步 CONFIG SET requirepass 设置的密码
    "decode_responses": True,   # 让 r.get(...) 直接返回 str，方便 json.loads
})

model_path = r.get(REDIS_MODEL_PATH_KEY) or DEFAULT_MODEL_PATH
print("[OK] 从 Redis 读取到推荐模型路径: {}".format(model_path))

_labels = json.loads(r.get(REDIS_ITEM_LABELS_KEY) or "[]")
if not _labels:
    print("[WARN] Redis 中未找到题目索引({})，请先运行 edu_als_model.py".format(REDIS_ITEM_LABELS_KEY))

def _labels_of():
    """延迟加载题目索引：item_id -> 题目ID"""
    global _labels
    if not _labels:
        _labels = json.loads(r.get(REDIS_ITEM_LABELS_KEY) or "[]")
    return _labels

# 模型只加载一次（模块级缓存），避免每个批次重复读 HDFS
_model = PipelineModel.load(model_path)
print("[OK] 推荐模型（PipelineModel）加载完成")

def recommend_batch(batch_df, batch_id):
    """批次处理：最低分题 -> ALS 推荐 Top10 -> 写 t_recommended"""
    # 1) 每位学生当前批次里得分最低的题（分数相同取更晚的一次答题）
    w = Window.partitionBy("student_id").orderBy(col("score").asc(), col("answer_time").desc())
    min_rows = batch_df.withColumn("rn", row_number().over(w)).filter(col("rn") == 1).drop("rn")
    if min_rows.rdd.isEmpty():
        return
    # 2) Pipeline 里含两个 StringIndexer，transform 之后会多出 user_id / item_id
    scored = _model.transform(min_rows)
    # 3) 用 ALS 为这批学生批量推荐 TopN 题目（StringIndexer 输出 double，这里显式转 int）
    als_model = _model.stages[-1]
    users = scored.select(col("user_id").cast("int").alias("user_id")).distinct()
    recs = als_model.recommendForUserSubset(users, TOP_N)
    labels = _labels_of()
    rec_map = {}
    for row in recs.collect():
        items = [int(x["item_id"]) for x in row["recommendations"]]
        rec_map[int(row["user_id"])] = [labels[i] if i < len(labels) else "题目ID_{}".format(i)
                                        for i in items]
    # 4) 组装最终结果：学生 + 最低分题 + 推荐题目列表（过滤掉刚刚答错的这道题）
    data = []
    cold_start = 0
    for row in scored.collect():
        items = [q for q in rec_map.get(int(row["user_id"]), []) if q != row["question_id"]][:TOP_N]
        if not items:
            cold_start += 1
        data.append((
            row["student_id"], row["textbook_id"], row["grade_id"], row["subject_id"],
            row["chapter_id"], row["question_id"], int(row["score"]), str(row["answer_time"]),
            int(row["ts"] or 0), ",".join(items),
        ))
    if data:
        conn = pymysql.connect(**MYSQL_CONF)
        cur = conn.cursor()
        try:
            cur.executemany(
                "INSERT INTO t_recommended "
                "(student_id, textbook_id, grade_id, subject_id, chapter_id, question_id, "
                " score, answer_time, ts, recommendations) "
                "VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)", data)
            conn.commit()
        finally:
            cur.close()
            conn.close()
    print("[Batch {}] 推荐 {} 条，冷启动(无推荐) {} 条".format(batch_id, len(data), cold_start))

# ==================== 2. 读取 Kafka + 清洗 + 实时推荐 ====================
kafka_df = spark.readStream \
    .format("kafka") \
    .option("kafka.bootstrap.servers", KAFKA_BOOTSTRAP) \
    .option("subscribe", KAFKA_TOPIC) \
    .option("startingOffsets", "latest") \
    .option("failOnDataLoss", "false") \
    .load()

parsed_df = kafka_df.selectExpr("CAST(value AS STRING) AS json_str") \
    .select(from_json(col("json_str"), RAW_SCHEMA).alias("data")) \
    .select("data.*") \
    .withColumn("answer_ts", to_timestamp(col("answer_time"), TIME_FORMAT))

valid_df = parsed_df.filter(clean_condition(parsed_df)) \
    .select("student_id", "textbook_id", "grade_id", "subject_id", "chapter_id",
            "question_id", "score", "answer_time", "ts")

query = valid_df.writeStream \
    .foreachBatch(recommend_batch) \
    .outputMode("append") \
    .option("checkpointLocation", CHECKPOINT + "/edu_recommend") \
    .trigger(processingTime="10 seconds") \
    .start()

print("========== 实时推荐任务已启动，结果写入 edu_py.t_recommended ==========")
query.awaitTermination()
