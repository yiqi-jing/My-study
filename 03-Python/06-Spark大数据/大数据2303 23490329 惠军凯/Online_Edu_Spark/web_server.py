# web_server.py
# 模块开发——数据可视化（教材 8.8：FineBI 的替代方案，用 Flask + ECharts 做大屏）
# 数据全部来自 MySQL 的 edu_py 库：
#   实时：realtime_edu_index / realtime_subject_hot / realtime_active_grade / edu_warn_log
#   推荐：t_recommended
#   离线：hot_question / frequency_question / ads_edu_subject_report
# 启动：python web_server.py  ->  http://127.0.0.1:5001
from flask import Flask, jsonify, render_template_string
from flask_cors import CORS
import pymysql

from edu_common import MYSQL_CONF

app = Flask(__name__)
CORS(app)

HTML_CONTENT = r"""
<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<title>在线教育学生学习情况分析大屏</title>
<script src="https://cdn.jsdelivr.net/npm/echarts@5.4.3/dist/echarts.min.js"></script>
<script src="https://cdn.jsdelivr.net/npm/jquery@3.7.1/dist/jquery.min.js"></script>
<style>
*{margin:0;padding:0;box-sizing:border-box;color:#fff;font-family:Microsoft Yahei}
body{background:#0b1226;padding:18px}
.title{text-align:center;font-size:26px;margin-bottom:16px;color:#4ac7ff;letter-spacing:2px}
.row{display:grid;grid-template-columns:1fr 1fr 1fr;gap:16px;margin-bottom:16px}
.card{background:rgba(23,40,76,0.65);border:1px solid #1b4788;border-radius:8px;padding:14px}
.card h3{font-size:15px;margin-bottom:10px;color:#89c8ff;font-weight:normal}
.num{font-size:30px;font-weight:bold;color:#fff}
#chart1,#chart2,#chart3,#chart4{height:300px}
.list-box{height:300px;overflow:auto;font-size:13px;line-height:1.7}
.item{padding:6px 8px;border-bottom:1px solid #1d3564;color:#b9d5f2}
.item b{color:#ffd166}
.warn{color:#ff8f8f}
.rec{color:#8ff0c0}
.tag{display:inline-block;padding:0 6px;border-radius:3px;background:#1b4788;color:#a9d3ff;font-size:12px;margin-right:6px}
</style>
</head>
<body>
<div class="title">在线教育学生学习情况分析大屏（实时 + 推荐 + 离线）</div>

<div class="row">
  <div class="card"><h3>累计答题人次</h3><div class="num" id="totalAnswer">0</div></div>
  <div class="card"><h3>参与学习学生数</h3><div class="num" id="studentCnt">0</div></div>
  <div class="card"><h3>异常答题记录数</h3><div class="num" id="errorCnt">0</div></div>
</div>

<div class="row">
  <div class="card"><h3>各科目热点题 Top10（近 10 分钟滚动）</h3><div id="chart1"></div></div>
  <div class="card"><h3>答题最活跃的年级（实时）</h3><div id="chart2"></div></div>
  <div class="card"><h3>各科目热点题目数量（离线 hot_question）</h3><div id="chart3"></div></div>
</div>

<div class="row">
  <div class="card"><h3>各科目推荐题目数量（离线 frequency）</h3><div id="chart4"></div></div>
  <div class="card"><h3>实时推荐结果（t_recommended）</h3><div class="list-box" id="recList"></div></div>
  <div class="card"><h3>异常答题告警</h3><div class="list-box" id="warnList"></div></div>
</div>

<script>
var chart1=echarts.init(document.getElementById('chart1'));
var chart2=echarts.init(document.getElementById('chart2'));
var chart3=echarts.init(document.getElementById('chart3'));
var chart4=echarts.init(document.getElementById('chart4'));
var COLORS=['#4ac7ff','#38b0de','#8ff0c0','#ffd166','#ff8f8f'];

function render(data){
  $("#totalAnswer").text(data.totalAnswer||0);
  $("#studentCnt").text(data.studentCnt||0);
  $("#errorCnt").text(data.errorCnt||0);

  var rows = data.hotRows||[];
  var subjects = (data.subjectList||[]).slice();
  rows.forEach(function(r){ if(subjects.indexOf(r.subject_id)<0) subjects.push(r.subject_id); });

  // 横轴：本窗口内出现过的所有热点题
  var qs = [];
  rows.forEach(function(r){ if(qs.indexOf(r.question_id)<0) qs.push(r.question_id); });

  // 每个科目一条系列，按横轴对齐（没有数据填 0）
  var series = subjects.map(function(s,i){
    return {
      name:s, type:'bar',
      data: qs.map(function(q){
        for(var k=0;k<rows.length;k++){
          if(rows[k].subject_id===s && rows[k].question_id===q) return rows[k].hot_count;
        }
        return 0;
      })
    };
  });
  chart1.setOption({
    tooltip:{trigger:'axis'},
    legend:{data:subjects,textStyle:{color:'#9fc6ee'},top:0,type:'scroll'},
    grid:{left:52,right:16,top:36,bottom:56},
    xAxis:{type:'category',data:qs,axisLabel:{rotate:38,color:'#9fc6ee',fontSize:10}},
    yAxis:{type:'value',name:'人次',axisLabel:{color:'#9fc6ee'}},
    series:series, color:COLORS
  }, true);

  // 最活跃年级
  chart2.setOption({
    tooltip:{trigger:'item'},
    legend:{bottom:0,textStyle:{color:'#9fc6ee'}},
    series:[{type:'pie',radius:['38%','62%'],center:['50%','44%'],
             data:data.gradePie||[],label:{color:'#cfe6ff'},color:COLORS}]
  }, true);

  // 各科目热点题目数量（分区折线图）
  chart3.setOption({
    tooltip:{trigger:'axis'},
    grid:{left:52,right:20,top:28,bottom:44},
    xAxis:{type:'category',data:subjects,axisLabel:{color:'#9fc6ee',fontSize:10,rotate:12}},
    yAxis:{type:'value',name:'题目数',axisLabel:{color:'#9fc6ee'}},
    series:[{type:'line',smooth:true,data:data.hotCount||[],
             areaStyle:{opacity:0.25},label:{show:true,color:'#fff'},
             itemStyle:{color:'#4ac7ff'}}]
  }, true);

  // 各科目推荐题目数量（多系列柱状图）
  chart4.setOption({
    tooltip:{trigger:'axis'},
    grid:{left:52,right:20,top:28,bottom:44},
    xAxis:{type:'category',data:subjects,axisLabel:{color:'#9fc6ee',fontSize:10,rotate:12}},
    yAxis:{type:'value',name:'推荐次数',axisLabel:{color:'#9fc6ee'}},
    series:[{type:'bar',barWidth:'45%',data:data.frequency||[],
             label:{show:true,position:'top',color:'#fff'},
             itemStyle:{color:'#38b0de'}}]
  }, true);

  // 实时推荐列表
  var recHtml='';
  (data.recList||[]).forEach(function(it){
    recHtml += '<div class="item rec"><span class="tag">'+(it.student_id||'-')+'</span>'
            + '最低分题：<b>'+(it.question_id||'-')+'</b>（'+(it.score||0)+'分）'
            + '<br>推荐题目：'+(it.recommendations||'无（冷启动）')+'</div>';
  });
  $("#recList").html(recHtml || '<div class="item">暂无推荐结果</div>');

  // 异常告警
  var warnHtml='';
  (data.warnList||[]).forEach(function(it){
    warnHtml += '<div class="item warn">学生：'+(it.student_id||'-')
             + ' | 题目：'+(it.question_id||'-')+' | 分数：'+it.score
             + ' | 原因：'+(it.reason||'')+'</div>';
  });
  $("#warnList").html(warnHtml || '<div class="item">暂无异常数据</div>');
}

function fetchData(){
  $.getJSON("/api/edu_data", function(res){
    if(res.error){ console.warn(res.error); return; }
    render(res);
  });
}
fetchData();
setInterval(fetchData, 3000);
window.addEventListener('resize', function(){
  chart1.resize();chart2.resize();chart3.resize();chart4.resize();
});
</script>
</body>
</html>
"""


