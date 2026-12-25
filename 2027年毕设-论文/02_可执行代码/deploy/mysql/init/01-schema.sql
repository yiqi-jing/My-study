-- 运行位置：宿主机（Docker 自动初始化）或 VM1（手动导入）
-- ============================================================================
--  logdet 数据库结构
--  对应论文第 4 章：告警模型、会话/攻击链模型、复核与抑制、评估口径
--  初始化方式：docker 首次启动自动执行（./mysql/init 挂载到 initdb.d）
--  字符集：utf8mb4 / utf8mb4_unicode_ci，时区 +08:00
-- ============================================================================

CREATE DATABASE IF NOT EXISTS logdet
  DEFAULT CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE logdet;

-- 允许脚本重复执行：attack_chain 被 chain_stage 外键引用，
-- 直接 DROP 会报 3730，因此临时关闭外键检查。
SET FOREIGN_KEY_CHECKS = 0;

-- ---------------------------------------------------------------------------
-- 1. 原始告警（双引擎产出，未去重）
--    engine = rule / model / fused：正好对应论文实验矩阵 E1/E2/E5
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS alert;
CREATE TABLE alert (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  alert_uid     CHAR(36)        NOT NULL              COMMENT '幂等键，重跑不重复入库',
  ts            DATETIME(3)     NOT NULL              COMMENT '事件时间（event time），非处理时间',
  ingest_ts     DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '处理时间，用于算延迟',
  src_ip        VARCHAR(45)     NOT NULL,
  src_port      INT             NULL,
  session_id    VARCHAR(64)     NULL                  COMMENT '会话标识，任务③按会话聚合',
  user_name     VARCHAR(64)     NULL,
  dst_asset     VARCHAR(128)    NOT NULL DEFAULT 'web-01',
  engine        ENUM('rule','model','fused') NOT NULL,
  rule_id       VARCHAR(64)     NULL                  COMMENT '规则命中：R_SCAN_BURST 等',
  model_name    VARCHAR(32)     NULL                  COMMENT 'ocsvm / iforest',
  model_version VARCHAR(16)     NULL,
  model_score   DOUBLE          NULL                  COMMENT '异常分，0-1 归一化',
  confidence    DOUBLE          NOT NULL DEFAULT 0.5  COMMENT '融合后置信度',
  category      VARCHAR(32)     NOT NULL              COMMENT 'scan/brute/unauth/inject/bot',
  severity      TINYINT         NOT NULL DEFAULT 2    COMMENT '1=P0 2=P1 3=P2 4=P3',
  path_template VARCHAR(256)    NULL                  COMMENT '/user/{id} 归一化后的模板',
  http_status   SMALLINT        NULL,
  evidence      JSON            NULL                  COMMENT '命中的原始证据：窗口值、阈值、UA 等',
  dedup_key     VARCHAR(128)    NOT NULL              COMMENT 'src_ip|rule_id|path_template',
  status        ENUM('open','merged','suppressed','confirmed','false_positive','closed')
                NOT NULL DEFAULT 'open',
  merged_into   BIGINT UNSIGNED NULL                  COMMENT '被折叠进哪条父告警',
  PRIMARY KEY (id),
  UNIQUE KEY uk_alert_uid (alert_uid),
  KEY idx_ts (ts),
  KEY idx_ip_ts (src_ip, ts),
  KEY idx_dedup (dedup_key, ts),
  KEY idx_status_sev (status, severity),
  KEY idx_session (session_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='原始告警';

-- ---------------------------------------------------------------------------
-- 2. 事件（告警聚合后的处置单元，前端时间线的一行）
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS incident;
CREATE TABLE incident (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  incident_uid  CHAR(36)        NOT NULL,
  title         VARCHAR(256)    NOT NULL,
  first_ts      DATETIME(3)     NOT NULL,
  last_ts       DATETIME(3)     NOT NULL,
  src_ip        VARCHAR(45)     NOT NULL,
  attack_stage  VARCHAR(32)     NULL                  COMMENT 'RECON/BRUTE/AUTH/EXPLOIT/PIVOT/EXFIL',
  severity      TINYINT         NOT NULL DEFAULT 2,
  alert_count   INT             NOT NULL DEFAULT 0    COMMENT '折叠了多少条原始告警',
  risk_score    DOUBLE          NOT NULL DEFAULT 0,
  status        ENUM('open','reviewing','confirmed','false_positive','closed')
                NOT NULL DEFAULT 'open',
  assignee      VARCHAR(64)     NULL,
  created_at    DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uk_incident_uid (incident_uid),
  KEY idx_ip_time (src_ip, first_ts),
  KEY idx_status (status, severity)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='聚合事件（去重抑制后的处置单元）';

-- ---------------------------------------------------------------------------
-- 3. 攻击链（任务③的核心产物）
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS attack_chain;
CREATE TABLE attack_chain (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  chain_uid     CHAR(36)        NOT NULL,
  src_ip        VARCHAR(45)     NOT NULL,
  session_key   VARCHAR(128)    NOT NULL              COMMENT 'ip+ua 或 cookie 派生',
  start_ts      DATETIME(3)     NOT NULL,
  end_ts        DATETIME(3)     NOT NULL,
  duration_sec  INT             NOT NULL,
  stage_count   TINYINT         NOT NULL DEFAULT 0,
  max_stage     VARCHAR(32)     NULL                  COMMENT '链上最高阶段',
  confidence    DOUBLE          NOT NULL DEFAULT 0,
  is_broken     TINYINT(1)      NOT NULL DEFAULT 0    COMMENT '缺口超阈值即断链，用于统计断链率',
  is_false      TINYINT(1)      NOT NULL DEFAULT 0    COMMENT '人工判定为假链',
  label         VARCHAR(64)     NULL                  COMMENT '对照 ground truth 的真值标签',
  created_at    DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uk_chain_uid (chain_uid),
  KEY idx_src_time (src_ip, start_ts),
  KEY idx_broken (is_broken)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='重构出的攻击链';

DROP TABLE IF EXISTS chain_stage;
CREATE TABLE chain_stage (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  chain_id      BIGINT UNSIGNED NOT NULL,
  stage         VARCHAR(32)     NOT NULL,
  stage_order   TINYINT         NOT NULL,
  ts            DATETIME(3)     NOT NULL,
  alert_id      BIGINT UNSIGNED NULL,
  summary       VARCHAR(512)    NOT NULL              COMMENT '一句话人读摘要',
  evidence      JSON            NULL,
  PRIMARY KEY (id),
  KEY idx_chain (chain_id, stage_order),
  CONSTRAINT fk_stage_chain FOREIGN KEY (chain_id) REFERENCES attack_chain (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='攻击链上的阶段节点（时间线元素）';

-- ---------------------------------------------------------------------------
-- 4. 人工复核（告警收敛指标的来源，论文 5.x 要算复核通过率）
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS review;
CREATE TABLE review (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  target_type   ENUM('alert','incident','chain') NOT NULL,
  target_id     BIGINT UNSIGNED NOT NULL,
  reviewer      VARCHAR(64)     NOT NULL,
  verdict       ENUM('true_positive','false_positive','need_more_info') NOT NULL,
  comment       VARCHAR(512)    NULL,
  cost_sec      INT             NULL                  COMMENT '复核耗时，用于论证人力成本',
  reviewed_at   DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_target (target_type, target_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='人工复核记录';

-- ---------------------------------------------------------------------------
-- 5. 抑制规则（任务④的策略配置化，便于做消融实验）
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS suppression_rule;
CREATE TABLE suppression_rule (
  id            INT UNSIGNED    NOT NULL AUTO_INCREMENT,
  rule_name     VARCHAR(64)     NOT NULL,
  rule_type     ENUM('whitelist','dedup_window','parent_child','rate_decay') NOT NULL,
  match_expr    VARCHAR(512)    NOT NULL              COMMENT '如 src_ip=10.0.0.5 或 ua~=*(nmap|nikto)*',
  window_sec    INT             NULL,
  max_keep      INT             NULL,
  enabled       TINYINT(1)      NOT NULL DEFAULT 1,
  note          VARCHAR(256)    NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uk_name (rule_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='告警抑制策略';

INSERT INTO suppression_rule (rule_name, rule_type, match_expr, window_sec, max_keep, note) VALUES
  ('healthcheck-probe', 'whitelist',    'path_template=/healthz',             NULL, NULL, '监控探针，不产生告警'),
  ('scanner-ua',        'whitelist',    'ua~=*(nessus|openvas|uptime-kuma)*',  NULL, NULL, '授权扫描器'),
  ('same-rule-dedup',   'dedup_window', 'key=src_ip|rule_id|path_template',    600,  1,    '同源同规则同路径 10 分钟合并为一条'),
  ('scan-parent',       'parent_child', 'parent=category:scan',                1800, NULL, '扫描告警吸收同 IP 的低级别探测告警'),
  ('repeat-decay',      'rate_decay',   'key=src_ip|category',                 86400, 3,   '同 IP 24h 内同类告警第 4 次起降级');

-- ---------------------------------------------------------------------------
-- 6. 模型版本（对应"Sklearn 训练 + Spark 流式打分"的版本管理）
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS model_version;
CREATE TABLE model_version (
  id            INT UNSIGNED    NOT NULL AUTO_INCREMENT,
  model_name    VARCHAR(32)     NOT NULL,
  version       VARCHAR(16)     NOT NULL,
  algorithm     VARCHAR(32)     NOT NULL              COMMENT 'ocsvm / iforest',
  train_start   DATETIME        NULL,
  train_end     DATETIME        NULL,
  n_samples     INT             NULL,
  hyper_params  JSON            NULL,
  metrics       JSON            NULL                  COMMENT '验证集 precision/recall/F1',
  artifact_path VARCHAR(512)    NOT NULL              COMMENT '模型文件路径或 hdfs 路径',
  is_active     TINYINT(1)      NOT NULL DEFAULT 0,
  created_at    DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uk_model_ver (model_name, version)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='模型版本登记';

-- ---------------------------------------------------------------------------
-- 7. 日度 KPI（论文 5.4 收敛效果的取数表，直接出图）
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS kpi_daily;
CREATE TABLE kpi_daily (
  stat_date      DATE          NOT NULL,
  config         VARCHAR(32)   NOT NULL              COMMENT 'rule / iforest / ocsvm / union / fused',
  total_events   BIGINT        NOT NULL DEFAULT 0,
  raw_alerts     BIGINT        NOT NULL DEFAULT 0,
  dedup_alerts   BIGINT        NOT NULL DEFAULT 0,
  final_alerts   BIGINT        NOT NULL DEFAULT 0,
  true_positive  BIGINT        NOT NULL DEFAULT 0,
  false_positive BIGINT        NOT NULL DEFAULT 0,
  chains_total   INT           NOT NULL DEFAULT 0,
  chains_broken  INT           NOT NULL DEFAULT 0,
  mttd_sec_avg   INT           NULL,
  PRIMARY KEY (stat_date, config)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='日度指标，支撑告警收敛与复核可行性论证';

-- ---------------------------------------------------------------------------
-- 8. 真值事件（自建日志受控注入 / AIT-LDS 标注导入，评估用）
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS groundtruth_event;
CREATE TABLE groundtruth_event (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  ts            DATETIME(3)     NOT NULL,
  src_ip        VARCHAR(45)     NOT NULL,
  stage         VARCHAR(32)     NOT NULL,
  category      VARCHAR(32)     NOT NULL,
  target        VARCHAR(256)    NULL,
  source        VARCHAR(32)     NOT NULL DEFAULT 'self' COMMENT 'self / ait-lds / cicids',
  PRIMARY KEY (id),
  KEY idx_ts (ts),
  KEY idx_src (src_ip, ts)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='评估用真值';

-- ---------------------------------------------------------------------------
-- 9. 便捷视图（前端/取数直接查，避免 SQL 散落各处）
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW v_open_alert AS
SELECT a.id, a.ts, a.src_ip, a.category, a.severity, a.engine, a.rule_id,
       a.path_template, a.status, a.confidence
FROM alert a
WHERE a.status IN ('open', 'suppressed')
ORDER BY a.severity ASC, a.ts DESC;

CREATE OR REPLACE VIEW v_chain_timeline AS
SELECT c.chain_uid, c.src_ip, c.start_ts, c.end_ts, c.max_stage,
       s.stage, s.stage_order, s.ts AS stage_ts, s.summary
FROM attack_chain c
JOIN chain_stage s ON s.chain_id = c.id
ORDER BY c.start_ts DESC, s.stage_order ASC;

SET FOREIGN_KEY_CHECKS = 1;
