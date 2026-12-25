# 运行位置：VM1（三节点集群，上传后运行）/ 宿主机 WSL（单机 local）
"""
公共解析层（access / login 两条流共用）

设计要点（论文 4.2 可写）：
  - 只用一种正则吃 nginx 与 Apache 的 combined 格式，rt= 为可选后缀，
    因此同一份代码可直接跑自建日志与 AIT-LDS 的 access.log。
  - 时间戳不用 to_timestamp 的 %b（月份英文缩写），因为中文 Windows/JVM
    区域设置下会解析失败；这里自己查表，彻底规避区域依赖。
  - URL 模板化是"路径熵"有意义的前提：/user/123 与 /user/456 必须归为同一模板。
"""

import math
import re
from collections import Counter
from datetime import datetime, timedelta, timezone

from pyspark.sql import SparkSession
from pyspark.sql import functions as F
from pyspark.sql.types import (BooleanType, DoubleType, IntegerType, LongType, StringType,
                               StructField, StructType, TimestampType)

TZ = timezone(timedelta(hours=8))

# ---------------------------------------------------------------- 信封结构
# Filebeat 的 Kafka 输出是 JSON 信封；回放器写出的信封字段与其保持一致
ENVELOPE_SCHEMA = StructType([
    StructField("message", StringType(), True),
    StructField("log_type", StringType(), True),
    StructField("@timestamp", StringType(), True),
])

LOGIN_SCHEMA = StructType([
    StructField("ts", StringType(), True),
    StructField("ts_epoch", DoubleType(), True),
    StructField("event", StringType(), True),
    StructField("ip", StringType(), True),
    StructField("user", StringType(), True),
    StructField("status", IntegerType(), True),
    StructField("ua", StringType(), True),
    StructField("session_id", StringType(), True),
    StructField("path", StringType(), True),
    StructField("method", StringType(), True),
    StructField("detail", StringType(), True),
])

ACCESS_SCHEMA = StructType([
    StructField("src_ip", StringType(), True),
    StructField("remote_user", StringType(), True),
    StructField("method", StringType(), True),
    StructField("path", StringType(), True),
    StructField("status", IntegerType(), True),
    StructField("bytes", LongType(), True),
    StructField("referer", StringType(), True),
    StructField("ua", StringType(), True),
    StructField("rt", DoubleType(), True),
])

# 统一事件结构（入湖与检测共用）
EVENT_SCHEMA = StructType([
    StructField("event_ts", TimestampType(), True),
    StructField("log_type", StringType(), True),
    StructField("src_ip", StringType(), True),
    StructField("method", StringType(), True),
    StructField("path", StringType(), True),
    StructField("path_template", StringType(), True),
    StructField("status", IntegerType(), True),
    StructField("bytes", LongType(), True),
    StructField("ua", StringType(), True),
    StructField("referer", StringType(), True),
    StructField("rt", DoubleType(), True),
    StructField("user_name", StringType(), True),
    StructField("session_id", StringType(), True),
    StructField("event_type", StringType(), True),
])

# ---------------------------------------------------------------- 正则
ACCESS_RE = re.compile(
    r'^(?P<ip>\S+)\s+\S+\s+(?P<user>\S+)\s+'
    r'\[(?P<ts>[^\]]+)\]\s+'
    r'"(?P<method>[A-Z]+)\s+(?P<path>\S*)\s*[^"]*"\s+'
    r'(?P<status>\d{3})\s+(?P<bytes>\S+)\s+'
    r'"(?P<referer>[^"]*)"\s+"(?P<ua>[^"]*)"'
    r'(?:\s+rt=(?P<rt>[\d.]+))?'
)

MONTHS = {m: i for i, m in enumerate(
    ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
     "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"], start=1)}

TS_RE = re.compile(r"^(?P<d>\d{2})/(?P<mon>[A-Za-z]{3})/(?P<y>\d{4}):"
                   r"(?P<H>\d{2}):(?P<M>\d{2}):(?P<S>\d{2})\s+(?P<tz>[+-]\d{4})$")

# 敏感路径（规则引擎用）
SENSITIVE = re.compile(
    r"(\.git|\.svn|\.env|\.aws|wp-admin|wp-login|xmlrpc|phpmyadmin|pma/|adminer|"
    r"backup|\.zip$|\.sql$|\.bak$|server-status|actuator|swagger|jmx-console|"
    r"manager/html|/console)", re.I)

INJECT = re.compile(
    r"(union\s+select|or\s+1=1|sleep\(|benchmark\(|information_schema|"
    r"<script|onerror=|\.\./\.\./|etc/passwd|%27|--\s*$)", re.I)


# ---------------------------------------------------------------- 纯函数
def parse_ts(s):
    """'10/Oct/2000:13:55:36 +0800' -> aware datetime；失败返回 None。"""
    if not s:
        return None
    m = TS_RE.match(s.strip())
    if not m:
        return None
    g = m.groupdict()
    mon = MONTHS.get(g["mon"].capitalize())
    if not mon:
        return None
    off = int(g["tz"][1:3]) * 3600 + int(g["tz"][3:5]) * 60
    if g["tz"][0] == "-":
        off = -off
    try:
        return datetime(int(g["y"]), mon, int(g["d"]),
                        int(g["H"]), int(g["M"]), int(g["S"]),
                        tzinfo=timezone(timedelta(seconds=off)))
    except ValueError:
        return None


