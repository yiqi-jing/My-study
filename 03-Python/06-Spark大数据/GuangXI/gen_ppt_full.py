

from pptx import Presentation
from pptx.util import Inches, Pt
from pptx.dml.color import RGBColor
from pptx.enum.text import PP_ALIGN
from pptx.enum.shapes import MSO_SHAPE
import os

BG = RGBColor(0x0C, 0x17, 0x35)
BLUE = RGBColor(0x4A, 0xC7, 0xFF)
WHITE = RGBColor(0xFF, 0xFF, 0xFF)
GRAY = RGBColor(0xCC, 0xCC, 0xCC)
GREEN = RGBColor(0x00, 0xE6, 0x96)
ORANGE = RGBColor(0xFF, 0xA5, 0x00)
YELLOW = RGBColor(0xFF, 0xD7, 0x00)
CARD = RGBColor(0x15, 0x24, 0x4A)
BORDER = RGBColor(0x2A, 0x3F, 0x6E)
CODE = RGBColor(0x0A, 0x10, 0x28)
PINK = RGBColor(0xFF, 0x69, 0xB4)
AQUA = RGBColor(0x7F, 0xFF, 0xD4)
SW = Inches(13.333)
SH = Inches(7.5)
FT = "广西文旅景区客流实时统计与分析系统"
TP = 14

prs = Presentation()
prs.slide_width = SW
prs.slide_height = SH

def bg(s, c):
    f = s.background.fill; f.solid(); f.fore_color.rgb = c

def tb(s, l, t, w, h, tx="", fs=14, c=WHITE, b=False, a=PP_ALIGN.LEFT):
    bx = s.shapes.add_textbox(Inches(l), Inches(t), Inches(w), Inches(h))
    tf = bx.text_frame; tf.word_wrap = True
    p = tf.paragraphs[0]; p.text = tx; p.font.size = Pt(fs)
    p.font.color.rgb = c; p.font.bold = b; p.font.name = "Microsoft YaHei"; p.alignment = a
    return bx, tf

def ap(tf, tx, fs=14, c=WHITE, b=False, a=PP_ALIGN.LEFT, sa=Pt(6)):
    p = tf.add_paragraph(); p.text = tx; p.font.size = Pt(fs)
    p.font.color.rgb = c; p.font.bold = b; p.font.name = "Microsoft YaHei"
    p.alignment = a; p.space_after = sa; return p

def card(s, l, t, w, h, ti, ls, tc=BLUE, ts=16, cs=13):
    sh = s.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(l), Inches(t), Inches(w), Inches(h))
    sh.fill.solid(); sh.fill.fore_color.rgb = CARD; sh.line.color.rgb = BORDER; sh.line.width = Pt(1)
    tf = sh.text_frame; tf.word_wrap = True
    tf.margin_left = Inches(0.2); tf.margin_right = Inches(0.2)
    tf.margin_top = Inches(0.15); tf.margin_bottom = Inches(0.1)
    p = tf.paragraphs[0]; p.text = ti; p.font.size = Pt(ts); p.font.color.rgb = tc
    p.font.bold = True; p.font.name = "Microsoft YaHei"; p.space_after = Pt(8)
    for ln in ls:
        p = tf.add_paragraph(); p.text = "• " + ln; p.font.size = Pt(cs)
        p.font.color.rgb = WHITE; p.font.name = "Microsoft YaHei"; p.space_after = Pt(4)

def cb(s, l, t, w, h, ls, ti="Code"):
    sh = s.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(l), Inches(t), Inches(w), Inches(h))
    sh.fill.solid(); sh.fill.fore_color.rgb = CODE; sh.line.color.rgb = BORDER; sh.line.width = Pt(1)
    tf = sh.text_frame; tf.word_wrap = True
    tf.margin_left = Inches(0.2); tf.margin_right = Inches(0.2)
    tf.margin_top = Inches(0.15); tf.margin_bottom = Inches(0.1)
    p = tf.paragraphs[0]; p.text = "// " + ti; p.font.size = Pt(11)
    p.font.color.rgb = BLUE; p.font.bold = True; p.font.name = "Consolas"; p.space_after = Pt(6)
    for ln in ls:
        p = tf.add_paragraph(); p.text = ln; p.font.size = Pt(10)
        p.font.color.rgb = RGBColor(0xAA, 0xCC, 0xAA); p.font.name = "Consolas"; p.space_after = Pt(2)

