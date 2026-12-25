-- Active: 1793513776546@@192.168.88.151@10000@edu_py_hive
-- edu_hive_init.sql
-- 在线教育学生学习情况分析系统 —— Hive 数仓分层建表（对应教材 8.5 / 8.7）
-- 说明：实时流作业把原始 JSON 以 parquet 落到 ods_edu_answer/dt=yyyy-MM-dd，
--       离线 ETL 再从 ODS 逐层加工到 ADS，体现"流批一体"。
-- 执行：hive -f edu_hive_init.sql

CREATE DATABASE IF NOT EXISTS edu_py_hive;
USE edu_py_hive;

-- ==================== ODS 原始层（Kafka 数据落盘，字段与模拟数据一致） ====================
DROP TABLE IF EXISTS ods_edu_answer;
CREATE TABLE ods_edu_answer (
    student_id STRING,
    textbook_id STRING,
    grade_id STRING,
    subject_id STRING,
    chapter_id STRING,
    question_id STRING,
    score INT,
    answer_time STRING,
    ts BIGINT
)
PARTITIONED BY (dt STRING)
STORED AS PARQUET;

-- ==================== DWD 明细层（清洗后的答题明细） ====================
DROP TABLE IF EXISTS dwd_edu_answer_valid;
CREATE TABLE dwd_edu_answer_valid (
    student_id STRING,
    textbook_id STRING,
    grade_id STRING,
    subject_id STRING,
    chapter_id STRING,
    question_id STRING,
    score INT,
    answer_time STRING,
    ts BIGINT
)
PARTITIONED BY (dt STRING)
STORED AS PARQUET;

-- ==================== DWS 汇总层：题目粒度 ====================
DROP TABLE IF EXISTS dws_edu_question_stats;
CREATE TABLE dws_edu_question_stats (
    subject_id STRING,
    question_id STRING,
    answer_cnt BIGINT,
    avg_score DOUBLE
)
PARTITIONED BY (dt STRING)
STORED AS PARQUET;

-- ==================== DWS 汇总层：科目粒度 ====================
DROP TABLE IF EXISTS dws_edu_subject_stats;
CREATE TABLE dws_edu_subject_stats (
    subject_id STRING,
    answer_cnt BIGINT,
    student_cnt BIGINT,
    avg_score DOUBLE
)
PARTITIONED BY (dt STRING)
STORED AS PARQUET;

-- ==================== ADS 应用层：各科目日报（同步 MySQL / FineBI 展示） ====================
DROP TABLE IF EXISTS ads_edu_subject_report;
CREATE TABLE ads_edu_subject_report (
    subject_id STRING,
    answer_cnt BIGINT,
    student_cnt BIGINT,
    avg_score DOUBLE,
    hot_question_count BIGINT
)
PARTITIONED BY (dt STRING)
STORED AS PARQUET;

-- ==================== 修复 ODS 已有分区（流作业每天写入新分区） ====================
MSCK REPAIR TABLE ods_edu_answer;