def normalize_path(path):
    """URL 模板化：去查询串、数字/UUID/长串归为占位符。"""
    if not path:
        return "/"
    p = path.split("?")[0].split("#")[0]
    out = []
    for seg in p.split("/"):
        if not seg:
            out.append("")
        elif seg.isdigit():
            out.append("{id}")
        elif re.fullmatch(r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-"
                          r"[0-9a-fA-F]{4}-[0-9a-fA-F]{12}", seg):
            out.append("{uuid}")
        elif re.fullmatch(r"[0-9a-zA-Z]{16,}", seg):
            out.append("{hash}")
        else:
            out.append(seg[:40])
    t = "/".join(out)
    return t[:200] if len(t) <= 200 else t[:200]


def parse_access_line(line):
    """返回 dict 或 None。字段与 ACCESS_SCHEMA 对齐。"""
    if not line:
        return None
    m = ACCESS_RE.match(line)
    if not m:
        return None
    g = m.groupdict()
    try:
        status = int(g["status"])
    except (TypeError, ValueError):
        return None
    b = g["bytes"]
    try:
        nbytes = int(b) if b and b != "-" else 0
    except ValueError:
        nbytes = 0
    try:
        rt = float(g["rt"]) if g["rt"] else None
    except ValueError:
        rt = None
    path = g["path"] or "/"
    return {
        "src_ip": g["ip"],
        "remote_user": None if g["user"] in ("-", None) else g["user"],
        "method": g["method"],
        "path": path,
        "status": status,
        "bytes": nbytes,
        "referer": g["referer"],
        "ua": g["ua"],
        "rt": rt,
    }


def shannon_entropy(items):
    """路径模板的香农熵（bit）。模板越分散，值越大。"""
    if not items:
        return 0.0
    c = Counter(items)
    n = float(sum(c.values()))
    return float(-sum((v / n) * math.log2(v / n) for v in c.values()))


def is_sensitive(path):
    return bool(path and SENSITIVE.search(path))


def is_injection(path):
    return bool(path and INJECT.search(path))


# ---------------------------------------------------------------- Spark 侧
parse_access_udf = F.udf(parse_access_line, ACCESS_SCHEMA)
parse_ts_udf = F.udf(parse_ts, TimestampType())
entropy_udf = F.udf(shannon_entropy, DoubleType())
norm_path_udf = F.udf(normalize_path, StringType())

_sensitive_udf = F.udf(is_sensitive, BooleanType())
_inject_udf = F.udf(is_injection, BooleanType())


def envelope(df, topic_col="log_type"):
    """Kafka DataFrame -> (message, log_type, kafka_ts) 三列。"""
    parsed = df.select(
        F.from_json(F.col("value").cast("string"), ENVELOPE_SCHEMA).alias("e"),
        F.col("timestamp").alias("kafka_ts"),
    )
    return parsed.select(
        F.col("e").getField("message").alias("message"),
        F.col("e").getField("log_type").alias("log_type"),
        F.col("e").getField("@timestamp").alias("ingest_ts"),
        F.col("kafka_ts"),
    )


def access_events(df):
    """access 流 -> 统一事件结构。"""
    p = df.select(F.col("message"), parse_access_udf(F.col("message")).alias("a"), "kafka_ts")
    return p.select(
        parse_ts_udf(F.regexp_extract(F.col("message"), r"\[([^\]]+)\]", 1)).alias("event_ts"),
        F.lit("access").alias("log_type"),
        F.col("a.src_ip").alias("src_ip"),
        F.col("a.method").alias("method"),
        F.col("a.path").alias("path"),
        norm_path_udf(F.col("a.path")).alias("path_template"),
        F.col("a.status").alias("status"),
        F.col("a.bytes").alias("bytes"),
        F.col("a.ua").alias("ua"),
        F.col("a.referer").alias("referer"),
        F.col("a.rt").alias("rt"),
        F.col("a.remote_user").alias("user_name"),
        F.lit(None).cast("string").alias("session_id"),
        F.lit("http").alias("event_type"),
    )


def login_events(df):
    """login 流 -> 统一事件结构（message 是内层 JSON 字符串）。"""
    inner = F.from_json(F.col("message"), LOGIN_SCHEMA)
    return df.select(
        # ISO8601 带 +08:00 偏移，cast 比 to_timestamp 的默认格式更稳
        inner["ts"].cast("timestamp").alias("event_ts"),
        F.lit("login").alias("log_type"),
        inner["ip"].alias("src_ip"),
        inner["method"].alias("method"),
        inner["path"].alias("path"),
        norm_path_udf(inner["path"]).alias("path_template"),
        inner["status"].alias("status"),
        F.lit(0).cast("long").alias("bytes"),
        inner["ua"].alias("ua"),
        F.lit("").alias("referer"),
        F.lit(None).cast("double").alias("rt"),
        inner["user"].alias("user_name"),
        inner["session_id"].alias("session_id"),
        inner["event"].alias("event_type"),
    )


def spark_session(app_name, shuffle_partitions=4, checkpoint_dir=None):
    b = (SparkSession.builder
         .appName(app_name)
         .config("spark.sql.shuffle.partitions", str(shuffle_partitions))
         .config("spark.sql.session.timeZone", "Asia/Shanghai")
         .config("spark.sql.streaming.forceDeleteTempCheckpointLocation", "true")
         .config("spark.serializer", "org.apache.spark.serializer.KryoSerializer"))
    if checkpoint_dir:
        b = b.config("spark.sql.streaming.checkpointLocation", checkpoint_dir)
    return b.getOrCreate()
