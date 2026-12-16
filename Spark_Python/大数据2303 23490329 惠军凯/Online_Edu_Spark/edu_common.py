# -*- coding: utf-8 -*-
# edu_common.py
# 流批一体公共模块：维度数据、Schema、清洗规则、阈值、集群连接信息、模拟数据生成
# 实时 Structured Streaming / 离线 SparkSQL ETL / ALS 推荐模型 / Kafka 生产者 共用本模块，
# 保证"同一份口径、同一份维度"，充分体现流批一体（对应教材 8.3~8.7）。

import bisect
import os
import random
import time
import zlib
from datetime import datetime

try:  # 允许在没有 Spark 的环境下复用维度/模拟数据（例如本地造数据、单测）
    from pyspark.sql.types import StructType, StructField, StringType, IntegerType, LongType
except ImportError:  # pragma: no cover
    StructType = StructField = StringType = IntegerType = LongType = None


def _stable_ratio(text):
    """稳定哈希到 0~1：让同一学生/题目在不同进程中的"水平/热度"保持一致，ALS 才有规律可学"""
    return (zlib.crc32(str(text).encode("utf-8")) % 1000) / 1000.0


# ==================== 1. 集群连接信息（可用环境变量覆盖，不改代码） ====================
# 集群节点（与 /etc/hosts 对应）：
#   node1 = 192.168.88.151   NameNode / Kafka Broker / MySQL / Redis
#   node2 = 192.168.88.152   DataNode / Kafka Broker
#   export KAFKA_BOOTSTRAP=node1:9092,node2:9092       # 也可以直接用 IP 192.168.88.151:9092
#   export HDFS_BASE=hdfs://node1:9000                 # 或 hdfs://192.168.88.151:9000
#   export MYSQL_HOST=node1 MYSQL_PASSWORD=hadoop
#   export REDIS_HOST=node1 REDIS_PASSWORD=
KAFKA_BOOTSTRAP = os.environ.get("KAFKA_BOOTSTRAP", "192.168.88.151:9092")   # Kafka 集群地址（node1:9092）
KAFKA_TOPIC = os.environ.get("KAFKA_TOPIC", "spark-edu")                     # 教材 8.4.2 的 Topic
HDFS_BASE = os.environ.get("HDFS_BASE", "hdfs://192.168.88.151:9000")        # HDFS NameNode（node1）
HIVE_DB = os.environ.get("HIVE_DB", "edu_py_hive")                           # Hive 库名
WAREHOUSE = HDFS_BASE + "/user/hive/warehouse/" + HIVE_DB + ".db"
CHECKPOINT = HDFS_BASE + "/checkpoint"            # 各流任务 checkpoint 根目录

# 数据库账号：MySQL 为 root / hadoop（库 edu_py，需先执行 edu_mysql_init.sql）
MYSQL_CONF = dict(
    host=os.environ.get("MYSQL_HOST", "127.0.0.1"),
    port=int(os.environ.get("MYSQL_PORT", 3306)),
    user=os.environ.get("MYSQL_USER", "root"),
    password=os.environ.get("MYSQL_PASSWORD", "hadoop"),
    database=os.environ.get("MYSQL_DB", "edu_py"),
    charset="utf8mb4",
)

# Spark 用 JDBC 读写 MySQL 时，连接是在 **executor** 上建立的（YARN 下可能落在 node2/node3），
# 所以这个地址必须是集群内可路由的 IP，绝不能用 127.0.0.1，否则只有 node1 上的容器连得上。
MYSQL_JDBC_HOST = os.environ.get("MYSQL_JDBC_HOST", "192.168.88.151")

REDIS_CONF = dict(
    host=os.environ.get("REDIS_HOST", "192.168.88.151"),
    port=int(os.environ.get("REDIS_PORT", 6379)),
    db=int(os.environ.get("REDIS_DB", 0)),
    password=os.environ.get("REDIS_PASSWORD") or None,
    decode_responses=True,
)
REDIS_MODEL_PATH_KEY = "edu:als:model_path"       # 推荐模型路径（教材 8.6 STEP01）
REDIS_ITEM_LABELS_KEY = "edu:als:item_labels"     # 题目ID的索引映射（item_id -> question_id）
REDIS_RMSE_KEY = "edu:als:rmse"                   # 模型误差