def foot(s):
    tb(s, 0.5, 7.0, 12.3, 0.4, FT, fs=9, c=GRAY, a=PP_ALIGN.CENTER)

def pn(s, n):
    tb(s, 12.0, 7.0, 1.0, 0.4, str(n) + "/" + str(TP), fs=9, c=GRAY, a=PP_ALIGN.RIGHT)

def bar(s, ti, st=""):
    sh = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(0), Inches(0), SW, Inches(1.1))
    sh.fill.solid(); sh.fill.fore_color.rgb = RGBColor(0x08, 0x10, 0x28); sh.line.fill.background()
    tb(s, 0.8, 0.15, 11.5, 0.6, ti, fs=30, c=BLUE, b=True)
    if st: tb(s, 0.8, 0.7, 11.5, 0.4, st, fs=14, c=GRAY)
    ln = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(0.8), Inches(1.05), Inches(2.5), Inches(0.04))
    ln.fill.solid(); ln.fill.fore_color.rgb = BLUE; ln.line.fill.background()

def dl(s, x, y, w, c):
    ln = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(x), Inches(y), Inches(w), Inches(0.03))
    ln.fill.solid(); ln.fill.fore_color.rgb = c; ln.line.fill.background()

def bul(s, l, t, w, h, its, fs=15, ti="", ts=18, tc=BLUE):
    bx, tf = tb(s, l, t, w, h, "", fs=fs)
    if ti:
        p = tf.paragraphs[0]; p.text = ti; p.font.size = Pt(ts)
        p.font.color.rgb = tc; p.font.bold = True; p.space_after = Pt(10)
    first = not ti
    for it in its:
        if first: p = tf.paragraphs[0]; first = False
        else: p = tf.add_paragraph()
        p.text = "▸ " + it; p.font.size = Pt(fs); p.font.color.rgb = WHITE
        p.font.name = "Microsoft YaHei"; p.space_after = Pt(6)

print("Helpers ready.")

# ===== Slide 1: Cover =====
s1 = prs.slides.add_slide(prs.slide_layouts[6]); bg(s1, BG)
dl(s1, 0, 2.2, 0.08, BLUE); dl(s1, 3.5, 2.2, 0.04, GREEN); dl(s1, 7.0, 2.2, 0.06, ORANGE)
tb(s1, 1.5, 2.6, 10.3, 1.2, "广西文旅景区客流实时统计与分析系统", fs=38, c=WHITE, b=True, a=PP_ALIGN.CENTER)
tb(s1, 1.5, 3.8, 10.3, 0.6, "基于 Spark + Kafka 的流批一体大数据平台", fs=22, c=BLUE, a=PP_ALIGN.CENTER)
dl(s1, 4.5, 4.5, 4.3, BLUE)
for i, tx in enumerate(["实训方向：B组 · 文旅大数据", "答辩人：________    学号：________    班级：________", "指导教师：________"]):
    tb(s1, 1.5, 4.8 + i * 0.45, 10.3, 0.4, tx, fs=18, c=GRAY, a=PP_ALIGN.CENTER)
foot(s1); pn(s1, 1)
print("Slide 1 done")

# ===== Slide 2: Background =====
s2 = prs.slides.add_slide(prs.slide_layouts[6]); bg(s2, BG); bar(s2, "项目背景与意义", "Project Background & Significance")
bul(s2, 0.8, 1.5, 11.5, 3.0, [
    "广西是旅游大省，拥有漓江、德天瀑布、银滩、青秀山、涠洲岛等丰富文旅资源",
    "2023年广西接待国内游客超8亿人次，旅游总收入超9000亿元，位居全国前列",
    "传统景区管理依赖人工统计与经验判断，难以实时掌握客流动态与密度分布",
    "大数据技术可从海量实时数据中提取洞察，助力广西文旅数字化转型",
], fs=16, ti="📌 项目背景")
bul(s2, 0.8, 4.3, 11.5, 2.5, [
    "实时监控：实现景区客流实时统计与可视化大屏，秒级掌握景区动态",
    "智能预警：设定客流阈值自动告警，防范踩踏等安全风险",
    "数据驱动：为文旅管理部门提供决策数据支撑，优化资源配置",
    "技术示范：探索Spark+Kafka流批一体架构在文旅领域的落地方案",
], fs=16, ti="🎯 选题意义")
foot(s2); pn(s2, 2)
print("Slide 2 done")

