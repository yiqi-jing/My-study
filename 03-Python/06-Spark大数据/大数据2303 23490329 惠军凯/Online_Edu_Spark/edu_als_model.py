# edu_als_model.py
# 模块开发——实时推荐题目（教材 8.6 STEP02：训练样本数据得到推荐模型）
# 流程：取训练数据 -> StringIndexer 编码 -> Spark MLlib ALS 训练 -> 评估 RMSE
#       -> 模型存 HDFS/本地 -> 模型路径与题目索引写入 Redis（供实时推荐任务读取）
import json
import os
import time

from pyspark.ml import Pipeline
from pyspark.ml.evaluation import RegressionEvaluator
from pyspark.ml.feature import StringIndexer
from pyspark.ml.recommendation import ALS
from pyspark.sql import SparkSession
from pyspark.sql.functions import col, to_timestamp, avg as _avg, count

import redis

from edu_common import (
    TRAIN_SCHEMA, TIME_FORMAT, clean_condition, mock_answer_records,
    WAREHOUSE, DEFAULT_MODEL_PATH, REDIS_CONF,
    REDIS_MODEL_PATH_KEY, REDIS_ITEM_LABELS_KEY, REDIS_RMSE_KEY,
    ALS_RANK, ALS_MAX_ITER, ALS_REG_PARAM, TOP_N,
)

MODEL_PATH = DEFAULT_MODEL_PATH       # 模型保存路径（HDFS，YARN 下各节点都能访问）

# ==================== 0. Spark 初始化（YARN 集群模式） ====================
# 不写死 .master(...)：由 `spark-submit --master yarn` 决定，本地调试用 export SPARK_MASTER="local[*]"
_builder = SparkSession.builder \
    .appName("OnlineEduALSModeling") \
    .config("spark.sql.shuffle.partitions", os.environ.get("SPARK_SHUFFLE_PARTITIONS", "8"))
if os.environ.get("SPARK_MASTER"):
    _builder = _builder.master(os.environ["SPARK_MASTER"])
spark = _builder.getOrCreate()
spark.sparkContext.setLogLevel("WARN")
print("[INFO] Spark master = {}".format(spark.sparkContext.master))


# ==================== 1. 准备训练数据 ====================
def load_from_ods():
    """
    优先读取实时流落盘的 ODS（真实链路）：流作业把原始数据写到 ods_edu_answer/dt=yyyy-MM-dd，
    这里读出后复用 clean_condition 清洗，得到与学生真实行为一致的训练集。
    """
    ods = spark.read.parquet(WAREHOUSE + "/ods_edu_answer")
    parsed = ods.withColumn("answer_ts", to_timestamp(col("answer_time"), TIME_FORMAT))
    train = parsed.filter(clean_condition(parsed)) \
        .select("student_id", "question_id", "score")
    return train


def load_from_mock(n=3000):
    """兜底方案：没有 HDFS 数据时，用 edu_common 的模拟数据现场生成训练集"""
    records = mock_answer_records(n, dirty_rate=0.0, seed=2023)
    rows = [(r["student_id"], r["textbook_id"], r["grade_id"], r["subject_id"], r["chapter_id"],
             r["question_id"], r["score"], r["answer_time"], r["ts"]) for r in records]
    df = spark.createDataFrame(rows, TRAIN_SCHEMA)
    return df.select("student_id", "question_id", "score")


try:
    train_df = load_from_ods()
    if train_df.rdd.isEmpty():
        raise ValueError("ODS 无数据")
    print("[OK] 使用 HDFS ODS 数据训练，样本数: {}".format(train_df.count()))
except Exception as e:
    print("[WARN] 读取 ODS 失败({})，改用本地模拟数据训练".format(e))
    train_df = load_from_mock()
    print("[OK] 使用模拟数据训练，样本数: {}".format(train_df.count()))

# 同一学生对同一题可能答多次，先去重（按平均分），避免 ALS 训练被重复样本带偏
train_df = train_df.groupBy("student_id", "question_id") \
    .agg(_avg("score").alias("score"), count("*").alias("cnt")) \
    .withColumn("score", col("score").cast("float")) \
    .select("student_id", "question_id", "score")
print("[OK] 去重后样本数: {}".format(train_df.count()))

# ==================== 2. 训练 ALS 推荐模型 ====================
# ALS 只认数值型 id：先把学生ID、题目ID 编码成 0~n 的整数
student_indexer = StringIndexer(inputCol="student_id", outputCol="user_id", handleInvalid="keep")
item_indexer = StringIndexer(inputCol="question_id", outputCol="item_id", handleInvalid="keep")

als = ALS(
    userCol="user_id",
    itemCol="item_id",
    ratingCol="score",
    rank=ALS_RANK,
    maxIter=ALS_MAX_ITER,
    regParam=ALS_REG_PARAM,
    nonnegative=True,
    coldStartStrategy="drop",   # 评估时丢掉冷启动（无预测值）的样本
    seed=2023,
)

pipeline = Pipeline(stages=[student_indexer, item_indexer, als])
model = pipeline.fit(train_df)

# ==================== 3. 模型评估（RMSE） ====================
evaluator = RegressionEvaluator(metricName="rmse", labelCol="score", predictionCol="prediction")
rmse = evaluator.evaluate(model.transform(train_df))
print("推荐模型误差评估: {}".format(rmse))

# ==================== 4. 为每位学生生成 Top10 推荐（教材 8.6 输出样式） ====================
als_model = model.stages[-1]
item_labels = model.stages[1].labels          # 下标即 item_id，值为"题目ID_x"
student_labels = model.stages[0].labels

recs = als_model.recommendForAllUsers(TOP_N)
rec_map = {}
for row in recs.collect():
    rec_map[int(row["user_id"])] = [int(x["item_id"]) for x in row["recommendations"]]

print("\n---------- 每位学生的 Top{} 推荐题目 ----------".format(TOP_N))
for idx, student_id in enumerate(student_labels):
    items = rec_map.get(idx, [])
    print("学生ID: {}, 推荐题目: {}".format(
        student_id, [item_labels[i] if i < len(item_labels) else i for i in items]))

# ==================== 5. 模型落地：HDFS + Redis ====================
model.write().overwrite().save(MODEL_PATH)
print("\n[OK] 推荐模型已保存: {}".format(MODEL_PATH))

# 实时推荐任务通过 Redis 读取模型路径与题目索引，避免每次从磁盘/ HDFS 全量加载
r = redis.Redis(**REDIS_CONF)
r.set(REDIS_MODEL_PATH_KEY, MODEL_PATH)
r.set(REDIS_ITEM_LABELS_KEY, json.dumps(item_labels, ensure_ascii=False))
r.set(REDIS_RMSE_KEY, rmse)
r.hset("edu:als:meta", mapping={
    "model_path": MODEL_PATH,
    "rank": ALS_RANK,
    "user_count": len(student_labels),
    "item_count": len(item_labels),
    "rmse": rmse,
    "train_time": time.strftime("%Y-%m-%d %H:%M:%S"),
})
print("[OK] 模型路径信息已保存到 Redis: {} = {}".format(REDIS_MODEL_PATH_KEY, MODEL_PATH))
print("[OK] 题目索引已保存到 Redis: {} (共 {} 个题目)".format(REDIS_ITEM_LABELS_KEY, len(item_labels)))

spark.stop()
