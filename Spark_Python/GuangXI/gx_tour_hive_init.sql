-- Active: 1793513776546@@127.0.0.1@10000@gx_tour_hive
CREATE DATABASE IF NOT EXISTS gx_tour_hive;
USE gx_tour_hive;

-- ========== ODS ==========
DROP TABLE IF EXISTS ods_tour_visitor;
CREATE TABLE ods_tour_visitor (
    record_id STRING,
    scenic_code STRING,
    scenic_name STRING,
    city STRING,
    in_time STRING,
    ticket_type STRING,
    in_count INT,
    device_id STRING,
    tag STRING
)
PARTITIONED BY (dt STRING)
STORED AS PARQUET;

-- ========== DWD ==========
DROP TABLE IF EXISTS dwd_tour_visitor_valid;
CREATE TABLE dwd_tour_visitor_valid (
    record_id STRING,
    scenic_code STRING,
    scenic_name STRING,
    city STRING,
    in_time STRING,
    ticket_type STRING,
    in_count INT,
    device_id STRING
)
PARTITIONED BY (dt STRING)
STORED AS PARQUET;

-- ========== DWS 小时聚合 ==========
DROP TABLE IF EXISTS dws_tour_hour_stats;
CREATE TABLE dws_tour_hour_stats (
    hour STRING,
    scenic_code STRING,
    scenic_name STRING,
    city STRING,
    total_in INT
)
PARTITIONED BY (dt STRING)
STORED AS PARQUET;

-- ========== DWS 票种聚合 ==========
DROP TABLE IF EXISTS dws_tour_ticket_stats;
CREATE TABLE dws_tour_ticket_stats (
    ticket_type STRING,
    scenic_code STRING,
    total_in INT
)
PARTITIONED BY (dt STRING)
STORED AS PARQUET;

-- ========== ADS 日报 ==========
DROP TABLE IF EXISTS ads_tour_daily_report;
CREATE TABLE ads_tour_daily_report (
    scenic_name STRING,
    city STRING,
    day_total INT,
    max_hour_num INT
)
PARTITIONED BY (dt STRING)
STORED AS PARQUET;

-- ========== 修复 ODS 已有分区 ==========
MSCK REPAIR TABLE ods_tour_visitor;