# ===== Slide 3: Architecture =====
s3 = prs.slides.add_slide(prs.slide_layouts[6]); bg(s3, BG); bar(s3, "系统架构图", "System Architecture — 五层架构设计")
layers = [
    ("📡 数据生产层", BLUE, ["Python Kafka Producer 模拟5个景区客流数据", "每秒发送2条JSON数据，包含9个字段", "5%概率生成异常数据用于鲁棒性测试"]),
    ("🔄 数据传输层", GREEN, ["Kafka 消息队列（Topic: guangxi-tour-stream）", "高吞吐、低延迟、支持持久化", "解耦数据生产与消费，保障系统弹性"]),
    ("💾 数据存储层", ORANGE, ["HDFS（Parquet + Snappy 压缩）存储原始数据", "Hive 数仓：ODS → DWD → DWS → ADS 四层建模", "MySQL 业务库：ADS 指标同步，支撑大屏 API"]),
    ("⚙️ 数据计算层", YELLOW, ["Spark Structured Streaming：实时流处理（6条并行流）", "Spark SQL：离线 ETL 批处理（ODS → ADS）", "Watermark + Checkpoint 保障端到端一致性"]),
    ("📊 数据可视化层", PINK, ["Flask RESTful API：/api/tour_data 返回 JSON", "ECharts 大屏：卡片 + 折线图 + 条形图 + 饼图", "前端每3秒 Ajax 轮询，数据实时刷新"]),
]
for i, (nm, cl, its) in enumerate(layers):
    y = 1.4 + i * 1.15
    sh = s3.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(0.5), Inches(y), Inches(3.0), Inches(1.0))
    sh.fill.solid(); sh.fill.fore_color.rgb = CARD; sh.line.color.rgb = cl; sh.line.width = Pt(2)
    tf = sh.text_frame; tf.word_wrap = True; tf.margin_left = Inches(0.15); tf.margin_top = Inches(0.15)
    p = tf.paragraphs[0]; p.text = nm; p.font.size = Pt(16); p.font.color.rgb = cl; p.font.bold = True; p.font.name = "Microsoft YaHei"
    if i < 4:
        ar = s3.shapes.add_shape(MSO_SHAPE.DOWN_ARROW, Inches(1.8), Inches(y + 1.02), Inches(0.35), Inches(0.12))
        ar.fill.solid(); ar.fill.fore_color.rgb = cl; ar.line.fill.background()
    ds = s3.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(3.8), Inches(y), Inches(8.8), Inches(1.0))
    ds.fill.solid(); ds.fill.fore_color.rgb = CARD; ds.line.color.rgb = BORDER; ds.line.width = Pt(0.5)
    dtf = ds.text_frame; dtf.word_wrap = True; dtf.margin_left = Inches(0.2); dtf.margin_top = Inches(0.1)
    for j, it in enumerate(its):
        if j == 0: p = dtf.paragraphs[0]
        else: p = dtf.add_paragraph()
        p.text = "• " + it; p.font.size = Pt(12); p.font.color.rgb = GRAY; p.font.name = "Microsoft YaHei"; p.space_after = Pt(3)
foot(s3); pn(s3, 3)
print("Slide 3 done")

# ===== Slide 4: Tech Stack =====
s4 = prs.slides.add_slide(prs.slide_layouts[6]); bg(s4, BG); bar(s4, "技术选型", "Technology Stack")
techs = [
    ("Hadoop 3.4.1", ["分布式存储（HDFS）+ 资源调度（YARN）", "3节点高可用集群部署"], BLUE),
    ("Hive 3.1.2", ["离线数仓建模引擎", "ODS-DWD-DWS-ADS 四层架构"], GREEN),
    ("Spark 3.1.3", ["流批一体计算引擎", "Structured Streaming + Spark SQL"], ORANGE),
    ("Kafka", ["高吞吐消息队列", "解耦数据生产与消费，Topic分区并行"], YELLOW),
    ("MySQL", ["关系型业务数据库", "存储ADS指标，支撑大屏API快速查询"], PINK),
    ("Flask + ECharts", ["轻量级Web框架 + 可视化图表库", "RESTful API + 响应式大屏"], AQUA),
]
for i, (nm, ds, cl) in enumerate(techs):
    col = i % 3; row = i // 3
    x = 0.6 + col * 4.2; y = 1.5 + row * 2.8
    card(s4, x, y, 3.8, 2.5, nm, ds, tc=cl, ts=18, cs=13)