DEFAULT_MODEL_PATH = HDFS_BASE + "/edu_model/als_pipeline"


# ==================== 2. 维度数据（教材中的"ID"体系） ====================
# 科目：教材 8.4.1 数据里的 subject_id 形如"科目ID_1_数学"
SUBJECTS = {
    "科目ID_1_数学": "数学",
    "科目ID_2_语文": "语文",
    "科目ID_3_英语": "英语",
}
SUBJECT_WHITELIST = list(SUBJECTS.keys())

# 各科目整体热度（模拟"英语题更受关注、语文相对冷"的真实差异）
SUBJECT_POPULARITY = {
    "科目ID_1_数学": 1.15,
    "科目ID_2_语文": 0.85,
    "科目ID_3_英语": 1.00,
}

# 年级：教材 8.6/8.7 图表中的"年级ID_1"
GRADES = ["年级ID_1", "年级ID_2", "年级ID_3", "年级ID_4", "年级ID_5", "年级ID_6"]
GRADE_WHITELIST = list(GRADES)

# 教材、章节
TEXTBOOKS = ["教材ID_1", "教材ID_2"]
TEXTBOOK_WHITELIST = list(TEXTBOOKS)
CHAPTERS = ["章节ID_chapter_{}".format(i) for i in range(1, 6)]
CHAPTER_WHITELIST = list(CHAPTERS)

# 学生：学生ID_1 ~ 学生ID_50
STUDENTS = ["学生ID_{}".format(i) for i in range(1, 51)]
STUDENT_WHITELIST = list(STUDENTS)

