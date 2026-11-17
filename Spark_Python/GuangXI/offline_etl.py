# offline_etl.py (纯路径读写版)
from pyspark.sql import SparkSession
from pyspark.sql.functions import col, to_timestamp, hour, sum as _sum, max as _max
import pymysql, sys
from datetime import datetime, timedelta
from tour_common import TIME_FORMAT, clean_condition

# 1. 初始化 Spark
spark = SparkSession.builder \
    .appName("GuangxiTourOfflineETL") \
    .master("local[*]") \
    .getOrCreate()
spark.sparkContext.setLogLevel("WARN")

BASE_PATH = "hdfs://192.168.88.151:9000/user/hive/warehouse/gx_tour_hive.db"
dt = sys.argv[1] if len(sys.argv) > 1 else (datetime.now() - timedelta(days=1)).strftime("%Y-%m-%d")

print(f"========== 开始处理离线数据: dt={dt} ==========")

# ============ 1. ODS -> DWD ============
ods_path = f"{BASE_PATH}/ods_tour_visitor/dt={dt}"
# 改动点：实时落盘用的是 parquet，直接读。
# 如果找不到该分区，Spark 会自动抛出路径不存在的错误，证明今天流没落盘
ods_df = spark.read.parquet(ods_path) \
    .withColumn("in_time_ts", to_timestamp(col("in_time"), TIME_FORMAT))

# 清洗过滤
valid_df = ods_df.filter(clean_condition(ods_df)) \
    .select("record_id", "scenic_code", "scenic_name", "city", "in_time", "ticket_type", "in_count", "device_id")

# 写入 DWD
dwd_path = f"{BASE_PATH}/dwd_tour_visitor_valid/dt={dt}"
valid_df.write.mode("overwrite").parquet(dwd_path)
print(f"[OK] DWD 层写入完成: {dwd_path}")

# ============ 2. DWD -> DWS (分时聚合) ============
dwd_df = spark.read.parquet(dwd_path) \
    .withColumn("in_time_ts", to_timestamp(col("in_time"), TIME_FORMAT))

dws_df = dwd_df.groupBy(
    hour(col("in_time_ts")).cast("string").alias("hour"),
    "scenic_code", "scenic_name", "city"
).agg(_sum("in_count").alias("total_in"))

dws_path = f"{BASE_PATH}/dws_tour_hour_stats/dt={dt}"
dws_df.write.mode("overwrite").parquet(dws_path)
print(f"[OK] DWS 层写入完成: {dws_path}")

# ============ 3. DWD -> DWS (票种聚合) ============
ticket_dws_df = dwd_df.groupBy("ticket_type", "scenic_code") \
    .agg(_sum("in_count").alias("total_in"))

ticket_dws_path = f"{BASE_PATH}/dws_tour_ticket_stats/dt={dt}"
ticket_dws_df.write.mode("overwrite").parquet(ticket_dws_path)
print(f"[OK] DWS 票种层写入完成: {ticket_dws_path}")

# ============ 4. DWS -> ADS (日报) ============
ads_df = dws_df.groupBy("scenic_name", "city").agg(
    _sum("total_in").alias("day_total"),
    _max("total_in").alias("max_hour_num")
)

ads_path = f"{BASE_PATH}/ads_tour_daily_report/dt={dt}"
ads_df.write.mode("overwrite").parquet(ads_path)
print(f"[OK] ADS 层写入完成: {ads_path}")

# ============ 5. 同步到 MySQL ============
rows = ads_df.collect()
if rows:
    conn = pymysql.connect(host="192.168.88.151", port=3306, user="root", password="hadoop", database="gx_tour_mysql", charset="utf8mb4")
    cur = conn.cursor()
    cur.execute("DELETE FROM ads_tour_daily_report WHERE dt=%s", (dt,))
    cur.executemany("INSERT INTO ads_tour_daily_report (dt, scenic_name, city, day_total, max_hour_num) VALUES (%s,%s,%s,%s,%s)",
                    [(dt, r["scenic_name"], r["city"], int(r["day_total"]), int(r["max_hour_num"])) for r in rows])
    conn.commit()
    cur.close()
    conn.close()
    print(f"[OK] ADS 数据已成功同步至 MySQL，共 {len(rows)} 条记录")
else:
    print("[WARN] 没有查询到 ADS 数据")

print("========== 离线 ETL 执行完毕 ==========")
spark.stop()