foot(s4); pn(s4, 4)
print("Slide 4 done")

# ===== Slide 5: Cluster =====
s5 = prs.slides.add_slide(prs.slide_layouts[6]); bg(s5, BG); bar(s5, "集群部署与环境配置", "Cluster Deployment & Environment")
card(s5, 0.5, 1.5, 5.8, 2.5, "🖥️ 集群拓扑（3节点）", [
    "Node1 (Master): NameNode + ResourceManager + HiveServer2",
    "Node2 (Worker): DataNode + NodeManager + Kafka Broker",
    "Node3 (Worker): DataNode + NodeManager + Kafka Broker",
    "MySQL: 部署在 Node1，端口 3306",
    "HDFS 副本因子: 3，块大小: 128MB",
], tc=BLUE, ts=18, cs=14)
card(s5, 6.8, 1.5, 5.8, 2.5, "⚙️ 关键环境配置", [
    "Python 3.x + kafka-python + pymysql + flask",
    "Spark: spark.sql.adaptive.enabled = true",
    "Kafka: 3 partitions, replication-factor = 2",
    "Hive: 启用动态分区，Parquet + Snappy 压缩",
    "Flask: debug=False, host=0.0.0.0, port=5000",
], tc=GREEN, ts=18, cs=14)
card(s5, 0.5, 4.3, 12.3, 2.5, "📦 项目代码结构", [
    "tour_producer.py        — Kafka 生产者（仿真数据生成与发送）",
    "tour_consumer.py        — Spark Structured Streaming 流处理（6条并行流）",
    "tour_etl.py             — Spark SQL 离线 ETL（ODS → DWD → DWS → ADS）",
    "tour_common.py          — 公共模块（Schema定义、清洗规则、工具函数）",
    "tour_flask.py           — Flask Web 服务（RESTful API）",
    "templates/index.html    — ECharts 大屏前端（HTML + JS + CSS）",
], tc=ORANGE, ts=18, cs=13)
foot(s5); pn(s5, 5)
print("Slide 5 done")

# ===== Slide 6: Kafka Producer =====
s6 = prs.slides.add_slide(prs.slide_layouts[6]); bg(s6, BG); bar(s6, "Kafka生产者与数据采集", "Kafka Producer & Data Collection")
cb(s6, 0.5, 1.5, 5.5, 2.6, [
    "字段         类型      说明",
    "────────────────────────────────",
    "record_id    String    记录唯一ID",
    "scenic_code  String    景区编码(S001~S005)",
    "scenic_name  String    景区名称",
    "city         String    所在城市",
    "in_time      String    入园时间(ISO8601)",
    "ticket_type  String    票型(成人/儿童/优待)",
    "in_count     Int       入园人数",
    "device_id    String    闸机设备ID",
    "tag          Int       标签(0正常/1异常)",
], ti="仿真数据 JSON Schema（9字段）")
card(s6, 6.5, 1.5, 6.3, 2.6, "🎫 数据模拟策略", [
    "5个景区：漓江(S001)、德天瀑布(S002)、银滩(S003)、青秀山(S004)、涠洲岛(S005)",
    "3种票型随机：成人(70%)、儿童(20%)、优待票(10%)",
    "发送速率：每秒2条，持续运行模拟全天客流",
    "异常生成：5%概率产生人数异常(负数/极大值)、编码非法、时间格式错误",
], tc=GREEN, ts=18, cs=13)
card(s6, 0.5, 4.4, 12.3, 2.4, "🔧 核心代码要点", [
    "KafkaProducer(bootstrap_servers='node1:9092,node2:9092,node3:9092')  —  三节点集群连接",
    "producer.send('guangxi-tour-stream', value=json.dumps(record).encode('utf-8'))  —  JSON序列化发送",
    "random.randint + random.choice  —  模拟真实客流分布（早高峰/平峰/晚高峰/低谷）",
    "time.sleep(0.5)  —  控制发送速率，每0.5秒1条",
], tc=ORANGE, ts=18, cs=14)
foot(s6); pn(s6, 6)
print("Slide 6 done")