# 题目：题目ID_1 ~ 题目ID_180，每个科目 60 道题
#   数学 题目ID_1 ~ 题目ID_60
#   语文 题目ID_61 ~ 题目ID_120
#   英语 题目ID_121 ~ 题目ID_180
# QUESTIONS 是"题目 -> 科目"维表，实时推荐、离线分析都要用它把题目翻译成科目
QUESTION_NUM_PER_SUBJECT = 60
QUESTIONS = {}
for _i in range(1, QUESTION_NUM_PER_SUBJECT * len(SUBJECT_WHITELIST) + 1):
    _subj = SUBJECT_WHITELIST[(_i - 1) // QUESTION_NUM_PER_SUBJECT]
    QUESTIONS["题目ID_{}".format(_i)] = _subj
QUESTION_WHITELIST = list(QUESTIONS.keys())


# 题目热度权重：让"热点题"和"冷门题"同时存在（否则每题答题量平均，离线热点指标就没有区分度）
# 权重 = 科目热度 × (1 + 3 × 随机稳定值^3)，取值约 1 ~ 4
_QUESTION_IDS = []
_QUESTION_CUM = []
_total_weight = 0.0
for _q in QUESTION_WHITELIST:
    _total_weight += SUBJECT_POPULARITY[QUESTIONS[_q]] * (1 + 3 * (_stable_ratio(_q) ** 3))
    _QUESTION_IDS.append(_q)
    _QUESTION_CUM.append(_total_weight)


def pick_question(rnd):
    """按热度权重随机选一道题（用累积权重 + 二分查找，比 random.choices 更可控）"""
    x = rnd.random() * _total_weight
    idx = bisect.bisect_left(_QUESTION_CUM, x)
    return _QUESTION_IDS[min(idx, len(_QUESTION_IDS) - 1)]


# ==================== 3. 阈值与参数 ====================
SCORE_MIN, SCORE_MAX = 0, 10      # 单题满分 10 分，越界即异常
TOP_N = 10                        # Top10 热点题 / 推荐 Top10
HOT_QUESTION_THRESHOLD = 10       # 离线 ADS：某题答题人次 >= 该值才算"热点题"
WINDOW_SECONDS = "1 minute"       # 实时窗口粒度（演示友好：1 分钟窗口，约 3 分钟就能看到首批结果）
WATERMARK_DELAY = "2 minutes"     # 水位线，允许乱序 2 分钟（窗口关闭后这批数据才落 MySQL）
DIRTY_RATE = 0.05                 # 模拟数据中异常数据占比
ALS_RANK = 10                     # 隐因子维度
ALS_MAX_ITER = 10
ALS_REG_PARAM = 0.01

# 异常类型（模拟数据注入 & 日志展示用）
ANOMALY_TYPES = ["分数越界", "科目非法", "年级非法", "题目非法", "时间非法", "学生为空"]


# ==================== 4. ODS 原始层 Schema（Kafka value 的 JSON 结构） ====================
# 与教材 8.4.1 模拟生成的数据字段完全一致：
# {"student_id","textbook_id","grade_id","subject_id","chapter_id",
#  "question_id","score","answer_time","ts"}
RAW_SCHEMA = None
if StructType is not None:
    RAW_SCHEMA = StructType([
        StructField("student_id", StringType()),
        StructField("textbook_id", StringType()),
        StructField("grade_id", StringType()),
        StructField("subject_id", StringType()),
        StructField("chapter_id", StringType()),
        StructField("question_id", StringType()),
        StructField("score", IntegerType()),
        StructField("answer_time", StringType()),
        StructField("ts", LongType()),
    ])

# 时间格式：Spark 侧 yyyy-MM-dd HH:mm:ss，Python 侧 %Y-%m-%d %H:%M:%S
TIME_FORMAT = "yyyy-MM-dd HH:mm:ss"
PY_TIME_FORMAT = "%Y-%m-%d %H:%M:%S"


# ==================== 5. 清洗规则（流批共用，保证口径一致） ====================
def clean_condition(df, ts_col="answer_ts"):
    """
    正常数据条件（ODS -> DWD）。异常规则：
      1) 分数越界：score < 0 或 score > 10
      2) 科目不在白名单（科目ID_9_化学 之类）
      3) 年级不在白名单（年级ID_9 之类）
      4) 题目不在白名单（题目ID_999 之类）
      5) 答题时间无法解析（answer_ts 为 null）
      6) 学生ID为空
    离线 ETL 与实时流同时调用本函数，保证两条链路的清洗口径完全相同。
    """
    from pyspark.sql.functions import col
    return (
        (col("score").isNotNull())
        & (col("score") >= SCORE_MIN)
        & (col("score") <= SCORE_MAX)
        & (col("subject_id").isin(SUBJECT_WHITELIST))
        & (col("grade_id").isin(GRADE_WHITELIST))
        & (col("question_id").isin(QUESTION_WHITELIST))
        & (col("student_id").isNotNull())
        & (col(ts_col).isNotNull())
    )


def dirty_condition(df, ts_col="answer_ts"):
    """
    异常数据条件（与 clean_condition 互补），用于异常明细流。
    注意：字段为 NULL 时 clean_condition 会得到 null，直接用 ~ 会两边都匹配不上，
    因此按"非真即异常"处理（null 也算异常），保证每条数据必属于其中一条流。
    """
    from pyspark.sql.functions import col
    clean = clean_condition(df, ts_col)
    return clean.isNull() | ~clean


# ==================== 6. Python 侧异常解释（生产者打印 + 异常日志落库） ====================
def _time_valid(text):
    try:
        datetime.strptime(str(text), PY_TIME_FORMAT)
        return True
    except Exception:
        return False


def _score_valid(score):
    try:
        return SCORE_MIN <= int(score) <= SCORE_MAX
    except Exception:
        return False


def explain_record(record):
    """
    返回异常原因列表，正常数据返回空列表。
    与 Spark 侧 clean_condition 一一对应，用于 edu_warn_log 的 reason 字段。
    """
    reasons = []
    if not record.get("student_id"):
        reasons.append("学生ID为空")
    if not _score_valid(record.get("score")):
        reasons.append("分数越界")
    if record.get("subject_id") not in SUBJECT_WHITELIST:
        reasons.append("科目非法")
    if record.get("grade_id") not in GRADE_WHITELIST:
        reasons.append("年级非法")
    if record.get("question_id") not in QUESTION_WHITELIST:
        reasons.append("题目非法")
    if not _time_valid(record.get("answer_time")):
        reasons.append("时间非法")
    return reasons


# ==================== 7. 模拟数据生成（教材 8.4.1 Simulator_Data） ====================
def _make_score(student_id, question_id, rnd):
    """
    分数 = 学生水平 × (1 - 题目难度) + 随机扰动，映射到 0~10 分。
    这样"水平高的学生得分高、难题得分低"，ALS 才有可训练的信号。
    """
    ability = _stable_ratio(student_id)        # 0~1 学生水平
    difficulty = _stable_ratio(question_id)    # 0~1 题目难度
    base = 0.55 * ability + 0.45 * rnd.random()
    score = int(round(10 * base * (1 - 0.5 * difficulty)))
    return max(SCORE_MIN, min(SCORE_MAX, score))


def mock_answer_record(rnd=None, dirty_rate=DIRTY_RATE):
    """
    生成一条模拟答题数据（字段与教材 8.4.1 输出一致）。
    dirty_rate=0 时只产生正常数据，用于 ALS 训练集。
    """
    rnd = rnd or random
    question_id = pick_question(rnd)                  # 按热度选题目
    record = {
        "student_id": rnd.choice(STUDENT_WHITELIST),
        "textbook_id": rnd.choice(TEXTBOOK_WHITELIST),
        "grade_id": rnd.choice(GRADE_WHITELIST),
        "subject_id": QUESTIONS[question_id],         # 科目由题目维度决定，保证口径正确
        "chapter_id": rnd.choice(CHAPTER_WHITELIST),
        "question_id": question_id,
        "score": 0,
        "answer_time": datetime.now().strftime(PY_TIME_FORMAT),
        "ts": int(time.time()),
    }
    record["score"] = _make_score(record["student_id"], question_id, rnd)

    # 按比例注入异常数据（教材：字段越多可分析维度越多，脏数据也越多）
    if rnd.random() < dirty_rate:
        anomaly = rnd.choice(ANOMALY_TYPES)
        if anomaly == "分数越界":
            record["score"] = rnd.choice([-1, 11, 99])
        elif anomaly == "科目非法":
            record["subject_id"] = "科目ID_9_化学"
        elif anomaly == "年级非法":
            record["grade_id"] = "年级ID_9"
        elif anomaly == "题目非法":
            record["question_id"] = "题目ID_999"
        elif anomaly == "时间非法":
            record["answer_time"] = "2026-13-45 99:99:99"
        elif anomaly == "学生为空":
            record["student_id"] = ""
    return record


def mock_answer_records(count, dirty_rate=0.0, seed=None):
    """批量生成模拟数据（ALS 训练集、无集群时的演示数据都用它）"""
    rnd = random.Random(seed) if seed is not None else random
    return [mock_answer_record(rnd=rnd, dirty_rate=dirty_rate) for _ in range(count)]


# 训练集专用 Schema（模拟数据 -> DataFrame）
TRAIN_SCHEMA = None
if StructType is not None:
    TRAIN_SCHEMA = StructType([
        StructField("student_id", StringType()),
        StructField("textbook_id", StringType()),
        StructField("grade_id", StringType()),
        StructField("subject_id", StringType()),
        StructField("chapter_id", StringType()),
        StructField("question_id", StringType()),
        StructField("score", IntegerType()),
        StructField("answer_time", StringType()),
        StructField("ts", LongType()),
    ])


def mysql_conn():
    """统一的 MySQL 连接（实时流、离线 ETL、演示脚本共用）"""
    import pymysql
    return pymysql.connect(**MYSQL_CONF)


# ⚠️ 这里故意不写 `if __name__ == "__main__":`
#    原因：若用 `spark-submit --py-files edu_common.py` 提交，Spark 会把 edu_common.py 当成主脚本执行，
#    控制台只打印几行自测信息然后直接退出，真正的 ETL/流任务根本不跑（很坑，且没有报错）。
# 需要自测时用显式调用，不影响任何提交方式：
#   python3 -c "import edu_common as c; print(len(c.QUESTION_WHITELIST), len(c.STUDENT_WHITELIST)); \
#               print(c.mock_answer_records(3, 0.6, 1))"
def _selftest():
    """本地自测：维度规模 + 模拟数据样例（python3 -c "import edu_common as c; c._selftest()"）"""
    print("科目数: {}, 年级数: {}, 题目数: {}, 学生数: {}".format(
        len(SUBJECT_WHITELIST), len(GRADE_WHITELIST),
        len(QUESTION_WHITELIST), len(STUDENT_WHITELIST)))
    for r in mock_answer_records(3, dirty_rate=0.6, seed=1):
        print(r, "->", explain_record(r))
