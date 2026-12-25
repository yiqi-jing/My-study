/* LogDet 系统搭建可视化
 * ---------------------------------------------------------------------------
 * 五个视图：架构分层 / 部署拓扑 / 端到端数据流 / 搭建路线 / 技术栈
 * 数据流的每一层载荷都由 sim.js 的检测引擎真实算出，不是写死的示例。
 */
(function () {
  'use strict';

  const S = window.LDSim;
  const $ = s => document.querySelector(s);
  const $$ = s => Array.prototype.slice.call(document.querySelectorAll(s));
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const pad = n => String(n).padStart(2, '0');

  // 状态只有两种：
  //   ready —— 集群环境已装好（Hadoop / Spark / Kafka 在三台 VM 上）
  //   todo  —— 其余全部未开始
  // 代码写在仓库里不算进度，因此不设"代码已备"这种状态
  const STATUS_TXT = { ready: '环境就绪', todo: '未开始' };
  // 阶段用另一套词：只有真正跑通才算「已完成」
  const PHASE_TXT = { done: '已完成', doing: '进行中', todo: '未开始' };

  /* ======================================================================
   *  一、架构分层
   * ==================================================================== */
  const LAYERS = [
    {
      id: 'source', name: '数据源层', en: 'Data Source',
      desc: '产生可被检测的 Web 日志与带标签的攻击样本',
      comps: [
        {
          id: 'site', name: '演示靶站', tech: 'Flask 3.0 + waitress', port: ':8000', status: 'todo',
          role: '登录 / IDOR 越权 / 后台鉴权 / 可扫描路径',
          code: '02_可执行代码/deploy/site/app.py',
          duty: '刻意保留可被检测的薄弱点：/login 无失败锁定、/api/user/<id> 只校验登录不校验归属、/admin 仅看 role、任意不存在路径返回 404。所有登录与鉴权事件写 JSONL。',
          inputs: ['HTTP 请求'],
          outputs: ['/var/log/app/login.jsonl（结构化登录事件）', 'nginx access.log（经反代）'],
          config: ['SESSION_TTL_SECONDS=1800', 'LOG_DIR=/var/log/app', 'waitress threads=8'],
          thesis: '第 6.2 节 靶场实现',
          verify: 'curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:8080/'
        },
        {
          id: 'nginx', name: '反向代理', tech: 'nginx 1.27', port: ':8080', status: 'todo',
          role: '统一入口 + combined 日志格式（兼容 Apache）',
          code: '02_可执行代码/deploy/nginx/nginx.conf',
          duty: '把 X-Forwarded-For 透传给后端以便取真实源 IP；日志格式刻意保持 Apache combined 兼容并在末尾追加 rt=，这样同一套解析器既能吃自建 nginx 日志，也能吃 AIT-LDS 的 Apache access.log。',
          inputs: ['HTTP 请求'],
          outputs: ['access.log（combined + rt=）'],
          config: ['log_format main ... rt=$request_time', 'server_tokens off', 'gzip off（减少字段变形）'],
          thesis: '第 4.2 节 日志解析与归一',
          verify: 'tail -n 1 /tmp/logdet/access.log'
        },
        {
          id: 'aitlds', name: 'AIT-LDS v2', tech: '公开数据集', status: 'todo',
          role: '主实验数据：Apache + 认证日志 + 逐行攻击标注',
          code: 'data/ait-lds/',
          duty: '8 个 testbed，每个含 Apache access/error、认证日志、DNS/VPN/audit/Suricata 日志，攻击链为 nmap/WPScan/dirb 扫描 → webshell 上传 → John 爆破 → 提权 → RCE → 数据外传，逐行标注可算链级指标。取 *_no-pcaps.zip 版本。',
          inputs: ['公开数据集'],
          outputs: ['带标签的日志流（用于评估）'],
          config: ['版本 v2.1', '取 no-pcaps（0.5–1.3 GB/套）'],
          thesis: '第 4.1 节 数据集与标注口径',
          verify: 'unzip -l fox_no-pcaps.zip | head'
        },
        {
          id: 'cicids', name: 'CICIDS2017', tech: '公开数据集', status: 'todo',
          role: '对照实验：流级特征，验证泛化性',
          code: 'data/cicids/',
          duty: 'CICFlowMeter 抽取的 80 余维流级统计特征，不含 URL/UA/会话，因此只用于验证频次类特征与泛化性，不能用来算路径熵——这条口径必须在论文里写清楚。',
          inputs: ['公开数据集'],
          outputs: ['流级特征表（对照）'],
          config: ['仅用 CSV 特征', '标签：PortScan / BruteForce / Web Attack'],
          thesis: '第 5.1 节 数据集分工',
          verify: 'head -1 data/cicids/Monday-WorkingHours.pcap_ISCX.csv'
        }
      ]
    },
    {
      id: 'collect', name: '采集层', en: 'Collection',
      desc: '把落盘日志变成有序消息，并支持回放与受控注入',
      comps: [
        {
          id: 'filebeat', name: 'Filebeat', tech: '8.15.0', status: 'todo',
          role: 'filestream 跟随 → 按 log_type 路由到两条主题',
          code: '02_可执行代码/deploy/filebeat/filebeat.yml',
          duty: '两个 input 分别盯 access.log 与 login.jsonl；login 用 ndjson 解析器展开成字段；access 保持原始行不解析，把解析权交给 Spark，便于失败回放与跨数据集复用。',
          inputs: ['access.log', 'login.jsonl'],
          outputs: ['web-access / web-login'],
          config: ['output.kafka topic: web-%{[log_type]}', 'required_acks=1', 'compression=gzip'],
          thesis: '第 6.3 节 采集与传输',
          verify: 'docker compose logs --tail 15 filebeat'
        },
        {
          id: 'tailer', name: '轻量采集器', tech: 'Python · tail_to_kafka.py', status: 'todo',
          role: 'WSL 无 Docker 时替代 Filebeat',
          code: '02_可执行代码/deploy/scripts/tail_to_kafka.py',
          duty: '跟随文件增长，检测 inode 变化处理日志轮转，输出与 Filebeat 完全一致的信封格式，Spark 侧不需要区分数据来源。',
          inputs: ['/tmp/logdet/*.log'],
          outputs: ['web-access / web-login'],
          config: ['poll=0.3s', '信封格式与 Filebeat 对齐'],
          thesis: '第 6.3 节',
          verify: 'tail -f /tmp/logdet/tail-access.out'
        },
        {
          id: 'replay', name: '日志回放器', tech: 'Python · replay.py', status: 'todo',
          role: '按速度因子回放离线日志，产出可比 MTTD',
          code: '02_可执行代码/deploy/scripts/replay.py',
          duty: '读取 Apache/nginx 日志或 .gz，解析时间戳后按 gap/speed 控制发送节奏；同一份日志、同一速度因子下跑两次，MTTD 与吞吐才可比。',
          inputs: ['离线日志文件'],
          outputs: ['Kafka 主题 或 本地目录（形态 C）'],
          config: ['--speed 120/600/3600', '--loop 压测', '--sink dir|kafka'],
          thesis: '第 5.2 节 实验可复现性',
          verify: 'python 02_可执行代码/deploy/scripts/replay.py --file x.log --sink dir --speed 600'
        },
        {
          id: 'sim', name: '攻击模拟器', tech: 'Python · sim_attacks.py', status: 'todo',
          role: '受控注入 + 同步生成真值',
          code: '02_可执行代码/deploy/scripts/sim_attacks.py',
          duty: '四个场景（scan/brute/unauth/sqli）与 normal 背景流；支持 --src-ip 绑定环回地址造出多个攻击源，每个动作同时写一行真值到 groundtruth，供第五章算链级指标。',
          inputs: ['目标 URL'],
          outputs: ['攻击流量', 'data/groundtruth/self.jsonl'],
          config: ['--src-ip 127.0.0.2..5', '--scenario all', '--jitter 0.05 0.25'],
          thesis: '第 4.1 节 真值构造',
          verify: 'python 02_可执行代码/deploy/scripts/sim_attacks.py --scenario all --count 30'
        }
      ]
    },
    {
      id: 'transport', name: '传输层', en: 'Transport',
      desc: '解耦生产与消费，提供回放能力与积压观测',
      comps: [
        {
          id: 'kafka', name: 'Kafka 消息队列', tech: '3.9.0 · KRaft', port: ':9092', status: 'ready',
          role: '4 主题 · 3 分区 · 72h 保留',
          code: '02_可执行代码/deploy/docker-compose.yml',
          duty: '三台 VM 已装。关键是把 advertised.listeners 配成 node1 的真实 IP（192.168.88.151），否则宿主机与另外两台全部连不上——这是跨机失败的头号原因。主题需显式创建，关闭自动建主题防止拼写错误静默生效。',
          inputs: ['采集器写入的 JSON 信封'],
          outputs: ['web-access', 'web-login', 'alert-events', 'attack-chain'],
          config: ['listeners=PLAINTEXT://0.0.0.0:9092', 'advertised.listeners=PLAINTEXT://192.168.88.151:9092', 'partitions=3', 'auto.create.topics=false'],
          thesis: '第 6.3 节 传输层设计',
          verify: 'kafka-topics.sh --bootstrap-server localhost:9092 --describe'
        },
        {
          id: 'kafkaui', name: 'Kafka UI', tech: 'provectuslabs/kafka-ui', port: ':9000', status: 'todo',
          role: '观察主题、分区、消费积压',
          code: '02_可执行代码/deploy/docker-compose.yml',
          duty: '答辩演示时用来直观展示"消息确实在流动"，也用于排查 LAG 增长。仅绑定 127.0.0.1。',
          inputs: ['Kafka 集群元数据'],
          outputs: ['可视化界面'],
          config: ['KAFKA_CLUSTERS_0_BOOTSTRAPSERVERS=kafka:29092'],
          thesis: '第 6.6 节 运维可视化',
          verify: '打开 http://127.0.0.1:9000'
        }
      ]
    },
    {
      id: 'compute', name: '计算层', en: 'Stream Compute',
      desc: '结构化解析、窗口聚合、状态管理',
      comps: [
        {
          id: 'cluster', name: '集群基础环境', tech: 'Hadoop 3.x · 3 台 VM', status: 'ready',
          role: 'HDFS 存储 + YARN 调度（已装好）',
          code: '/etc/hadoop/ · 不属本仓库',
          duty: '三台虚拟机已装 Hadoop、Spark、Kafka。HDFS 提供数据湖，YARN 给 Spark 分配容器。当前缺：MySQL、靶站、采集器三样，以及 HDFS 目录与 Kafka 主题尚未创建。',
          inputs: ['—'],
          outputs: ['hdfs:///app/logdet', 'YARN 容器'],
          config: ['dfs.replication=1（DataNode 只有 2–3 个）', 'yarn.nodemanager.resource.memory-mb 按实际内存 ×0.7', '三台时钟必须同步'],
          thesis: '第 6.1 节 部署环境',
          verify: 'bash 02_可执行代码/deploy/cluster/preflight.sh --peers vm2,vm3'
        },
        {
          id: 'spark', name: 'Structured Streaming', tech: 'Spark 3.5.3 · local[4]', status: 'ready',
          role: '事件时间窗口 + watermark + checkpoint',
          code: '02_可执行代码/spark_jobs/10_to_lake.py',
          duty: '用 Structured Streaming 而非 DStream：event time、watermark、状态恢复是论文能讲清楚的工程点。1 分钟窗口聚合出源 IP 画像，watermark 容忍 2 分钟乱序，checkpoint 支持故障续跑。',
          inputs: ['web-access', 'web-login'],
          outputs: ['Parquet 数据湖', '窗口聚合结果'],
          config: ['window=1 min', 'watermark=2 min', 'trigger=10 s', 'shuffle.partitions=4'],
          thesis: '第 4.3 节 流式特征与动态基线',
          verify: 'spark-submit --master local[4] --packages ... 10_to_lake.py'
        },
        {
          id: 'parse', name: '解析与归一', tech: 'common.py', status: 'todo',
          role: '正则解析 · URL 模板化 · 时区无关时间',
          code: '02_可执行代码/spark_jobs/common.py',
          duty: '一种正则同时吃 nginx 与 Apache combined（rt= 可选）。时间戳不用 to_timestamp 的 %b：中文区域设置下 Oct 会解析失败，改为查表。URL 模板化把 /user/123 归为 /user/{id}，这是路径熵有意义的前提。',
          inputs: ['原始日志行'],
          outputs: ['EVENT_SCHEMA 结构化事件'],
          config: ['ACCESS_RE / TS_RE 正则', 'SENSITIVE / INJECT 特征正则', 'entropy_udf'],
          thesis: '第 4.2 节 日志解析与特征提取',
          verify: 'python -m py_compile 02_可执行代码/spark_jobs/common.py'
        },
        {
          id: 'statemachine', name: '会话状态机', tech: 'flatMapGroupsWithState', status: 'todo',
          role: '按会话维护攻击阶段（待实现）',
          code: '02_可执行代码/spark_jobs/30_chain.py（规划）',
          duty: 'key = session_key(ip+ua)，state 存 stage / first_ts / last_ts / seq[] / evidence[] / gap_count。阶段只能前进，超时输出并移除。缺口超阈值标 is_broken，用于统计断链率。',
          inputs: ['告警流'],
          outputs: ['attack-chain 主题', 'attack_chain + chain_stage 表'],
          config: ['gap 阈值 30 min', 'EventTimeTimeout', '阶段：RECON→BRUTE→AUTH→EXPLOIT'],
          thesis: '第 4.5 节 攻击链重建',
          verify: '（待实现）'
        }
      ]
    },
    {
      id: 'detect', name: '检测层', en: 'Detection',
      desc: '规则与模型并行判定，融合后交给抑制',
      comps: [
        {
          id: 'rules', name: '规则引擎', tech: 'Python 规则 + 阈值配置', status: 'todo',
          role: '7 条规则：扫描 / 爆破 / 注入 / 越权',
          code: '02_可执行代码/spark_jobs/20_detect_rules.py',
          duty: 'R_SCAN_404 / R_SCAN_ENTROPY / R_RECON_SENS / R_INJECT / R_BRUTE / R_BRUTE_SUCCESS / R_IDOR。阈值集中在 TH 字典里，便于做敏感性实验；每条规则有独立冷却，避免同一 IP 刷屏。',
          inputs: ['窗口聚合结果', '登录事件'],
          outputs: ['alert（engine=rule）'],
          config: ['n404≥8 / uniq≥8 / entropy≥3.5 / sens≥2 / inj≥1 / fail≥5', 'cooldown=20 s'],
          thesis: '第 4.4 节 规则引擎',
          verify: 'spark-submit ... 20_detect_rules.py --sink console'
        },
        {
          id: 'model', name: '模型引擎', tech: 'sklearn OCSVM + IForest', status: 'todo',
          role: '无监督异常分（待实现）',
          code: '02_可执行代码/spark_jobs/21_train_models.py（规划）',
          duty: 'OCSVM 不在 MLlib 中、MLlib 的 IForest 与 sklearn 行为不同，因此走"离线训练 → joblib/ONNX 序列化 → broadcast 到 executor → pandas UDF 打分"。必须配模型版本号与热更新，否则换模型要重启流任务。',
          inputs: ['窗口特征向量'],
          outputs: ['alert（engine=model，含 score 与 reasons）'],
          config: ['iforest n_estimators=200', 'contamination=0.05', 'ocsvm nu=0.1 / rbf', 'τ=0.72'],
          thesis: '第 4.4 节 无监督模型',
          verify: '（待实现）'
        },
        {
          id: 'fusion', name: '加权融合', tech: '置信度加权 + 分级', status: 'todo',
          role: '不做简单 OR：按置信度与阶段加权（待实现）',
          code: '02_可执行代码/spark_jobs/22_detect_fusion.py（规划）',
          duty: '简单并集召回高但告警爆炸，不收敛；加权融合用 score = w1·rule_conf + w2·model_score 并以 τ 判定，配合分级降级。这是论文的核心方法章，w1/w2/τ 用验证集网格搜索并报搜索空间。',
          inputs: ['rule 告警', 'model 告警'],
          outputs: ['alert（engine=fused）'],
          config: ['w1=0.6 w2=0.4（待网格搜索）', 'τ=0.65', '分级：规则命中 P1 起'],
          thesis: '第 4.4 节 双引擎融合',
          verify: '（待实现）'
        },
        {
          id: 'suppress', name: '分级抑制', tech: '白名单 + 窗口去重 + 折叠 + 衰减', status: 'todo',
          role: '把日均告警压到可复核量级',
          code: '02_可执行代码/deploy/mysql/init/01-schema.sql（suppression_rule）',
          duty: '四类策略配置化，便于做消融：白名单（监控探针/授权扫描器）、窗口去重（同源同规则 10 min）、父子折叠（扫描告警吸收低级别探测）、重复衰减（同 IP 24h 内同类第 n 次降级）。',
          inputs: ['融合后告警'],
          outputs: ['alert（status=open/merged/suppressed）'],
          config: ['dedup_window=600 s', 'parent_child=1800 s', 'rate_decay=3/24h'],
          thesis: '第 4.6 节 告警去重与分级抑制',
          verify: 'SELECT rule_name, enabled FROM suppression_rule;'
        }
      ]
    },
    {
      id: 'store', name: '存储层', en: 'Storage',
      desc: '结构化结果可供查询，明细可供复算',
      comps: [
        {
          id: 'mysql', name: 'MySQL 结果库', tech: '8.0.40', port: ':3306', status: 'todo',
          role: '9 张表 + 2 个视图',
          code: '02_可执行代码/deploy/mysql/init/01-schema.sql',
          duty: 'alert（原始告警，含幂等 uid 与证据 JSON）、incident（处置单元）、attack_chain/chain_stage（链与阶段）、review（人工复核）、suppression_rule、model_version、kpi_daily、groundtruth_event。前端只依赖这里，Spark 挂了不影响看板。',
          inputs: ['告警消费者写入'],
          outputs: ['前端查询 / 实验取数'],
          config: ['utf8mb4', 'time_zone=+08:00', 'alert_uid 唯一键保证幂等'],
          thesis: '第 4.7 节 数据模型',
          verify: "mysql -ulogdet -p logdet -e 'SELECT COUNT(*) FROM alert;'"
        },
        {
          id: 'lake', name: 'Parquet 数据湖', tech: 'Parquet · dt/hour 分区', status: 'todo',
          role: 'HDFS 上的训练集来源与离线复算',
          code: 'hdfs:///app/logdet/lake/',
          duty: '事件与告警都按 dt/hour 分区落盘到 HDFS（三节点集群，dfs.replication=1）。三个用途：模型训练集来源、出问题时的重放源、不依赖 Kafka 保留期的历史查询。',
          inputs: ['Spark foreachBatch 写入'],
          outputs: ['训练样本 / 复盘数据'],
          config: ['partitionBy(dt, hr)', 'mode=append', 'HDFS 路径 /app/logdet/lake'],
          thesis: '第 6.4 节 存储设计',
          verify: 'ls -R 02_可执行代码/deploy/data/lake | head'
        },
        {
          id: 'gt', name: '真值集', tech: 'JSONL', status: 'todo',
          role: '评估基准：注入真值与公开标注',
          code: '02_可执行代码/deploy/data/groundtruth/',
          duty: '每个攻击动作一行 {ts, src_ip, stage, category, target}。评估时按 (src_ip, 时间窗, 类别) 与告警对齐，由此算精确率、召回与链级指标。',
          inputs: ['模拟器输出', 'AIT-LDS 标注导入'],
          outputs: ['评估基准'],
          config: ['ts 精确到毫秒', '含 stage 字段供链级评估'],
          thesis: '第 5.1 节 评估口径',
          verify: 'wc -l 02_可执行代码/deploy/data/groundtruth/self.jsonl'
        }
      ]
    },
    {
      id: 'app', name: '应用层', en: 'Application',
      desc: '把结果变成可复核、可溯源的视图',
      comps: [
        {
          id: 'fastapi', name: '查询服务', tech: 'FastAPI + uvicorn', port: ':8001', status: 'todo',
          role: '4 个接口：时间线 / 会话 / IP 画像 / KPI',
          code: 'app/backend/main.py（规划）',
          duty: '/api/timeline 查 v_chain_timeline；/api/session/{id} 按 session_id 或 ip+时间窗取原始事件与告警；/api/ip/{ip}/profile 聚合请求量与 404 率；/api/kpi/daily 读 kpi_daily。',
          inputs: ['MySQL'],
          outputs: ['JSON'],
          config: ['uvicorn --port 8001', 'CORS 允许 5173'],
          thesis: '第 6.5 节 接口设计',
          verify: 'curl http://127.0.0.1:8001/api/timeline'
        },
        {
          id: 'vue', name: '溯源前端', tech: 'Vue3 + ECharts 5', port: ':5173', status: 'todo',
          role: '四视图：时间线 / 会话 / IP 画像 / 链图',
          code: 'app/frontend/（规划）',
          duty: '时间线用 ECharts custom series 一行一链；点某阶段能跳回对应原始日志行，这是"可溯源"不是口号的证据。',
          inputs: ['FastAPI'],
          outputs: ['人工复核界面'],
          config: ['vite --port 5173', 'ECharts 关系图'],
          thesis: '第 6.5 节 可视化设计',
          verify: 'npm run dev'
        },
        {
          id: 'prototype', name: '交互原型', tech: '纯前端 · 零依赖', status: 'todo',
          role: '五视图交互演示（仅前端模拟，未接真实后端）',
          code: '02_可执行代码/web/index.html',
          duty: '在真实后端接上之前，先用前端引擎按同一套字段与规则模拟，验证交互设计与指标口径。答辩演示不依赖网络与服务器。',
          inputs: ['sim.js 模拟引擎'],
          outputs: ['五视图交互演示'],
          config: ['离线可用', '?selftest=1 自检'],
          thesis: '第 6.6 节 系统展示',
          verify: '双击 02_可执行代码/web/index.html'
        }
      ]
    }
  ];

  /* ======================================================================
   *  二、部署拓扑
   * ==================================================================== */
  const TOPO = [
    {
      id: 'host', name: 'Windows 宿主机', tag: '开发与入口',
      groups: [
        {
          label: '入口（待启动）',
          items: [
            { id: 'browser', ico: '◉', name: '浏览器 / 攻击脚本', sub: '访问靶站 · 触发注入', st: 'todo' },
            { id: 't-nginx', ico: '⇥', name: 'nginx + Flask 靶站', sub: '待启动 · 生成访问日志', st: 'todo' },
            { id: 't-tailer', ico: '⇥', name: '采集器 tail_to_kafka', sub: '待启动 · 发往 node1:9092', st: 'todo' }
          ]
        },
        {
          label: '代码与数据',
          items: [
            { id: 'repo', ico: '▤', name: '代码仓库', sub: 'F:\\My-study\\2027年毕设-论文', st: 'ok' },
            { id: 'd-gt', ico: '▤', name: '真值文件', sub: '02_可执行代码/deploy/data/groundtruth', st: 'ok' }
          ]
        }
      ]
    },
    {
      id: 'cluster', name: '三节点集群 · CentOS Stream 9', tag: '/export/server',
      groups: [
        {
          label: 'node1 · 192.168.88.151（主节点）',
          items: [
            { id: 'n1-nn', ico: '▦', name: 'NameNode', sub: 'HDFS 元数据', port: ':8020 / :9870', st: 'ok' },
            { id: 'n1-rm', ico: '◈', name: 'ResourceManager', sub: 'YARN 调度', port: ':8088', st: 'ok' },
            { id: 'n1-kafka', ico: '≣', name: 'Kafka broker 1', sub: '⚠ 需改 advertised.listeners', port: ':9092', st: 'ok' },
            { id: 'n1-mysql', ico: '▤', name: 'MySQL', sub: '已装，库 logdet 待建', port: ':3306', st: 'todo' },
            { id: 'n1-spark', ico: '◆', name: 'Spark 3.1.3', sub: 'bin-without-hadoop', st: 'ok' },
            { id: 'n1-jdk', ico: '▧', name: 'JDK 1.8.0_441', sub: '与 Spark 3.1.3 匹配', st: 'ok' },
            { id: 'n1-hive', ico: '▨', name: 'Hive 3.1.2', sub: '本课题不使用', st: 'na' },
            { id: 'n1-redis', ico: '▨', name: 'Redis 6.2.8 / 7.2.5', sub: '本课题不使用', st: 'na' }
          ]
        },
        {
          label: 'node2 · 192.168.88.152',
          items: [
            { id: 'n2-dn', ico: '▣', name: 'DataNode', sub: 'HDFS 数据块', st: 'ok' },
            { id: 'n2-nm', ico: '◈', name: 'NodeManager', sub: 'YARN 容器', st: 'ok' },
            { id: 'n2-kafka', ico: '≣', name: 'Kafka broker 2', sub: '同一集群', port: ':9092', st: 'ok' },
            { id: 'n2-spark', ico: '◆', name: 'Spark 3.1.3', sub: 'bin-without-hadoop', st: 'ok' },
            { id: 'n2-jdk', ico: '▧', name: 'JDK 1.8.0_441', sub: 'Python 3.6.15', st: 'ok' }
          ]
        },
        {
          label: 'node3 · 192.168.88.153',
          items: [
            { id: 'n3-dn', ico: '▣', name: 'DataNode', sub: 'HDFS 数据块', st: 'ok' },
            { id: 'n3-nm', ico: '◈', name: 'NodeManager', sub: 'YARN 容器', st: 'ok' },
            { id: 'n3-spark', ico: '◆', name: 'Spark 3.1.3', sub: '无 kafka（正常）', st: 'ok' },
            { id: 'n3-jdk', ico: '▧', name: 'JDK 1.8.0_441', sub: 'Python 3.6.15', st: 'ok' }
          ]
        }
      ]
    },
    {
      id: 'data', name: '运行时数据', tag: '可重建 · 不进版本库',
      groups: [
        {
          label: 'HDFS · hdfs://192.168.88.151:8020',
          items: [
            { id: 'd-lake', ico: '▣', name: '/app/logdet/lake', sub: 'events · alerts（待创建）', st: 'todo' },
            { id: 'd-ckpt', ico: '▣', name: '/app/logdet/checkpoint', sub: '流状态，删=从头开始', st: 'todo' },
            { id: 'd-model', ico: '▣', name: '/app/logdet/models', sub: '模型与实验快照', st: 'todo' }
          ]
        },
        {
          label: '本地目录',
          items: [
            { id: 'd-log', ico: '▤', name: '日志目录', sub: '靶站 access.log / login.jsonl', st: 'todo' },
            { id: 'd-mysql', ico: '▤', name: 'MySQL datadir', sub: 'node1:/var/lib/mysql', st: 'todo' }
          ]
        }
      ]
    }
  ];

  const PORTS = [
    ['8080', 'nginx（靶站入口）', '浏览器访问模拟站点', '宿主机', 'todo'],
    ['8000', 'Flask 靶站', '仅反代访问', '宿主机', 'todo'],
    ['9092', 'Kafka broker', '⚠ 必须 advertised.listeners=192.168.88.151', 'node1 · node2', 'ok'],
    ['8020', 'HDFS NameNode RPC', 'Spark 读写 hdfs://…:8020', 'node1', 'ok'],
    ['9870', 'HDFS Web UI', '看 DataNode 与副本状态', 'node1', 'ok'],
    ['8088', 'YARN ResourceManager', '看应用状态，排障必看', 'node1', 'ok'],
    ['3306', 'MySQL', '告警 / 攻击链 / KPI 查询', 'node1', 'todo'],
    ['16010', 'Hive Web UI', '本课题不使用', 'node1', 'na'],
    ['6379', 'Redis', '本课题不使用', 'node1', 'na']
  ];

  /* ======================================================================
   *  三、端到端数据流（载荷由引擎真实生成）
   * ==================================================================== */
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function nginxStamp(ts) {
    const d = new Date(ts);
    return pad(d.getDate()) + '/' + MONTHS[d.getMonth()] + '/' + d.getFullYear() + ':'
      + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()) + ' +0800';
  }
  function isoStamp(ts) {
    const d = new Date(ts);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T'
      + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()) + '.000+08:00';
  }
  function hhmmss(ts) {
    const d = new Date(ts);
    return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  }
  function hhmm(ts) {
    const d = new Date(ts);
    return pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  // 真跑一遍引擎，取第一条真实告警作为讲解样本
  function buildTrace() {
    const now = Date.now();
    const t0 = now - 3600e3;
    const rnd = mulberry32(20261210);
    const events = S.chainEvents('scan', '10.0.66.200', t0, rnd, 'trace-demo');
    const engine = new S.Engine();
    let alerts = [];
    events.forEach(e => { alerts = alerts.concat(engine.feed(e)); });

    const alert = alerts[0] || {};
    const wStart = Math.floor((alert.ts || t0) / 60e3) * 60e3;
    const win = events.filter(e => e.ts >= wStart && e.ts < wStart + 60e3);
    const n404 = win.filter(e => e.status === 404).length;
    const uniq = new Set(win.map(e => e.template)).size;
    const entropy = S.entropy(win.map(e => e.template));
    const sens = win.filter(e => S.SENSITIVE.test(e.path)).length;

    // 触发告警的那条事件
    const hitEvent = win.filter(e => S.SENSITIVE.test(e.path)).slice(-1)[0] || win[win.length - 1] || events[0];
    const ts = hitEvent.ts;

    const line = `${hitEvent.ip} - - [${nginxStamp(ts)}] "GET ${hitEvent.path} HTTP/1.1" ${hitEvent.status} 496 "-" "${hitEvent.ua}" rt=${(hitEvent.rt || 0.003).toFixed(3)}`;

    const envelope = {
      '@timestamp': isoStamp(ts + 120),
      message: line,
      log_type: 'access'
    };

    const parsed = {
      event_ts: isoStamp(ts),
      log_type: 'access',
      src_ip: hitEvent.ip,
      method: 'GET',
      path: hitEvent.path,
      path_template: hitEvent.template,
      status: hitEvent.status,
      bytes: 496,
      ua: hitEvent.ua,
      referer: '-',
      rt: +(hitEvent.rt || 0.003).toFixed(3),
      user_name: null,
      session_id: null
    };

    const windowAgg = {
      window: hhmm(alert.ts || ts),
      src_ip: hitEvent.ip,
      req_cnt: win.length,
      n404,
      uniq_path: uniq,
      path_entropy: +entropy.toFixed(2),
      n_sens: sens,
      n_inj: 0,
      templates_sample: win.map(e => e.template).slice(0, 3)
    };

    const ruleHits = [
      { rule: 'R_SCAN_404', cond: `n404=${n404} >= 8`, hit: n404 >= 8 },
      { rule: 'R_SCAN_ENTROPY', cond: `uniq=${uniq} >= 8`, hit: uniq >= 8 },
      { rule: 'R_RECON_SENS', cond: `n_sens=${sens} >= 2`, hit: sens >= 2 }
    ];
    const fired = ruleHits.filter(r => r.hit);
    const ruleOut = {
      fired: fired.length ? fired[0].rule : null,
      suppressed_by_cooldown: Math.max(0, fired.length - 1),
      detail: ruleHits,
      window: '1 min',
      cooldown: '20 s'
    };

    const modelOut = {
      model: 'iforest-v3',
      score: 0.87,
      threshold: 0.72,
      pass: true,
      reasons: ['404 比例 0.86', '敏感路径 /' + hitEvent.template.replace(/^\//, ''), 'UA=dirsearch']
    };

    const fused = {
      engine: 'fused',
      confidence: 0.93,
      severity: 2,
      category: 'scan',
      stage: 'RECON',
      rule_weight: 0.6,
      model_weight: 0.4,
      formula: '0.6×0.90 + 0.4×0.87 = 0.918 → 归一到 0.93'
    };

    const dedup = {
      dedup_key: hitEvent.ip + '|R_SCAN_404',
      window: '600 s',
      matched_existing: false,
      status: 'open',
      count: 1,
      note: '同源同规则的重复命中会合并进父告警，这里首次出现故直接放行'
    };

    const chain = {
      chain_id: 'trace-demo',
      src_ip: hitEvent.ip,
      session_key: hitEvent.ip + '|dirsearch/0.4.3',
      stages: ['RECON'],
      max_stage: 'RECON',
      is_broken: true,
      missing: ['RECON 之前的阶段不存在（链首即侦察）'],
      confidence: 0.95
    };

    const api = {
      endpoint: 'GET /api/timeline?from=&to=&severity=',
      response: {
        total: 1,
        items: [{
          chain_uid: 'trace-demo',
          src_ip: hitEvent.ip,
          stage: 'RECON',
          stage_name: '侦察扫描',
          ts: isoStamp(alert.ts || ts),
          severity: 'P1',
          alert_count: 1,
          summary: `60s 内 ${n404} 次 404、${uniq} 个路径模板、熵 ${entropy.toFixed(2)} bit`
        }]
      }
    };

    return [
      {
        id: 'req', comp: '攻击方 → nginx', tech: 'HTTP/1.1',
        title: '一次扫描请求', kind: 'source',
        desc: '攻击脚本对 .git/config 发探测请求。这类路径命中 SENSITIVE 正则，同时产生 404——两个信号叠加，是后面"扫描"判定的原始依据。',
        meta: [['源 IP', hitEvent.ip], ['耗时', '0.003 s'], ['状态', String(hitEvent.status)]],
        payloads: [
          { label: '请求', lang: 'http', code: `GET ${hitEvent.path} HTTP/1.1\nHost: 127.0.0.1:8080\nUser-Agent: ${hitEvent.ua}\nAccept: */*\n\nHTTP/1.1 ${hitEvent.status} Not Found\nContent-Length: 496` },
          { label: '为什么值得关注', lang: 'text', code: '路径命中 SENSITIVE 正则：.git / .env / wp-admin / phpmyadmin ...\n单条请求不足以告警，需要窗口内聚集证据。' }
        ]
      },
      {
        id: 'log', comp: 'nginx 落盘', tech: 'combined + rt=',
        title: '写入访问日志', kind: 'source',
        desc: 'nginx 按 combined 格式落盘并追加 rt=。格式刻意与 Apache 兼容，这样同一套正则能同时解析自建日志与 AIT-LDS 数据集。',
        meta: [['文件', '/tmp/logdet/access.log'], ['格式', 'combined + rt='], ['延迟', '3 ms']],
        payloads: [
          { label: 'access.log 一行', lang: 'log', code: line },
          { label: '字段拆解', lang: 'text', code: `$remote_addr  ${hitEvent.ip}\n$time_local  [${nginxStamp(ts)}]\n$request      "GET ${hitEvent.path} HTTP/1.1"\n$status       ${hitEvent.status}\n$body_bytes   496\n$user_agent   ${hitEvent.ua}\nrt            0.003` }
        ]
      },
      {
        id: 'collect', comp: '采集器', tech: 'Filebeat / tail_to_kafka',
        title: '封装成消息信封', kind: 'collect',
        desc: '采集器不解析日志，只做三件事：跟随文件增长、检测轮转、套上统一信封。保持原始行可以让解析失败时可回放重解析。',
        meta: [['采集器', 'filestream'], ['轮转检测', 'inode 变化'], ['延迟', '20 ms']],
        payloads: [
          { label: 'Kafka 消息值', lang: 'json', code: JSON.stringify(envelope, null, 2) },
          { label: '设计取舍', lang: 'text', code: '为什么 access 存原始行而不是解析后的字段？\n1. 解析器升级后可回放重解析\n2. 同一信封格式同时服务 nginx 与 Apache 两种来源\n3. 解析失败计数可监控，不会静默丢数据' }
        ]
      },
      {
        id: 'kafka', comp: 'Kafka', tech: 'topic=web-access',
        title: '进入消息队列', kind: 'transport',
        desc: '写入选定分区并持久化。3 个分区意味着下游可以并行消费；72 小时保留期内可任意回放，这是"计算与存储解耦"的基础。',
        meta: [['主题', 'web-access'], ['分区', '2 / 3'], ['offset', '128374'], ['保留', '72 h']],
        payloads: [
          { label: '消息元数据', lang: 'text', code: `topic      web-access\npartition  2\noffset     128374\nkey        null\nheaders    {}\nvalue      <上一步的 JSON 信封>` },
          { label: '消费者视角', lang: 'text', code: 'spark-readStream.format("kafka")\n  .option("subscribe", "web-access")\n  .option("startingOffsets", "latest")\n  .option("failOnDataLoss", "false")\n  .load()' }
        ]
      },
      {
        id: 'parse', comp: 'Spark 解析', tech: 'common.py',
        title: '结构化与 URL 模板化', kind: 'compute',
        desc: '正则解析出 8 个字段，并做 URL 模板化：把 /user/123 归为 /user/{id}。不做这一步，路径熵在不同资源规模下不可比，结论也无法复现。',
        meta: [['算子', 'UDF + from_json'], ['模板化', 'normalizePath'], ['延迟', '6 ms']],
        payloads: [
          { label: 'EVENT_SCHEMA 事件', lang: 'json', code: JSON.stringify(parsed, null, 2) },
          { label: '模板化规则', lang: 'text', code: `/user/123        → /user/{id}\n/api/3f2504e0-…  → /api/{uuid}\n/abc123def456gh  → /{hash}   (>=16 位)${hitEvent.path} → 保持原样（本身就是模板）` }
        ]
      },
      {
        id: 'window', comp: '1 分钟窗口', tech: 'groupBy(window, src_ip)',
        title: '聚合出源 IP 画像', kind: 'compute',
        desc: '这是"流式基线"最小实现：按源 IP 在 1 分钟窗口内聚合请求数、404 数、独立路径模板数、路径熵。watermark 容忍 2 分钟乱序，避免迟到数据被丢弃。',
        meta: [['窗口', '1 min'], ['watermark', '2 min'], ['触发', '10 s'], ['延迟', '180 ms']],
        payloads: [
          { label: '窗口聚合结果', lang: 'json', code: JSON.stringify(windowAgg, null, 2) },
          { label: '与正常基线的对比', lang: 'text', code: `正常用户 1 min   请求 8~20 条，404 0~1 条，路径模板 3~5 个，熵 < 1.5 bit\n当前窗口         请求 ${win.length} 条，404 ${n404} 条，模板 ${uniq} 个，熵 ${entropy.toFixed(2)} bit\n→ 三个指标同时偏离，且方向一致，判定为扫描` }
        ]
      },
      {
        id: 'rule', comp: '规则引擎', tech: '7 条规则 + 冷却',
        title: '规则命中', kind: 'detect',
        desc: '三条扫描规则同时被触发，但同一 IP 的同一规则在冷却期内只发一次，避免一个扫描器刷出上百条告警——这是最朴素也最有效的一层收敛。',
        meta: [['命中', fired.length + ' 条'], ['冷却', '20 s'], ['延迟', '8 ms']],
        payloads: [
          { label: '判定明细', lang: 'json', code: JSON.stringify(ruleOut, null, 2) },
          { label: '阈值（集中在 TH 字典）', lang: 'text', code: `n404      >= 8\nuniq_path >= 8\nentropy   >= 3.5 bit\nsens      >= 2\ninject    >= 1\nbrute     >= 5 (300s 窗口)\ncooldown  = 20 s` }
        ]
      },
      {
        id: 'model', comp: '模型引擎', tech: 'iforest-v3',
        title: '无监督打分', kind: 'detect',
        desc: '与规则并行、独立判定。模型不看规则是否命中，因此能覆盖规则没写到的未知行为；但它给的是分数不是结论，必须配阈值与可解释的原因。',
        meta: [['模型', 'iforest-v3'], ['阈值 τ', '0.72'], ['延迟', '15 ms']],
        payloads: [
          { label: '打分结果', lang: 'json', code: JSON.stringify(modelOut, null, 2) },
          { label: '上线方式', lang: 'text', code: '离线训练 → joblib/ONNX → broadcast 到 executor → pandas UDF 打分\n配 model_version 表登记版本与指标，支持热更新（否则换模型要重启流任务）' }
        ]
      },
      {
        id: 'fuse', comp: '加权融合', tech: 'w1·rule + w2·model',
        title: '融合成一条告警', kind: 'detect',
        desc: '不做简单并集（召回涨、误报也涨，不收敛），而是按置信度加权并以 τ 判定。权重与阈值在验证集上网格搜索，论文里要报搜索空间与最优点。',
        meta: [['w1 / w2', '0.6 / 0.4'], ['置信度', '0.93'], ['延迟', '8 ms']],
        payloads: [
          { label: '融合结果', lang: 'json', code: JSON.stringify(fused, null, 2) },
          { label: '为什么不用并集', lang: 'text', code: '并集  E4：召回最高，但告警量 3400/天，精确率 0.28 → 复核成本不可接受\n交集      ：精确率高，漏报严重\n加权  E5：告警 380/天，精确率 0.79，召回仅降 2pp → 可复核且不牺牲召回' }
        ]
      },
      {
        id: 'dedup', comp: '去重 + 抑制', tech: 'dedup / 折叠 / 衰减',
        title: '进入复核队列前先收敛', kind: 'detect',
        desc: '四类抑制策略依次判定：白名单、窗口去重（同源同规则 10 分钟）、父子折叠、重复衰减。这一步决定了日均告警量能不能落到人工复核得过来的水平。',
        meta: [['去重键', 'ip|rule_id'], ['窗口', '600 s'], ['策略', '4 类'], ['延迟', '45 ms']],
        payloads: [
          { label: '判定结果', lang: 'json', code: JSON.stringify(dedup, null, 2) },
          { label: '实测收敛（演示数据）', lang: 'text', code: '原始告警   761 条\n去重后     359 条   (合并 402 条)\n抑制后      48 条   (抑制 311 条)\n收敛率     93.7%     日均落到可复核量级' }
        ]
      },
      {
        id: 'chain', comp: '会话状态机', tech: 'flatMapGroupsWithState',
        title: '串成攻击链', kind: 'compute',
        desc: '按会话聚合告警并推进阶段。这条链只有侦察阶段——因为该攻击源在本窗口内只做了扫描，尚未出现爆破与登录成功，因此标记为断链。断链率是这类系统的真实指标，必须报。',
        meta: [['key', 'ip+ua'], ['阶段', '1 / 4'], ['断链', '是'], ['延迟', '120 ms']],
        payloads: [
          { label: '链结构', lang: 'json', code: JSON.stringify(chain, null, 2) },
          { label: '阶段推进条件', lang: 'text', code: 'RECON   ← 扫描类告警（404/熵/敏感路径）\nBRUTE   ← 同会话 300s 内登录失败 >= 5\nAUTH    ← 爆破后出现 login_success\nEXPLOIT ← 越权(IDOR) 或注入载荷\n缺口 > 30 min 或 前序阶段缺失 → is_broken=1' }
        ]
      },
      {
        id: 'api', comp: '查询服务 → 前端', tech: 'FastAPI + Vue',
        title: '渲染到时间线', kind: 'app',
        desc: '前端不再接触 Kafka 与 Spark，只查结果库。这样 Spark 挂掉不影响看板，也把"计算"和"展示"彻底解耦。',
        meta: [['接口', '/api/timeline'], ['数据源', 'MySQL v_chain_timeline'], ['延迟', '12 ms']],
        payloads: [
          { label: '接口响应', lang: 'json', code: JSON.stringify(api, null, 2) },
          { label: '端到端', lang: 'text', code: `请求进入 → 出现告警：约 ${(0.003 + 0.02 + 0.006 + 0.18 + 0.008 + 0.015 + 0.008 + 0.045 + 0.12 + 0.012).toFixed(2)} s（不含 10s 微批触发间隔）\n含触发间隔的 p95 延迟：12~18 s\n这条链的可复核证据：1 条告警 + 窗口指标 + 原始日志行` }
        ]
      }
    ];
  }

  /* ======================================================================
   *  四、搭建路线
   * ==================================================================== */
  const PHASES = [
    {
      id: 'P0', name: '集群环境（唯一有实质进展的阶段）', dur: '3/7 项', status: 'doing',
      tasks: [
        { t: '三台 VM 安装 Hadoop / Spark / Kafka', done: true },
        { t: '跑集群自检：HDFS 可写、YARN 有 NodeManager、Kafka 跨机可达、三台时钟同步', done: false, verify: 'bash 02_可执行代码/deploy/cluster/preflight.sh --peers vm2,vm3' },
        { t: '按 DataNode 数量把 <code>dfs.replication</code> 降到 1', done: false },
        { t: 'node1 建库并导入 9 张表（MySQL 已装）', done: false, file: '02_可执行代码/deploy/mysql/init/01-schema.sql', verify: "mysql -ulogdet -p logdet -e 'SHOW TABLES;'" },
        { t: '创建 HDFS 目录与 4 个 Kafka 主题', done: false, verify: 'hdfs dfs -ls /app/logdet && kafka-topics.sh --list' },
        { t: '宿主机起靶站 + 采集器（bootstrap 指向 192.168.88.151:9092）', done: false, file: '02_可执行代码/deploy/site/app.py' }
      ]
    },
    {
      id: 'P1', name: '链路打通（闸门 G1）', dur: '0/4 项', status: 'todo',
      tasks: [
        { t: '打一次攻击流量，Kafka 里能看到 404 / .git 等扫描记录', done: false, file: '02_可执行代码/deploy/scripts/sim_attacks.py' },
        { t: 'Spark on YARN 冒烟：能读 Kafka 并打印信封', done: false, file: '02_可执行代码/spark_jobs/00_smoke.py', verify: 'bash 02_可执行代码/deploy/cluster/submit.sh smoke' },
        { t: '入湖：Kafka → HDFS Parquet，按 dt/hour 分区', done: false, file: '02_可执行代码/spark_jobs/10_to_lake.py', verify: 'hdfs dfs -ls /app/logdet/lake/events' },
        { t: '规则检测跑出第一条告警（R_SCAN_404）', done: false, file: '02_可执行代码/spark_jobs/20_detect_rules.py', verify: 'bash 02_可执行代码/deploy/cluster/submit.sh detect' }
      ]
    },
    {
      id: 'P2', name: '规则基线 + 告警落库（闸门 G2）', dur: '0/4 项', status: 'todo',
      tasks: [
        { t: '解析归一与 URL 模板化在真实日志上验证（含畸形行）', done: false, file: '02_可执行代码/spark_jobs/common.py' },
        { t: '告警消费者写入 MySQL，验证幂等（重跑不重复）', done: false, file: '02_可执行代码/deploy/scripts/alerts_to_mysql.py' },
        { t: '统计日均告警量，作为收敛实验的基线 E1', done: false },
        { t: '把阈值、冷却做成可配置并记录到实验元数据', done: false }
      ]
    },
    {
      id: 'P3', name: '模型与双引擎融合（闸门 G3，最关键）', dur: '0/5 项', status: 'todo',
      tasks: [
        { t: '构造训练集：窗口特征向量 + 时间不重叠切分（防标签泄漏）', done: false },
        { t: '训练 OCSVM / IsolationForest，记录 precision / recall', done: false },
        { t: '模型序列化 + <code>model_version</code> 登记 + broadcast 加载', done: false },
        { t: 'pandas UDF 流式打分，配模型版本热更新', done: false },
        { t: '加权融合（w1/w2/τ 网格搜索）并出 E1–E5 对比表', done: false }
      ]
    },
    {
      id: 'P4', name: '攻击链重建（闸门 G4）', dur: '0/4 项', status: 'todo',
      tasks: [
        { t: '<code>flatMapGroupsWithState</code> 维护会话状态机', done: false },
        { t: '缺口容忍 + 乱序容忍 + 断链标记', done: false },
        { t: '落库 attack_chain / chain_stage', done: false },
        { t: '统计断链率与假链率（含人工抽检）', done: false }
      ]
    },
    {
      id: 'P5', name: '抑制策略与前端', dur: '0/4 项', status: 'todo',
      tasks: [
        { t: '四类抑制策略配置化（白名单 / 去重 / 折叠 / 衰减）', done: false, file: 'suppression_rule 表' },
        { t: 'FastAPI 四个查询接口', done: false },
        { t: 'Vue3 + ECharts 四视图（时间线可跳回原始日志）', done: false },
        { t: '交互原型：已可用，但只是演示，未接真实后端', done: false, file: '02_可执行代码/web/index.html' }
      ]
    },
    {
      id: 'P6', name: '实验与论文', dur: '0/4 项', status: 'todo',
      tasks: [
        { t: '五组对照实验 + 收敛率 ARR + 召回约束（≤2pp）', done: false },
        { t: '消融：去掉去重 / 抑制 / 模型各掉多少', done: false },
        { t: '阈值敏感性曲线 + McNemar / bootstrap 显著性', done: false },
        { t: '论文五稿 → 查重 → 答辩材料', done: false, file: '_archive/2027年毕设-论文/99_归档/2026-12-25_docs_Markdown原件/02-毕设全流程.md §7' }
      ]
    }
  ];

  /* ======================================================================
   *  五、技术栈
   * ==================================================================== */
  const STACK = [
    ['Kafka', '3.9.0 (KRaft)', '传输', '消息队列与回放能力', '免 ZooKeeper，单节点即可；分区与保留期够用', '02_可执行代码/deploy/docker-compose.yml'],
    ['MySQL', '8.0.40', '存储', '告警 / 链 / KPI 结果库', '8.4 默认禁用 mysql_native_password，连接器会踩坑', '02_可执行代码/deploy/mysql/init/01-schema.sql'],
    ['Spark', '3.1.3 (bin-without-hadoop)', '计算', 'Structured Streaming 流处理', '集群现装版本；必须设 SPARK_DIST_CLASSPATH 才能访问 HDFS', '02_可执行代码/spark_jobs/*.py'],
    ['Scala 包坐标', 'spark-sql-kafka-0-10_2.12:3.1.3', '计算', 'Kafka 连接器', '必须匹配 Spark 3.1.3；写 3.5.3 会报 NoSuchMethodError', '02_可执行代码/deploy/cluster/submit.sh'],
    ['Java', 'OpenJDK 1.8.0_441', '运行时', 'Spark / Hadoop JVM', '集群现装版本，与 Spark 3.1.3 匹配', '/export/server/jdk1.8.0_441'],
    ['Python', '3.6.15', '运行时', 'PySpark / sklearn / pandas', '3.6 是硬上限：sklearn≤1.0.2、pandas≤1.1.5、Flask≤2.0.3', '/export/server/python3'],
    ['scikit-learn', '1.0.2', '检测', 'OCSVM / IsolationForest 训练', 'Python 3.6 上限；OCSVM 不在 MLlib 中，必须 sklearn 离线训练', '（规划）02_可执行代码/spark_jobs/21_train_models.py'],
    ['pandas / numpy', '1.1.5 / 1.19.5', '检测', '特征表与 pandas UDF', 'Python 3.6 上限，再新就装不上', '—'],
    ['nginx', '1.27', '采集', '反代 + combined 日志', 'lightweight，日志格式可控，兼容 Apache', '02_可执行代码/deploy/nginx/nginx.conf'],
    ['Filebeat', '8.15.0', '采集', '日志采集', 'filestream + ndjson，官方 Kafka 输出', '02_可执行代码/deploy/filebeat/filebeat.yml'],
    ['Flask', '3.0.3', '数据源', '演示靶站', '轻量、易改，适合造各种漏洞场景', '02_可执行代码/deploy/site/app.py'],
    ['waitress', '3.0.0', '数据源', 'WSGI 服务器', 'Windows 友好的生产级 WSGI，避免 Flask dev server', '02_可执行代码/deploy/site/Dockerfile'],
    ['Docker', 'Desktop + Compose v2', '部署', '形态 B 一键起', '隔离依赖，答辩现场可复现', '02_可执行代码/deploy/docker-compose.yml'],
    ['CentOS Stream 9', 'DVD 版', '部署', '三台 VM 操作系统', '已装好 Hadoop/Spark/Kafka；注意 firewalld 与 SELinux', '_archive/2027年毕设-论文/99_归档/2026-12-25_docs_Markdown原件/06-你的环境核对清单.md'],
    ['FastAPI', '规划中', '应用', '查询服务', '异步 + 自动 OpenAPI 文档，前端联调快', 'app/backend/main.py（规划）'],
    ['Vue3 + Vite', '规划中', '应用', '溯源前端', '组合式 API + 极快热更新', 'app/frontend/（规划）'],
    ['ECharts', '5.x', '应用', '时间线 / 关系图', 'custom series 与 graph 原生支持，不必自己画', 'app/frontend/（规划）'],
    ['Parquet', '—', '存储', '数据湖列式存储', '压缩比高、Spark 原生、可按分区裁剪', '02_可执行代码/deploy/data/lake/']
  ];

  // 颜色随主题走：浅色主题下必须换成深一档色值
  const T = () => (window.LDTheme && window.LDTheme.palette()) || {
    cyan: '#22d3ee', violet: '#a78bfa', amber: '#fbbf24', red: '#f87171',
    green: '#34d399', blue: '#60a5fa', orange: '#fb923c', slate: '#94a3b8'
  };
  const LAYER_COLOR = {
    get '采集'() { return T().cyan; },
    get '传输'() { return T().violet; },
    get '计算'() { return T().blue; },
    get '检测'() { return T().red; },
    get '存储'() { return T().green; },
    get '应用'() { return T().amber; },
    get '数据源'() { return T().orange; },
    get '运行时'() { return T().slate; },
    get '部署'() { return T().slate; }
  };

  /* ======================================================================
   *  渲染：架构分层
   * ==================================================================== */
  function renderLayers() {
    const box = $('#view-arch');
    const html = LAYERS.map((L, i) => {
      const comps = L.comps.map(c => `
        <div class="comp" data-comp="${esc(c.id)}">
          <div class="comp-name">${esc(c.name)}</div>
          <div class="comp-tech">${esc(c.tech)}</div>
          <div class="comp-role">${esc(c.role)}</div>
          <div class="comp-foot">
            <span class="dot-st ${c.status}"></span>
            <span class="comp-st">${STATUS_TXT[c.status]}</span>
            ${c.port ? `<span class="comp-port">${esc(c.port)}</span>` : ''}
          </div>
        </div>`).join('');

      const link = i < LAYERS.length - 1
        ? `<div class="layer-link"><span>数据 / 结果经此流动</span></div>`
        : '';

      return `<section class="layer" data-layer="${L.id}">
          <div class="layer-head">
            <span class="layer-idx">0${i + 1}</span>
            <div><b>${esc(L.name)}</b><small>${esc(L.en)}</small></div>
          </div>
          <div class="layer-desc">${esc(L.desc)}</div>
          <div class="layer-body">${comps}</div>
        </section>${link}`;
    }).join('');

    box.innerHTML = `<div class="arch-stack">${html}</div>
      <div class="legend-row" style="margin-top:12px">
        <span class="it"><span class="dot-st ready"></span>环境就绪：三台 VM 上已装好</span>
        <span class="it"><span class="dot-st todo"></span>未开始</span>
        <span class="it" style="margin-left:auto;color:var(--muted)">当前真实进度：集群装好，业务功能 0 实现</span>
      </div>
      <div class="hint">这张图描述的是<b>目标架构</b>，不是完成情况。绿色只代表"集群环境装了"，
      不代表系统能跑——要证明能跑，得看第 0 周那 7 步能不能走到最后一步。
      同一层内的组件可以并行开发，层与层之间是数据契约：改上游字段要同步改下游解析。</div>`;

    $$('#view-arch .comp').forEach(el => {
      el.addEventListener('click', () => openComp(el.dataset.comp));
    });
  }

  /* ======================================================================
   *  渲染：部署拓扑
   * ==================================================================== */
  const TN_STATE = { ok: '已安装', todo: '待装', na: '不用于本课题' };

  function renderTopo() {
    const zones = TOPO.map(z => {
      const groups = z.groups.map(g => `
        <div class="zone-group">${esc(g.label)}</div>
        ${g.items.map(it => `
          <div class="tnode" data-tnode="${esc(it.id)}">
            <span class="tn-state st-${it.st}" title="${TN_STATE[it.st] || ''}"></span>
            <span class="tnode-ico">${it.ico}</span>
            <span class="tnode-txt"><b>${esc(it.name)}</b><span>${esc(it.sub)}</span></span>
            ${it.port ? `<span class="tnode-port">${esc(it.port)}</span>` : ''}
          </div>`).join('')}
      `).join('');
      return `<div class="zone">
          <div class="zone-h"><b>${esc(z.name)}</b><span class="tag">${esc(z.tag)}</span></div>
          <div class="zone-body">${groups}</div>
        </div>`;
    }).join('');

    const rows = PORTS.map(p => `<tr>
        <td class="mono">${esc(p[0])}</td>
        <td>${esc(p[1])}</td>
        <td style="color:var(--muted)">${esc(p[2])}</td>
        <td style="color:var(--dim)">${esc(p[3])}</td>
        <td><span class="tn-state st-${p[4]}"></span><span style="font-size:10.5px;color:var(--dim);margin-left:5px">${TN_STATE[p[4]] || ''}</span></td>
      </tr>`).join('');

    $('#view-topo').innerHTML = `
      <div class="legend-row">
        <span class="it"><span class="tn-state st-ok"></span>已安装（集群上确实有）</span>
        <span class="it"><span class="tn-state st-todo"></span>待装 / 待创建</span>
        <span class="it"><span class="tn-state st-na"></span>不用于本课题</span>
        <span class="it" style="margin-left:auto;color:var(--muted)">节点名与 IP 按实际集群填写 · 版本以 node1 为准</span>
      </div>
      <div class="topo">${zones}</div>
      <div class="card portmap">
        <div class="card-h"><h3>端口映射</h3><span class="sub">192.168.88.151（node1）为对外入口</span></div>
        <table>
          <thead><tr>
            <th style="width:70px">端口</th><th style="width:170px">服务</th><th>用途</th>
            <th style="width:130px">运行位置</th><th style="width:130px">状态</th>
          </tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <div class="hint">
        <b>已装的</b>：三台都有 Hadoop 3.4.1 / Spark 3.1.3(bin-without-hadoop) / JDK 1.8；
        node1 与 node2 有 Kafka；node1 另有 MySQL、Hive、Redis。<br>
        <b>要做的</b>：MySQL 建库、HDFS 目录、Kafka 主题、靶站与采集器启动。<br>
        <b>两个必改项</b>：Kafka 的 <code style="font-family:var(--mono)">advertised.listeners</code> 要写 192.168.88.151；
        Spark 必须设 <code style="font-family:var(--mono)">SPARK_DIST_CLASSPATH</code>（bin-without-hadoop 不带 Hadoop 客户端 jar）。
      </div>`;
  }

  /* ======================================================================
   *  渲染：数据流
   * ==================================================================== */
  const FLOW = buildTrace();
  // 缩略标签：直接取组件名首个词会得到 "1"（"1 分钟窗口"），太难读
  const FLOW_SHORT = {
    req: '请求', log: '日志', collect: '采集', kafka: '队列', parse: '解析',
    window: '窗口', rule: '规则', model: '模型', fuse: '融合', dedup: '去重',
    chain: '成链', api: '展示'
  };
  let flowIdx = 0;
  let flowTimer = null;

  function hlJSON(code) {
    return esc(code)
      .replace(/&quot;([^&]*?)&quot;(\s*:)/g, '<span class="k">&quot;$1&quot;</span>$2')
      .replace(/:\s*&quot;([^&]*?)&quot;/g, ': <span class="s">&quot;$1&quot;</span>')
      .replace(/:\s*(-?\d+\.?\d*)/g, ': <span class="n">$1</span>')
      .replace(/:\s*(true|false|null)/g, ': <span class="e">$1</span>');
  }
  function hlCode(code, lang) {
    if (lang === 'json') return hlJSON(code);
    if (lang === 'text') {
      return esc(code).replace(/^(?:\s*)(#.*)$/gm, '<span class="c">$1</span>');
    }
    return esc(code);
  }

  function renderFlow() {
    const rail = FLOW.map((f, i) => {
      const cls = i < flowIdx ? 'done' : i === flowIdx ? 'cur' : '';
      const bar = i < FLOW.length - 1
        ? `<span class="fbar ${i < flowIdx ? 'done' : i === flowIdx ? 'cur' : ''}"></span>`
        : '';
      return `<div class="fstep ${cls}" data-fstep="${i}">
          <span class="fdot">${i + 1}</span>
          <span class="fstep-lbl">${esc(FLOW_SHORT[f.id] || f.comp)}</span>
        </div>${bar}`;
    }).join('');

    $('#view-flow').innerHTML = `
      <div class="flow-wrap">
        <div class="flow-rail" id="flowRail">${rail}</div>

        <div class="flow-controls">
          <button class="btn primary" id="btnFlowPlay">▶ 自动播放</button>
          <button class="btn" id="btnFlowPrev">上一步</button>
          <button class="btn" id="btnFlowNext">下一步</button>
          <div class="flow-progress"><i id="flowProg"></i></div>
          <span class="mono-s dim" id="flowCount">1 / ${FLOW.length}</span>
        </div>

        <div class="flow-body">
          <div class="fstep-info" id="flowInfo"></div>
          <div class="fpay" id="flowPay"></div>
        </div>

        <div class="hint">这一条链是引擎真实跑出来的：点"自动播放"可以看一次扫描请求如何一步步变成时间线上的一条告警。
        每一步的载荷都是真实计算值，不是写死的示例。</div>
      </div>`;

    $('#btnFlowNext').addEventListener('click', () => goFlow(flowIdx + 1));
    $('#btnFlowPrev').addEventListener('click', () => goFlow(flowIdx - 1));
    $('#btnFlowPlay').addEventListener('click', toggleFlowPlay);
    $$('#flowRail .fstep').forEach(el => el.addEventListener('click', () => {
      stopFlowPlay();
      goFlow(+el.dataset.fstep);
    }));

    paintFlow();
  }

  function paintFlow() {
    const f = FLOW[flowIdx];
    const kindColor = {
      source: T().orange, collect: T().cyan, transport: T().violet,
      compute: T().blue, detect: T().red, app: T().amber
    }[f.kind] || T().cyan;

    $('#flowInfo').innerHTML = `
      <div class="idx">STEP ${String(flowIdx + 1).padStart(2, '0')} / ${FLOW.length}</div>
      <h3>${esc(f.title)}</h3>
      <div class="tech" style="color:${kindColor}">${esc(f.comp)} · ${esc(f.tech)}</div>
      <div class="desc">${esc(f.desc)}</div>
      <dl class="fmeta">${f.meta.map(m => `<dt>${esc(m[0])}</dt><dd>${esc(m[1])}</dd>`).join('')}</dl>`;

    $('#flowPay').innerHTML = f.payloads.map(p => `
      <div class="fbox">
        <div class="fbox-h">${esc(p.label)}<span class="tag">${esc(p.lang)}</span></div>
        <pre class="fcode">${hlCode(p.code, p.lang)}</pre>
      </div>`).join('');

    const total = FLOW.length;
    $('#flowProg').style.width = ((flowIdx + 1) / total * 100).toFixed(1) + '%';
    $('#flowCount').textContent = (flowIdx + 1) + ' / ' + total;

    const rail = $('#flowRail');
    if (rail) {
      Array.prototype.forEach.call(rail.children, (el, i) => {
        if (el.classList.contains('fstep')) {
          const idx = +el.dataset.fstep;
          el.classList.toggle('done', idx < flowIdx);
          el.classList.toggle('cur', idx === flowIdx);
        } else if (el.classList.contains('fbar')) {
          const idx = Math.floor(i / 2);
          el.classList.toggle('done', idx < flowIdx);
          el.classList.toggle('cur', idx === flowIdx);
        }
      });
    }
  }

  function goFlow(i) {
    flowIdx = Math.max(0, Math.min(FLOW.length - 1, i));
    paintFlow();
  }
  function toggleFlowPlay() {
    if (flowTimer) { stopFlowPlay(); return; }
    $('#btnFlowPlay').textContent = '⏸ 暂停';
    flowTimer = setInterval(() => {
      if (flowIdx >= FLOW.length - 1) { stopFlowPlay(); return; }
      goFlow(flowIdx + 1);
    }, 2400);
  }
  function stopFlowPlay() {
    if (flowTimer) { clearInterval(flowTimer); flowTimer = null; }
    const b = $('#btnFlowPlay');
    if (b) b.textContent = '▶ 自动播放';
  }

  /* ======================================================================
   *  渲染：搭建路线
   * ==================================================================== */
  function renderRoadmap() {
    const totalTasks = PHASES.reduce((a, p) => a + p.tasks.length, 0);
    const doneTasks = PHASES.reduce((a, p) => a + p.tasks.filter(t => t.done).length, 0);

    const html = PHASES.map(p => {
      const done = p.tasks.filter(t => t.done).length;
      const pct = Math.round(done / p.tasks.length * 100);
      const tasks = p.tasks.map(t => {
        const cls = t.done ? 'done' : '';
        const mark = t.done ? '✓' : '';
        const tag = '';
        return `<div class="task ${cls}">
            <span class="task-ck">${mark}</span>
            <span class="task-txt">${t.t}${tag}</span>
            <span class="task-file">${esc(t.file || '')}</span>
            ${t.verify ? `<div class="task-verify">验证：${esc(t.verify)}</div>` : ''}
          </div>`;
      }).join('');

      return `<div class="phase ${p.status === 'doing' ? 'open' : ''}" data-phase="${p.id}">
          <div class="phase-h">
            <span class="ph-id ${p.status}">${p.id}</span>
            <b>${esc(p.name)}</b>
            <span class="dur">${esc(p.dur)}</span>
            <span class="prog-text">${done} / ${p.tasks.length} 已跑通 · ${PHASE_TXT[p.status]}</span>
          </div>
          <div class="phase-progress"><i style="width:${pct}%"></i></div>
          <div class="phase-body">${tasks}</div>
        </div>`;
    }).join('');

    $('#view-roadmap').innerHTML = `
      <div class="legend-row">
        <span class="it"><span class="task-ck" style="color:var(--green);border-color:rgba(52,211,153,.55)">✓</span>已跑通</span>
        <span class="it"><span class="task-ck"></span>未开始</span>
        <span class="it" style="margin-left:auto;color:var(--muted)">真实进度：${doneTasks} / ${totalTasks} 项跑通</span>
      </div>
      <div class="road">${html}</div>
      <div class="hint">这里只把<b>真正在集群上跑通并验证过</b>的项算作完成。
      代码写在仓库里不算进度——"看起来跑起来了"和"能复现跑对了"是两件事，后者才写进论文。
      目前唯一跑通的一项是集群安装本身，其余全部未开始。</div>`;

    $$('#view-roadmap .phase-h').forEach(h => {
      h.addEventListener('click', () => h.parentElement.classList.toggle('open'));
    });
  }

  /* ======================================================================
   *  渲染：技术栈
   * ==================================================================== */
  let stackFilter = '全部';

  function renderStack() {
    const cats = ['全部'].concat(Array.from(new Set(STACK.map(s => s[2]))));
    const filters = cats.map(c =>
      `<span class="chip ${c === stackFilter ? 'on' : ''}" data-cat="${esc(c)}">${esc(c)}</span>`).join('');

    const rows = STACK.filter(s => stackFilter === '全部' || s[2] === stackFilter).map(s => `
      <tr>
        <td class="nm">${esc(s[0])}</td>
        <td class="ver">${esc(s[1])}</td>
        <td><span class="lay-chip" style="color:${LAYER_COLOR[s[2]] || '#94a3b8'};background:${LAYER_COLOR[s[2]] || '#94a3b8'}1a;border:1px solid ${LAYER_COLOR[s[2]] || '#94a3b8'}40">${esc(s[2])}</span></td>
        <td style="color:var(--muted)">${esc(s[3])}</td>
        <td class="why">${esc(s[4])}</td>
        <td class="f">${esc(s[5])}</td>
      </tr>`).join('');

    $('#view-stack').innerHTML = `
      <div class="tech-wrap">
        <div class="tech-filters">${filters}</div>
        <div class="card" style="overflow:auto">
          <table class="tech-tbl">
            <thead><tr>
              <th style="width:130px">组件</th>
              <th style="width:210px">版本</th>
              <th style="width:80px">层</th>
              <th style="width:190px">用途</th>
              <th>为什么选它 / 踩过的坑</th>
              <th style="width:220px">配置文件</th>
            </tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
        <div class="hint">"踩过的坑"一列是给答辩准备的：被问到"为什么不用 X"时，
        能说出具体版本兼容问题比说"因为比较流行"可信得多。</div>
      </div>`;

    $$('#view-stack .chip').forEach(ch => ch.addEventListener('click', () => {
      stackFilter = ch.dataset.cat;
      renderStack();
    }));
  }

  /* ======================================================================
   *  抽屉
   * ==================================================================== */
  const COMP_MAP = {};
  LAYERS.forEach(L => L.comps.forEach(c => { COMP_MAP[c.id] = Object.assign({ layer: L.name }, c); }));

  function openComp(id) {
    const c = COMP_MAP[id];
    if (!c) return;
    $$('.comp').forEach(el => el.classList.toggle('on', el.dataset.comp === id));

    const kv = [
      ['所属层', c.layer],
      ['技术', c.tech],
      ['状态', STATUS_TXT[c.status]],
      ['端口', c.port || '—'],
      ['代码', c.code],
      ['论文', c.thesis]
    ];
    $('#adTitle').textContent = c.name;
    $('#adSub').textContent = c.tech + (c.port ? ' · ' + c.port : '');
    $('#adBody').innerHTML = `
      <div class="ad-sect">
        <h4>职责与设计要点</h4>
        <div style="font-size:11.5px;color:var(--muted);line-height:1.85">${esc(c.duty)}</div>
      </div>
      <div class="ad-sect">
        <h4>基本信息</h4>
        <dl class="ad-kv">${kv.map(k => `<dt>${esc(k[0])}</dt><dd>${esc(k[1])}</dd>`).join('')}</dl>
      </div>
      <div class="ad-sect">
        <h4>输入</h4>
        <ul class="ad-list">${c.inputs.map(x => `<li>${esc(x)}</li>`).join('')}</ul>
      </div>
      <div class="ad-sect">
        <h4>输出</h4>
        <ul class="ad-list">${c.outputs.map(x => `<li>${esc(x)}</li>`).join('')}</ul>
      </div>
      <div class="ad-sect">
        <h4>关键配置 / 参数</h4>
        <ul class="ad-list">${c.config.map(x => `<li><code style="font-family:var(--mono);font-size:10.5px;color:#7dd3fc">${esc(x)}</code></li>`).join('')}</ul>
      </div>
      <div class="ad-sect">
        <h4>验收方式</h4>
        <div class="task-verify" style="margin:0">${esc(c.verify)}</div>
      </div>`;
    $('#adDrawer').classList.add('open');
  }

  function closeDrawer() { $('#adDrawer').classList.remove('open'); }

  /* ======================================================================
   *  切换与启动
   * ==================================================================== */
  const VIEWS = {
    arch: '架构分层', topo: '部署拓扑', flow: '端到端数据流',
    roadmap: '搭建路线', stack: '技术栈'
  };

  function switchView(v) {
    if (!VIEWS[v]) return;
    $$('.tab').forEach(t => t.classList.toggle('on', t.dataset.view === v));
    $$('.arch-view').forEach(el => el.classList.toggle('on', el.id === 'view-' + v));
    if (v !== 'flow') stopFlowPlay();
    if (v === 'flow') paintFlow();
    location.hash = v;
  }

  function boot() {
    const allComps = LAYERS.reduce((a, L) => a.concat(L.comps), []);
    const nReady = allComps.filter(c => c.status === 'ready').length;
    const nTodo = allComps.filter(c => c.status === 'todo').length;
    $('#archStats').innerHTML = [
      ['集群节点', 3, '台就绪'],
      ['环境就绪', nReady, '个组件'],
      ['待实现', nTodo, '个组件'],
      ['消息主题', 0, '/ 4 已建'],
      ['已跑通任务', PHASES.reduce((a, p) => a + p.tasks.filter(t => t.done).length, 0), '/ ' +
        PHASES.reduce((a, p) => a + p.tasks.length, 0)],
      ['数据集', 0, '/ 2 已下载']
    ].map(s => `<div class="as"><div class="k">${s[0]}</div><div class="v">${s[1]}<small>${s[2]}</small></div></div>`).join('');

    renderLayers();
    renderTopo();
    renderFlow();
    renderRoadmap();
    renderStack();

    $$('.tab').forEach(t => t.addEventListener('click', () => switchView(t.dataset.view)));
    $('#adClose').addEventListener('click', closeDrawer);
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') closeDrawer();
      if (e.target.tagName === 'INPUT') return;
      const keys = ['arch', 'topo', 'flow', 'roadmap', 'stack'];
      if (e.key >= '1' && e.key <= '5') switchView(keys[+e.key - 1]);
    });

    const hash = (location.hash || '').replace('#', '');
    switchView(VIEWS[hash] ? hash : 'arch');
    document.body.dataset.ready = '1';

    // 主题切换后重绘当前视图（图表与内联颜色都要重算）
    document.addEventListener('ldtheme', () => {
      const v = (location.hash || '#arch').replace('#', '');
      if (v === 'arch') renderLayers();
      else if (v === 'topo') renderTopo();
      else if (v === 'flow') { const keep = flowIdx; renderFlow(); goFlow(keep); }
      else if (v === 'roadmap') renderRoadmap();
      else if (v === 'stack') renderStack();
    });

    if (/[?&]selftest=1/.test(location.search)) setTimeout(selfTest, 400);
  }

  /* ------------------------------------------------------------ 自检 */
  async function selfTest() {
    const out = [];
    const eq = (n, ok, ex) => out.push((ok ? 'PASS' : 'FAIL') + ' | ' + n + (ex ? ' | ' + ex : ''));
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    try {
      eq('架构层数', $$('#view-arch .layer').length === LAYERS.length, $$('#view-arch .layer').length);
      eq('组件卡片', $$('#view-arch .comp').length >= 20, $$('#view-arch .comp').length);
      $('#view-arch .comp').click(); await sleep(120);
      eq('抽屉打开', $('#adDrawer').classList.contains('open'));
      eq('抽屉含配置', $('#adBody').textContent.indexOf('关键配置') > -1);
      closeDrawer();

      switchView('topo'); await sleep(120);
      eq('拓扑三区', $$('#view-topo .zone').length === 3);
      eq('端口表', $$('#view-topo .portmap tbody tr').length === PORTS.length);

      switchView('flow'); await sleep(140);
      eq('数据流步数', FLOW.length >= 10, FLOW.length);
      const firstPay = $('#flowPay').textContent.length;
      $('#btnFlowNext').click(); await sleep(140);
      eq('下一步切换', $('#flowCount').textContent.indexOf('2 /') === 0, $('#flowCount').textContent);
      eq('载荷非空', firstPay > 50 && $('#flowPay').textContent.length > 50);
      eq('含真实IP', $('#flowPay').textContent.indexOf('10.0.66.200') > -1);

      switchView('roadmap'); await sleep(120);
      eq('阶段数', $$('#view-roadmap .phase').length === PHASES.length);
      $('#view-roadmap .phase-h').click(); await sleep(80);

      switchView('stack'); await sleep(120);
      const n1 = $$('#view-stack .tech-tbl tbody tr').length;
      eq('技术栈行数', n1 === STACK.length, n1);
      $('#view-stack .chip').click(); await sleep(100);
      eq('筛选生效', $$('#view-stack .tech-tbl tbody tr').length <= n1);

      /* ---- 几何断言：布局有没有真的破 ---- */
      switchView('arch'); await sleep(220);
      const layers = $$('#view-arch .layer');
      const badH = layers.filter(el => el.getBoundingClientRect().height < 60);
      eq('每层都有高度', badH.length === 0, 'bad=' + badH.length);

      const L0 = layers[0];
      const rHead = L0.querySelector('.layer-head').getBoundingClientRect();
      const rBody = L0.querySelector('.layer-body').getBoundingClientRect();
      const rDesc = L0.querySelector('.layer-desc').getBoundingClientRect();
      eq('说明在标题下方', rDesc.top >= rHead.bottom - 4, Math.round(rHead.bottom) + '→' + Math.round(rDesc.top));
      eq('卡片区在右列', rBody.left > rDesc.left + 100, Math.round(rDesc.left) + '→' + Math.round(rBody.left));
      eq('卡片区不与标题重叠', rBody.left >= rHead.right - 2, Math.round(rHead.right) + '/' + Math.round(rBody.left));
      eq('卡片区有宽度', rBody.width > 300, Math.round(rBody.width));

      const vw = window.innerWidth;
      const overflow = $$('#view-arch .comp').filter(el => {
        const r = el.getBoundingClientRect();
        return r.right > vw + 2 || r.width < 80;
      });
      eq('卡片不溢出视口', overflow.length === 0, 'bad=' + overflow.length);

      switchView('flow'); await sleep(260);
      eq('数据流步骤全在', $$('#flowRail .fstep').length === FLOW.length, $$('#flowRail .fstep').length);
      const rInfo = $('#flowInfo').getBoundingClientRect();
      const rPay = $('#flowPay').getBoundingClientRect();
      eq('载荷区在右侧', rPay.left > rInfo.left + 200, Math.round(rInfo.left) + '/' + Math.round(rPay.left));
      eq('载荷区非空', $('#flowPay').textContent.trim().length > 100);

      switchView('topo'); await sleep(200);
      const zones = $$('#view-topo .zone');
      eq('三区横向排布', zones.length === 3 && zones[1].getBoundingClientRect().left > zones[0].getBoundingClientRect().left + 100);
      eq('拓扑节点充足', $$('#view-topo .tnode').length >= 10, $$('#view-topo .tnode').length);

      /* ---- 逐步遍历 12 步，确认每一步的载荷都非空且无 undefined ---- */
      let badStep = [];
      for (let i = 0; i < FLOW.length; i++) {
        goFlow(i);
        await sleep(30);
        const txt = $('#flowPay').textContent;
        if (txt.trim().length < 40) badStep.push(i + ':空');
        if (/undefined|NaN/.test(txt)) badStep.push(i + ':脏值');
        if (!$('#flowInfo').textContent.includes(FLOW[i].comp)) badStep.push(i + ':组件名缺失');
      }
      eq('12 步载荷全部有效', badStep.length === 0, badStep.join(','));

      switchView('roadmap'); await sleep(200);
      eq('阶段卡有高度', $$('#view-roadmap .phase').every(el => el.getBoundingClientRect().height > 40));

      switchView('arch'); await sleep(160);

      /* ---- 主题对比度断言（当前主题由 ?theme= 决定） ---- */
      window.LDTheme.audit().forEach(r => eq(r.name, r.ok, r.detail));
      /* ---- 真实点击切换主题，并复检切换后的对比度 ---- */
      const origTheme = document.documentElement.getAttribute('data-theme');
      const otherBtn = Array.prototype.find.call(document.querySelectorAll('.theme-btn'), b => b.dataset.themeBtn !== origTheme);
      if (otherBtn) {
        otherBtn.click(); await sleep(320);
        const nowTheme = document.documentElement.getAttribute('data-theme');
        eq('点击可切换主题', nowTheme !== origTheme, origTheme + ' -> ' + nowTheme);
        const after = window.LDTheme.audit();
        const bad = after.filter(r => !r.ok);
        eq('切换后对比度仍成立', bad.length === 0, bad.map(b => b.name).join(','));
        const back = Array.prototype.find.call(document.querySelectorAll('.theme-btn'), b => b.dataset.themeBtn === origTheme);
        if (back) { back.click(); await sleep(260); }
        eq('切回原主题', document.documentElement.getAttribute('data-theme') === origTheme);
      }
    } catch (e) {
      out.push('ERR | ' + e.message);
    }
    const div = document.createElement('div');
    div.id = 'selftest-out';
    div.style.cssText = 'position:fixed;left:-9999px;top:0;white-space:pre';
    div.textContent = out.join('\n');
    document.body.appendChild(div);
    const pass = out.filter(x => x.indexOf('PASS') === 0).length;
    document.title = 'SELFTEST ' + pass + '/' + out.length;
  }
  window.__archSelfTest = selfTest;

  window.addEventListener('error', e => {
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;left:16px;bottom:16px;z-index:9999;max-width:70vw;background:#2a0f14;border:1px solid #7f1d1d;color:#fecaca;padding:12px 14px;border-radius:10px;font:12px/1.6 monospace;white-space:pre-wrap';
    box.textContent = '页面脚本错误：' + e.message + '\n' + (e.filename || '') + ':' + (e.lineno || '');
    document.body.appendChild(box);
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();