# ===== Slide 7: Hive Warehouse =====
s7 = prs.slides.add_slide(prs.slide_layouts[6]); bg(s7, BG); bar(s7, "Hive四层离线数仓", "Hive 4-Layer Data Warehouse (ODS → DWD → DWS → ADS)")
hw_layers = [
    ("ODS 层 (原始数据层)", "ods_tour_visitor", BLUE, [
        "存储 Kafka 消费的原始JSON数据（Parquet + Snappy压缩）",
        "按 dt 分区（yyyy-MM-dd），每日一个分区",
        "保留所有字段，不做清洗，保证数据可追溯"]),
    ("DWD 层 (明细数据层)", "dwd_tour_visitor_valid", GREEN, [
        "tour_common.py 清洗规则：过滤异常数据、非法编码、错误时间",
        "数据类型转换与标准化（in_time → TIMESTAMP 类型）",
        "添加处理时间字段 process_time，标记数据清洗时间"]),
    ("DWS 层 (服务数据层)", "dws_tour_hour_stats / dws_tour_ticket_stats", ORANGE, [
        "dws_tour_hour_stats：按 scenic_code + hour 聚合，COUNT 统计时人次",
        "dws_tour_ticket_stats：按 scenic_code + ticket_type 聚合",
        "输出：各景区分时客流、各票种占比"]),
    ("ADS 层 (应用数据层)", "ads_tour_daily_report", YELLOW, [
        "日报指标：景区名、城市、全天总量、峰值小时、峰值人次",
        "Spark SQL 离线 ETL：INSERT OVERWRITE 按日覆盖",
        "最终同步至 MySQL 业务库，支撑大屏 API 查询"]),
]
for i, (ti, tbl, cl, its) in enumerate(hw_layers):
    y = 1.3 + i * 1.5
    card(s7, 0.5, y, 3.2, 1.35, ti + "\n" + tbl, [its[0]], tc=cl, ts=14, cs=11)
    bx, tf = tb(s7, 4.0, y + 0.05, 8.8, 1.25, "", fs=12, c=GRAY)
    for j, it in enumerate(its[1:]):
        if j == 0: p = tf.paragraphs[0]
        else: p = tf.add_paragraph()
        p.text = "• " + it; p.font.size = Pt(12); p.font.color.rgb = GRAY
        p.font.name = "Microsoft YaHei"; p.space_after = Pt(4)
foot(s7); pn(s7, 7)
print("Slide 7 done")

# ===== Slide 8: Streaming Part 1 =====
s8 = prs.slides.add_slide(prs.slide_layouts[6]); bg(s8, BG); bar(s8, "Structured Streaming 流批一体（上）", "核心重点 — 无界表模型 & Watermark & Checkpoint")
card(s8, 0.5, 1.35, 3.8, 2.8, "🔑 无界表模型", [
    "Kafka流数据 → 不断追加的无界DataFrame",
    "每条新数据 = DataFrame新增一行",
    "流式聚合 = 对无界表做分组查询",
    "支持 append / complete / update 三种输出模式",
], tc=BLUE, ts=17, cs=12)
card(s8, 4.7, 1.35, 3.8, 2.8, "⏱️ Watermark 水印", [
    "处理迟到数据的核心机制",
    "10分钟水印：容许event_time延迟 ≤ 10min",
    "保障1小时滚动窗口统计准确性",
    "watermark = max_event_time - 10min",
    "过期数据自动丢弃，保证状态不膨胀",
], tc=GREEN, ts=17, cs=12)
card(s8, 8.9, 1.35, 3.8, 2.8, "💾 Checkpoint 容错", [
    "每条流独立HDFS checkpoint目录",
    "故障恢复：从最近checkpoint续跑",
    "保存offset + 聚合状态 + schema",
    "实现 exactly-once 端到端语义",
    "示例路径：/checkpoint/tour_stream_v1/",
], tc=ORANGE, ts=17, cs=12)
cb(s8, 0.5, 4.4, 12.3, 2.7, [
    "# 核心代码：从Kafka读取流，解析JSON，应用Watermark",
    "df = spark.readStream \\",
    "    .format('kafka') \\",
    "    .option('kafka.bootstrap.servers', 'node1:9092') \\",
    "    .option('subscribe', 'guangxi-tour-stream') \\",
    "    .option('startingOffsets', 'earliest') \\",
    "    .load()",
    "",
    "parsed_df = df.selectExpr('CAST(value AS STRING)') \\",
    "    .select(from_json('value', schema).alias('data')) \\",
    "    .select('data.*') \\",
    "    .withColumn('event_ts', to_timestamp('in_time')) \\",
    "    .withWatermark('event_ts', '10 minutes')",
], ti="关键代码：Kafka Source + Watermark 定义（tour_consumer.py）")
foot(s8); pn(s8, 8)
print("Slide 8 done")


