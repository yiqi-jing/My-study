-- Active: 1793513709107@@127.0.0.1@3306@gx_tour_mysql

-- B组文旅 MySQL 业务库初始化

CREATE DATABASE IF NOT EXISTS gx_tour_mysql DEFAULT CHARSET utf8mb4;
USE gx_tour_mysql;

-- 实时总指标（全局累计 + 异常数）

CREATE TABLE IF NOT EXISTS realtime_tour_index (
    id INT AUTO_INCREMENT PRIMARY KEY,
    `current_time` DATETIME,
    total_visitors INT DEFAULT 0,
    error_count INT DEFAULT 0
);

-- 实时分时窗口（景区+小时粒度，UPSERT 依赖唯一键）
CREATE TABLE IF NOT EXISTS realtime_hour_stats (
    window_start DATETIME,
    scenic_code VARCHAR(16),
    scenic_name VARCHAR(64),
    city VARCHAR(32),
    hour_total INT DEFAULT 0,
    PRIMARY KEY (window_start, scenic_code)
);

-- 异常客流明细（告警列表数据源）
CREATE TABLE IF NOT EXISTS tour_warn_log (
    id INT AUTO_INCREMENT PRIMARY KEY,
    scenic_name VARCHAR(64),
    in_time VARCHAR(32),
    in_count INT,
    scenic_code VARCHAR(16),
    reason VARCHAR(64),
    create_time DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 超载预警
CREATE TABLE IF NOT EXISTS tour_overload_warn (
    id INT AUTO_INCREMENT PRIMARY KEY,
    window_start DATETIME,
    scenic_name VARCHAR(64),
    hour_total INT,
    create_time DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 刷单识别结果
CREATE TABLE IF NOT EXISTS tour_device_abnormal (
    id INT AUTO_INCREMENT PRIMARY KEY,
    window_start DATETIME,
    device_id VARCHAR(32),
    report_cnt INT,
    create_time DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 离线 ADS 日报（大屏离线板块）
CREATE TABLE IF NOT EXISTS ads_tour_daily_report (
    dt VARCHAR(16),
    scenic_name VARCHAR(64),
    city VARCHAR(32),
    day_total INT,
    max_hour_num INT,
    PRIMARY KEY (dt, scenic_name)
);