@app.route('/')
def dashboard():
    return render_template_string(HTML_CONTENT)


def get_db():
    return pymysql.connect(**MYSQL_CONF)


@app.route('/api/edu_data')
def edu_data():
    try:
        conn = get_db()
        cur = conn.cursor(pymysql.cursors.DictCursor)

        # 1) 实时全局指标（最新一条）
        cur.execute("SELECT total_answer_cnt, avg_score, error_count, `current_time` "
                    "FROM realtime_edu_index ORDER BY id DESC LIMIT 1")
        latest = cur.fetchone() or {"total_answer_cnt": 0, "avg_score": 0, "error_count": 0}

        # 2) 参与学习的学生数（最低分题表每位学生一行）
        cur.execute("SELECT COUNT(*) AS c FROM realtime_student_min_score")
        student_cnt = int((cur.fetchone() or {"c": 0})["c"] or 0)

        # 3) 各科目热点题 Top10：把最近 10 分钟的窗口数据滚动累加后再排名
        #    （单个 1 分钟窗口样本太少，滚动 10 分钟才能看出"热点题"趋势）
        cur.execute("SELECT subject_id, question_id, SUM(hot_count) AS hot_count "
                    "FROM realtime_subject_hot "
                    "WHERE window_start >= (SELECT MAX(window_start) FROM realtime_subject_hot) "
                    "                     - INTERVAL 10 MINUTE "
                    "GROUP BY subject_id, question_id")
        by_subject = {}
        for r in cur.fetchall():
            by_subject.setdefault(r["subject_id"], []).append(
                {"question_id": r["question_id"], "hot_count": int(r["hot_count"])})
        hot_rows = []
        for sid, items in by_subject.items():
            items.sort(key=lambda x: -x["hot_count"])
            for it in items[:10]:               # 每个科目只取 Top10
                hot_rows.append({"subject_id": sid, "question_id": it["question_id"],
                                 "hot_count": it["hot_count"]})

        # 4) 离线结果：各科目热点题目数量 / 推荐题目数量
        cur.execute("SELECT subject_id, hot_question_count FROM hot_question")
        hot_map = {r["subject_id"]: int(r["hot_question_count"]) for r in cur.fetchall()}

        cur.execute("SELECT subject_id, frequency FROM frequency_question")
        freq_map = {r["subject_id"]: int(r["frequency"]) for r in cur.fetchall()}

        # 两个离线表的科目取并集，保证只跑了一个任务时图表也不为空
        subject_list = []
        for s in list(hot_map.keys()) + list(freq_map.keys()):
            if s not in subject_list:
                subject_list.append(s)
        subject_list.sort()
        hot_count = [hot_map.get(s, 0) for s in subject_list]
        frequency = [freq_map.get(s, 0) for s in subject_list]

        # 5) 活跃年级（全部窗口汇总）
        cur.execute("SELECT grade_id, SUM(answer_cnt) AS c FROM realtime_active_grade "
                    "GROUP BY grade_id ORDER BY c DESC")
        grade_pie = [{"name": r["grade_id"], "value": int(r["c"])} for r in cur.fetchall()]

        # 6) 实时推荐结果（最近 12 条）
        cur.execute("SELECT student_id, question_id, score, subject_id, recommendations "
                    "FROM t_recommended ORDER BY id DESC LIMIT 12")
        rec_list = cur.fetchall()

        # 7) 异常告警（最近 20 条）
        cur.execute("SELECT student_id, question_id, score, reason FROM edu_warn_log "
                    "ORDER BY id DESC LIMIT 20")
        warn_list = cur.fetchall()

        conn.close()
        return jsonify({
            "totalAnswer": latest["total_answer_cnt"] or 0,
            "avgScore": float(latest["avg_score"] or 0),
            "errorCnt": latest["error_count"] or 0,
            "studentCnt": student_cnt,
            "subjectList": subject_list,
            "hotRows": hot_rows,
            "hotCount": hot_count,
            "frequency": frequency,
            "gradePie": grade_pie,
            "recList": rec_list,
            "warnList": warn_list,
        })
    except Exception as e:
        return jsonify({"error": str(e)}), 500


if __name__ == '__main__':
    print("在线教育大屏后端已启动！请在浏览器访问: http://192.168.88.151:5001 （node1）")
    app.run(host='0.0.0.0', port=5001, debug=False)