# ===== Slide 9: Streaming Part 2 =====
s9 = prs.slides.add_slide(prs.slide_layouts[6]); bg(s9, BG); bar(s9, "Structured Streaming 流批一体（下）", "核心重点 — 6条并行流 & ForeachBatch")
streams = [
    ("流1: 全局累计+异常计数", ["complete模式，5秒触发", "累计总人次 total_visitors + 异常条数 abnormal_count", "输出到内存表，供大屏实时数字卡片查询"]),
    ("流2: 分时窗口统计", ["append模式，1小时滚动窗口 + 10分钟watermark", "GROUP BY window, scenic_code 聚合COUNT", "按景区+小时窗口统计客流人次"]),
    ("流3: 超载预警", ["filter: hour_total > 5000", "检测每小时超过5000人次的景区", "结果写入MySQL告警表 + 前端弹窗提示"]),
    ("流4: 异常明细记录", ["filter: tag = 1", "提取所有异常数据，记录异常类型", "输出到HDFS异常目录 /tour/abnormal/"]),
    ("流5: 刷单识别", ["1分钟滑动窗口，GROUP BY device_id", "filter: COUNT > 20（单设备1分钟超20次）", "标记疑似刷单行为，推送告警"]),
    ("流6: HDFS自动落盘", ["流批一体核心：通过foreachBatch写入HDFS", "snappy压缩parquet格式，按dt分区", "Spark SQL批处理可无缝读取该目录"]),
]
for i, (nm, ds) in enumerate(streams):
    col = i % 3; row = i // 3
    x = 0.5 + col * 4.2; y = 1.35 + row * 1.8
    card(s9, x, y, 3.8, 1.65, nm, ds, tc=BLUE, ts=13, cs=10)
cb(s9, 0.5, 5.1, 12.3, 2.0, [
    "# ForeachBatch 流批复用：将微批DataFrame写入外部系统",
    "def write_to_mysql(df, epoch_id):",
    "    df.write.format('jdbc') \\",
    "        .option('url', 'jdbc:mysql://node1:3306/tour_db') \\",
    "        .option('dbtable', 'tour_hour_stats') \\",
    "        .option('user', 'root').option('password', '123456') \\",
    "        .mode('append').save()",
    "",
    "stream_query = windowed_df.writeStream \\",
    "    .foreachBatch(write_to_mysql) \\",
    "    .outputMode('append').trigger(processingTime='5 seconds') \\",
    "    .option('checkpointLocation', '/checkpoint/tour_stream_2/') \\",
    "    .start()",
], ti="关键代码：ForeachBatch + JDBC Sink（流批复用核心）")
foot(s9); pn(s9, 9)
print("Slide 9 done")

# ===== Slide 10: Extended Features =====
s10 = prs.slides.add_slide(prs.slide_layouts[6]); bg(s10, BG); bar(s10, "拓展任务", "Extended Features")
card(s10, 0.5, 1.5, 5.8, 2.5, "🚨 超载预警", [
    "分时客流 > 5000人次/小时 → 自动告警",
    "告警信息：景区名称、当前人次、阈值、时间",
    "MySQL告警表 tour_alerts 持久化存储",
    "前端红色弹窗 + ECharts 告警列表展示",
], tc=ORANGE, ts=18, cs=14)
card(s10, 6.8, 1.5, 5.8, 2.5, "🕵️ 刷单识别", [
    "1分钟滑动窗口 + 设备频次 > 20 次",
    "识别单台闸机设备异常高频上报",
    "标记疑似刷单数据，记录 device_id 与频次",
    "可扩展为 ML 模型做更精准异常检测",
], tc=BLUE, ts=18, cs=14)
card(s10, 0.5, 4.3, 5.8, 2.5, "🎫 分票种统计", [
    "DWS 层按 ticket_type（成人/儿童/优待）聚合",
    "支撑大屏饼图展示票种占比",
    "不同票种对应不同票价策略，辅助营收分析",
    "可下钻至各景区维度，细化票种分布",
], tc=GREEN, ts=18, cs=14)
card(s10, 6.8, 4.3, 5.8, 2.5, "🔮 可扩展方向", [
    "预测模型：ARIMA / LSTM / Prophet 时序预测",
    "告警联动：邮件 + 钉钉/企业微信机器人推送",
    "地图可视化：百度/高德地图热力图叠加",
    "用户画像：结合OTA数据做游客来源分析",
], tc=YELLOW, ts=18, cs=14)
foot(s10); pn(s10, 10)
print("Slide 10 done")

