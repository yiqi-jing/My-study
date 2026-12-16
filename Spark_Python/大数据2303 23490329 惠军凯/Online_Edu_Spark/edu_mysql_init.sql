-- Active: 1793513709107@@192.168.88.151@3306@edu_py
-- edu_mysql_init.sql
-- 在线教育学生学习情况分析系统 —— MySQL 业务库初始化（对应教材 8.5 / 8.6 / 8.7）
-- 执行：mysql -uroot -p < edu_mysql_init.sql
-- 说明：实时分析结果、实时推荐结果、离线分析结果统一放在 edu_py 库，
--       与教材 8.8.2 中 FineBI 的数据连接（业务包 edu_py）保持一致。

CREATE DATABASE IF NOT EXISTS edu_py DEFAULT CHARSET utf8mb4;
USE edu_py;

-- ==================== 一、实时分析结果（Structured Streaming 写入） ====================

-- 1. 全局实时指标（累计答题人次 / 平均分 / 异常条数）
CREATE TABLE IF NOT EXISTS realtime_edu_index (
    id INT AUTO_INCREMENT PRIMARY KEY,
    `current_time` DATETIME,
    total_answer_cnt INT DEFAULT 0,
    avg_score DECIMAL(5,2) DEFAULT 0,
    error_count INT DEFAULT 0,
    KEY idx_time (`current_time`)
);

-- 2. 各科目热点题 Top10（5 分钟窗口，科目内排名；教材指标1 + 指标3）
CREATE TABLE IF NOT EXISTS realtime_subject_hot (
    window_start DATETIME,
    subject_id VARCHAR(64),
    question_id VARCHAR(64),
    hot_count INT DEFAULT 0,
    row_num INT DEFAULT 0,
    PRIMARY KEY (window_start, subject_id, question_id)
);

-- 3. 答题最活跃的年级（教材指标2）
CREATE TABLE IF NOT EXISTS realtime_active_grade (
    window_start DATETIME,
    grade_id VARCHAR(32),
    answer_cnt INT DEFAULT 0,
    PRIMARY KEY (window_start, grade_id)
);

-- 4. 每位学生得分最低的题（教材指标4，只降不升更新）
CREATE TABLE IF NOT EXISTS realtime_student_min_score (
    student_id VARCHAR(32) PRIMARY KEY,
    question_id VARCHAR(64),
    subject_id VARCHAR(64),
    min_score INT,
    answer_time VARCHAR(32),
    update_time DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

-- 5. 异常答题明细（大屏告警列表数据源）
CREATE TABLE IF NOT EXISTS edu_warn_log (
    id INT AUTO_INCREMENT PRIMARY KEY,
    student_id VARCHAR(32),
    question_id VARCHAR(64),
    subject_id VARCHAR(64),
    score INT,
    answer_time VARCHAR(32),
    reason VARCHAR(128),
    create_time DATETIME DEFAULT CURRENT_TIMESTAMP,
    KEY idx_create (create_time)
);

-- ==================== 二、实时推荐结果（教材 8.6，edu_recommend.py 写入） ====================
CREATE TABLE IF NOT EXISTS t_recommended (
    id INT AUTO_INCREMENT PRIMARY KEY,
    student_id VARCHAR(32),
    textbook_id VARCHAR(32),
    grade_id VARCHAR(32),
    subject_id VARCHAR(64),
    chapter_id VARCHAR(64),
    question_id VARCHAR(64),      -- 该学生得分最低的题
    score INT,                    -- 最低分
    answer_time VARCHAR(32),
    ts BIGINT,
    recommendations TEXT,         -- 推荐的 Top10 题目（逗号分隔）
    create_time DATETIME DEFAULT CURRENT_TIMESTAMP,
    KEY idx_student (student_id),
    KEY idx_create (create_time)
);

-- ==================== 三、离线分析结果（教材 8.7，edu_offline_etl.py 写入） ====================

-- 各科目热点题目数量（FineBI 分区折线图数据源）
CREATE TABLE IF NOT EXISTS hot_question (
    subject_id VARCHAR(64) PRIMARY KEY,
    hot_question_count INT DEFAULT 0,
    update_time DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

-- 各科目推荐题目数量（FineBI 多系列柱状图数据源）
CREATE TABLE IF NOT EXISTS frequency_question (
    subject_id VARCHAR(64) PRIMARY KEY,
    frequency INT DEFAULT 0,
    update_time DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

-- 各科目离线日报（大屏离线板块）
CREATE TABLE IF NOT EXISTS ads_edu_subject_report (
    dt VARCHAR(16),
    subject_id VARCHAR(64),
    answer_cnt INT DEFAULT 0,
    student_cnt INT DEFAULT 0,
    avg_score DECIMAL(5,2) DEFAULT 0,
    hot_question_count INT DEFAULT 0,
    PRIMARY KEY (dt, subject_id)
);
