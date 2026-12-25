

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
    "广西是旅游大省，拥有漓江、德天瀑布、银滩、青秀山、涶洲岛等丰富文旅资源",
    "2023年广西接待国内游客超8亿人次，旅游总收入超9000亿元，位居全国前列",
    "传统景区管理依赖人工统计与经验判断，难以实时掌握客流动态与密度分布",
    "大数据技术可从海量实时数据中提取洞察，助力广西文旅数字化转型",
], fs=16, ti="U0001f4cc 项目背景")
bul(s2, 0.8, 4.3, 11.5, 2.5, [
    "实时监控：实现景区客流实时统计与可视化大屏，秒级掌握景区动态",
    "智能预警：设定客流阈值自动告警，防范踩踏等安全风险",
    "数据驱动：为文旅管理部门提供决策数据支撑，优化资源配置",
    "技术示范：探索Spark+Kafka流批一体架构在文旅领域的落地方案",
], fs=16, ti="U0001f3af 选题意义")
foot(s2); pn(s2, 2)
print("Slide 2 done")

# ===== Slide 3: Architecture =====
s3 = prs.slides.add_slide(prs.slide_layouts[6]); bg(s3, BG); bar(s3, "系统架构图", "System Architecture — 五层架构设计")
layers = [
    ("U0001f4e1 数据生产层", BLUE, ["Python Kafka Producer 模拟5个景区客流数据", "每秒发送2条JSON数据，包含9个字段", "5%概率生成异常数据用于鲁棒性测试"]),
    ("U0001f504 数据传输层", GREEN, ["Kafka 消息队列（Topic: guangxi-tour-stream）", "高吞吐、低延迟、支持持久化", "解耦数据生产与消费，保障系统弹性"]),
    ("U0001f4be 数据存储层", ORANGE, ["HDFS（Parquet + Snappy 压缩）存储原始数据", "Hive 数仓：ODS → DWD → DWS → ADS 四层建模", "MySQL 业务库：ADS 指标同步，支撑大屏 API"]),
    ("⚙️ 数据计算层", YELLOW, ["Spark Structured Streaming：实时流处理（6条并行流）", "Spark SQL：离线 ETL 批处理（ODS → ADS）", "Watermark + Checkpoint 保障端到端一致性"]),
    ("U0001f4ca 数据可视化层", PINK, ["Flask RESTful API：/api/tour_data 返回 JSON", "ECharts 大屏：卡片 + 折线图 + 条形图 + 饼图", "前端每3秒 Ajax 轮询，数据实时刷新"]),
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
card(s5, 0.5, 1.5, 5.8, 2.5, "U0001f5a5️ 集群拓扑（3节点）", [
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
card(s5, 0.5, 4.3, 12.3, 2.5, "U0001f4e6 项目代码结构", [
    "tour_producer.py        — Kafka 生产者（仿真数据生成与发送）",
    "tour_consumer.py        — Spark Structured Streaming 流处理（6条并行流）",
    "tour_etl.py             — Spark SQL 离线 ETL（ODS → DWD → DWS → ADS）",
    "tour_common.py          — 公共模块（Schema定义、清洗规则、工具函数）",
    "tour_flask.py           — Flask Web 服务（RESTful API）",
    "templates/index.html    — ECharts 大屏前端（HTML + JS + CSS）",
], tc=ORANGE, ts=18, cs=13)
foot(s5); pn(s5, 5)
print("Slide 5 done")