# ===== Slide 11: Flask & ECharts =====
s11 = prs.slides.add_slide(prs.slide_layouts[6]); bg(s11, BG); bar(s11, "Flask接口与ECharts大屏", "Flask API & ECharts Dashboard")
cb(s11, 0.5, 1.5, 5.5, 3.0, [
    "@app.route('/api/tour_data')",
    "def tour_data():",
    "    return jsonify({",
    "        'total_visitors': ...,   # 累计总人次",
    "        'abnormal_count': ...,   # 异常数据条数",
    "        'hour_stats': ...,       # 各景区分时客流",
    "        'top_scenics': ...,      # 景区排行(Top5)",
    "        'ticket_dist': ...,      # 票种分布",
    "        'city_dist': ...,        # 地市分布",
    "        'alerts': ...,           # 告警列表",
    "        'recent_trend': ...,     # 最近趋势",
    "    })",
], ti="Flask 后端 API（tour_flask.py）")
card(s11, 6.5, 1.5, 6.3, 3.0, "📊 大屏布局（8类指标）", [
    "3个实时数字卡片：累计人次｜异常数据｜在线景区",
    "折线图：最近24小时客流趋势（含预警线）",
    "条形图：景区客流 TOP5 排行",
    "饼图1：票种占比（成人/儿童/优待）",
    "饼图2：客流地市分布（桂林/崇左/北海/南宁）",
    "告警列表：滚动展示超载与刷单告警",
], tc=BLUE, ts=18, cs=14)
card(s11, 0.5, 4.8, 12.3, 1.95, "⚡ 技术细节", [
    "自动刷新：前端每3秒 Ajax 轮询 /api/tour_data 接口，数据实时更新",
    "响应式设计：CSS Grid/Flex 布局 + window resize 监听，适配不同屏幕尺寸",
    "ECharts 配置：tooltip + legend + toolbox(dataView/saveAsImage)，支持图表交互与导出",
    "数字滚动动画：CSS transition 实现数字平滑跳动效果，增强视觉冲击力",
], tc=GREEN, ts=18, cs=14)
foot(s11); pn(s11, 11)
print("Slide 11 done")


# ===== Slide 12: Demo =====
s12 = prs.slides.add_slide(prs.slide_layouts[6]); bg(s12, BG); bar(s12, "项目演示说明", "Demonstration Walkthrough (~2分钟)")
demos = [
    ("STEP 1", "启动基础组件", ["启动 Hadoop (HDFS + YARN)", "启动 Kafka", "启动 MySQL", "确认服务状态"], BLUE),
    ("STEP 2", "运行数据生产者", ["python tour_producer.py", "控制台实时刷出 JSON 数据", "Kafka 积压监控"], GREEN),
    ("STEP 3", "提交流处理任务", ["spark-submit tour_consumer.py", "实时消费 Kafka 数据", "结果写入 HDFS/MySQL"], ORANGE),
    ("STEP 4", "执行离线ETL", ["spark-sql -f tour_etl.sql", "ODS→DWD→DWS→ADS逐层加工", "同步MySQL"], YELLOW),
    ("STEP 5", "启动可视化大屏", ["python tour_flask.py", "浏览器访问 http://node1:5000", "观察大屏效果"], PINK),
    ("STEP 6", "观察演示效果", ["实时数字卡片持续跳动", "图表3秒自动刷新", "超载/刷单告警弹出", "数据落盘验证"], AQUA),
]
for i, (step, ti, ds, cl) in enumerate(demos):
    col = i % 3; row = i // 3
    x = 0.5 + col * 4.2; y = 1.4 + row * 2.8
    badge = s12.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(x + 0.1), Inches(y + 0.1), Inches(1.2), Inches(0.4))
    badge.fill.solid(); badge.fill.fore_color.rgb = cl; badge.line.fill.background()
    btf = badge.text_frame; btf.margin_left = Inches(0.05); btf.margin_top = Inches(0.02)
    p = btf.paragraphs[0]; p.text = step; p.font.size = Pt(12); p.font.color.rgb = WHITE; p.font.bold = True
    p.font.name = "Microsoft YaHei"; p.alignment = PP_ALIGN.CENTER
    card(s12, x, y + 0.55, 3.8, 2.0, ti, ds, tc=cl, ts=16, cs=12)
