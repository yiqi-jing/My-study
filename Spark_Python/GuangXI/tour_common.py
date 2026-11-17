# tour_common.py
# 流批一体公共模块：清洗规则、白名单、阈值、Schema 统一定义
# 离线 SparkSQL ETL 与实时 Structured Streaming 共用本模块，体现"流批一体"

from pyspark.sql.types import StructType, StructField, StringType, IntegerType

# 景区白名单（异常规则2：编码不在白名单）
SCENIC_WHITELIST = ["S001", "S002", "S003", "S004", "S005"]

# 景区编码 -> 名称/城市 维表（可用于流 JOIN 批维度）
SCENIC_DIM = {
    "S001": ("漓江", "桂林"),
    "S002": ("德天瀑布", "崇左"),
    "S003": ("银滩", "北海"),
    "S004": ("青秀山", "南宁"),
    "S005": ("涠洲岛", "北海"),
}

# 票种白名单
TICKET_TYPES = ["成人", "儿童", "优待票"]

# 瞬时超载阈值（人次/小时）
OVERLOAD_THRESHOLD = 5000

# 单设备 1 分钟内上报次数阈值（识别刷数据）
DEVICE_REPORT_THRESHOLD = 20

# Kafka 元数据 Schema（ODS 原始层）
RAW_SCHEMA = StructType([
    StructField("record_id", StringType()),
    StructField("scenic_code", StringType()),
    StructField("scenic_name", StringType()),
    StructField("city", StringType()),
    StructField("in_time", StringType()),
    StructField("ticket_type", StringType()),
    StructField("in_count", IntegerType()),
    StructField("device_id", StringType()),
    StructField("tag", StringType()),
])

# 时间格式
TIME_FORMAT = "yyyy-MM-dd HH:mm:ss"


def clean_condition(df, ts_col="in_time_ts"):
    """
    统一清洗条件：返回"正常数据"的过滤表达式。
    异常规则：
      1) 入园人数 <= 0
      2) 景区编码不在白名单
      3) 时间格式非法（to_timestamp 解析为 null）
    离线和实时都调用本函数，保证口径一致。
    """
    from pyspark.sql.functions import col
    return (
        (col("in_count") > 0)
        & (col("scenic_code").isin(SCENIC_WHITELIST))
        & (col(ts_col).isNotNull())
    )


def dirty_condition(df, ts_col="in_time_ts"):
    """异常数据条件（与 clean_condition 互补），用于异常计数流"""
    from pyspark.sql.functions import col
    return (
        (col("in_count") <= 0)
        | (~col("scenic_code").isin(SCENIC_WHITELIST))
        | (col(ts_col).isNull())
    )