foot(s12); pn(s12, 12)
print("Slide 12 done")

# ===== Slide 13: Summary =====
s13 = prs.slides.add_slide(prs.slide_layouts[6]); bg(s13, BG); bar(s13, "总结与展望", "Summary & Future Work")
card(s13, 0.5, 1.5, 3.8, 2.5, "✅ 项目收获", [
    "深入理解流批一体架构设计与实现",
    "掌握 Kafka + Spark 技术栈实战",
    "熟悉 Hive 四层数仓建模方法论",
    "实践 Flask + ECharts 前后端联动",
    "具备大数据项目从0到1落地能力",
], tc=GREEN, ts=18, cs=14)
card(s13, 4.7, 1.5, 3.8, 2.5, "⚠️ 不足之处", [
    "客流预测模型（LSTM/ARIMA）尚未集成",
    "可视化大屏交互功能有限，缺少地图",
    "缺少账号权限体系与多租户支持",
    "未做性能压测与大规模数据验证",
], tc=ORANGE, ts=18, cs=14)
card(s13, 8.9, 1.5, 3.8, 2.5, "🔮 优化方向", [
    "多分区并行写入 → 提升吞吐至万条/秒",
    "Kryo序列化 → 减少网络传输开销30%+",
    "引入 Prophet/LSTM 客流预测模型",
    "集成企业微信/钉钉实时告警机器人",
    "增加百度/高德地图热力图可视化",
], tc=BLUE, ts=18, cs=14)
card(s13, 0.5, 4.3, 12.3, 2.5, "🚀 核心竞争力总结", [
    "完整的大数据技术栈：Hadoop + Hive + Spark + Kafka + MySQL + Flask + ECharts，覆盖数据采集→传输→存储→计算→可视化全链路",
    "流批一体实践：Structured Streaming实时处理 + Spark SQL离线批处理，ForeachBatch统一流批输出接口",
    "工程化思维：Checkpoint容错、Watermark乱序处理、公共模块复用、五层架构解耦",
    "业务价值落地：超载预警守护游客安全，刷单识别保障数据可信，分票种统计辅助运营决策",
], tc=YELLOW, ts=18, cs=15)
foot(s13); pn(s13, 13)
print("Slide 13 done")

# ===== Slide 14: Thanks =====
s14 = prs.slides.add_slide(prs.slide_layouts[6]); bg(s14, BG)
dl(s14, 1.5, 2.8, 0.08, BLUE); dl(s14, 4.5, 2.8, 0.04, GREEN); dl(s14, 7.5, 2.8, 0.06, ORANGE); dl(s14, 11.0, 2.8, 0.08, BLUE)
tb(s14, 1.5, 3.1, 10.3, 1.0, "致  谢", fs=48, c=WHITE, b=True, a=PP_ALIGN.CENTER)
dl(s14, 5.5, 4.2, 2.3, BLUE)
tb(s14, 1.5, 4.6, 10.3, 0.6, "感谢指导老师的悉心指导！", fs=22, c=GRAY, a=PP_ALIGN.CENTER)
tb(s14, 1.5, 5.3, 10.3, 0.6, "感谢各位评委老师的聆听！", fs=22, c=GRAY, a=PP_ALIGN.CENTER)
foot(s14); pn(s14, 14)
print("Slide 14 done")

# ===== Save =====
from pathlib import Path
output_path = str(Path(__file__).with_name("答辩PPT_广西文旅景区客流实时统计.pptx"))
os.makedirs(os.path.dirname(output_path), exist_ok=True)
prs.save(output_path)
print("PPT saved to: " + output_path)
print("Total slides: " + str(len(prs.slides)))
