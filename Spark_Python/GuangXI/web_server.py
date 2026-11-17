# web_server.py
from flask import Flask, jsonify, render_template_string
from flask_cors import CORS
import pymysql

app = Flask(__name__)
CORS(app)

HTML_CONTENT = r"""
<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<title>广西文旅景区客流实时监控大屏</title>
<script src="https://cdn.jsdelivr.net/npm/echarts@5.4.3/dist/echarts.min.js"></script>
<script src="https://cdn.jsdelivr.net/npm/jquery@3.7.1/dist/jquery.min.js"></script>
<style>
*{margin:0;padding:0;box-sizing:border-box;color:#fff;font-family:Microsoft Yahei}
body{background:#0c1735;padding:20px}
.title{text-align:center;font-size:26px;margin-bottom:20px;color:#4ac7ff}
.row{display:grid;grid-template-columns:1fr 1fr 1fr;gap:16px;margin-bottom:16px}
.card{background:rgba(25,50,100,0.6);border:1px solid #1b4788;border-radius:8px;padding:15px}
.card h3{font-size:16px;margin-bottom:10px;color:#89c8ff}
.num{font-size:32px;color:#fff;font-weight:bold}
#chart1,#chart2,#chart3,#chart4{height:320px}
.warn-box{height:320px;overflow:auto}
.warn-item{padding:8px;border-bottom:1px solid #224477;color:#ff8888}
.overload{color:#ff4444;font-weight:bold}
</style>
</head>
<body>
<div class="title">广西文旅景区客流实时监控大屏</div>
<div class="row">
  <div class="card"><h3>累计入园总人次</h3><div class="num" id="totalVisitors">0</div></div>
  <div class="card"><h3>当前瞬时峰值客流</h3><div class="num" id="peakVisitor">0</div></div>
  <div class="card"><h3>异常客流记录数</h3><div class="num" id="errorCnt">0</div></div>
</div>
<div class="row">
  <div class="card"><h3>分时客流趋势</h3><div id="chart1"></div></div>
  <div class="card"><h3>各景区客流排行(离线)</h3><div id="chart2"></div></div>
  <div class="card"><h3>票种占比分布(离线)</h3><div id="chart3"></div></div>
</div>
<div class="row">
  <div class="card"><h3>地市客流分布(离线)</h3><div id="chart4"></div></div>
  <div class="card" style="grid-column:2/-1">
    <h3>异常客流 / 超载告警列表</h3>
    <div class="warn-box" id="warnList"></div>
  </div>
</div>

<script>
let chart1=echarts.init(document.getElementById('chart1'));
let chart2=echarts.init(document.getElementById('chart2'));
let chart3=echarts.init(document.getElementById('chart3'));
let chart4=echarts.init(document.getElementById('chart4'));

function render(data){
  $("#totalVisitors").text(data.totalVisitors||0);
  $("#peakVisitor").text(data.peakVisitor||0);
  $("#errorCnt").text(data.errorCnt||0);

  chart1.setOption({
    tooltip:{trigger:'axis'},
    xAxis:{type:'category',data:data.hourList||[]},
    yAxis:{type:'value',name:'人次'},
    series:[{name:'总人次',type:'line',data:data.hourData||[],smooth:true,
             areaStyle:{opacity:0.2},itemStyle:{color:'#4ac7ff'}}]
  });
  
  chart2.setOption({
    tooltip:{trigger:'axis'},
    xAxis:{type:'value'},
    yAxis:{type:'category',data:data.scenicNameList||[]},
    series:[{type:'bar',data:data.scenicData||[],itemStyle:{color:'#38b0de'}}]
  });
  
  chart3.setOption({
    tooltip:{trigger:'item'},
    series:[{type:'pie',radius:'60%',data:data.ticketPie||[]}]
  });
  
  chart4.setOption({
    tooltip:{trigger:'item'},
    series:[{type:'pie',radius:'55%',data:data.cityPie||[]}]
  });

  let html='';
  // 超载预警
  (data.overloadList||[]).forEach(it=>{
    html += `<div class="warn-item overload">⚠ 超载预警 | 景区：${it.scenic_name} | 时间：${it.window_start} | 人次：${it.hour_total}</div>`;
  });
  // 异常客流
  (data.warnList||[]).forEach(it=>{
    html += `<div class="warn-item">景区：${it.scenic_name} | 时间：${it.in_time} | 异常人数：${it.in_count} | 原因：${it.reason||''}</div>`;
  });
  $("#warnList").html(html||'<div style="color:#999">暂无异常数据</div>');
}

function fetchData(){
  $.getJSON("/api/tour_data",function(res){ render(res); });
}
fetchData();
setInterval(fetchData,3000);
window.addEventListener('resize',()=>{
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
    return pymysql.connect(
        host="127.0.0.1", port=3306, user="root",
        password="hadoop", database="gx_tour_mysql", charset="utf8mb4"
    )

@app.route('/api/tour_data')
def tour_data():
    try:
        conn = get_db()
        cur = conn.cursor(pymysql.cursors.DictCursor)

        # 1) 实时总人次/异常数（最新一条）
        cur.execute("SELECT total_visitors, error_count, `current_time` FROM realtime_tour_index ORDER BY id DESC LIMIT 1")
        latest = cur.fetchone() or {"total_visitors":0,"error_count":0,"current_time":"暂无数据"}

        # 2) 分时趋势（最近 24 条全局累计快照）
        cur.execute("SELECT total_visitors, `current_time` FROM realtime_tour_index ORDER BY id DESC LIMIT 24")
        hist = cur.fetchall(); hist.reverse()
        hourList = [str(r["current_time"])[-8:] if r["current_time"] else "00:00:00" for r in hist]
        hourData = [r["total_visitors"] for r in hist]

        # 3) 峰值客流（实时窗口表 MAX）
        cur.execute("SELECT MAX(hour_total) AS peak FROM realtime_hour_stats")
        peak = (cur.fetchone() or {}).get("peak") or 0

        # 4) 景区客流排行（离线 ADS 最新 dt）
        cur.execute("SELECT scenic_name, day_total FROM ads_tour_daily_report WHERE dt=(SELECT MAX(dt) FROM ads_tour_daily_report) ORDER BY day_total DESC")
        scenicRows = cur.fetchall()
        scenicNameList = [r["scenic_name"] for r in scenicRows]
        scenicData = [int(r["day_total"]) for r in scenicRows]

        # 5) 地市客流分布（ADS 聚合）
        cur.execute("SELECT city, SUM(day_total) AS total FROM ads_tour_daily_report GROUP BY city ORDER BY total DESC")
        cityRows = cur.fetchall()
        cityPie = [{"name": r["city"], "value": int(r["total"])} for r in cityRows]

        # 6) 票种占比（暂用离线数据或兜底）
        # 注意：由于 Hive 数据还没往 MySQL 同步票种，这里用兜底数据，不影响演示
        ticketPie = [{"name": "成人", "value": 600}, {"name": "儿童", "value": 300}, {"name": "优待票", "value": 100}]

        # 7) 异常明细（最近 20 条）
        cur.execute("SELECT scenic_name, in_time, in_count, reason FROM tour_warn_log ORDER BY id DESC LIMIT 20")
        warnList = cur.fetchall()

        # 8) 超载预警（最近 10 条）
        cur.execute("SELECT scenic_name, window_start, hour_total FROM tour_overload_warn ORDER BY id DESC LIMIT 10")
        overloadList = cur.fetchall()

        conn.close()
        return jsonify({
            "totalVisitors": latest["total_visitors"] or 0,
            "peakVisitor": int(peak),
            "errorCnt": latest["error_count"] or 0,
            "hourList": hourList, "hourData": hourData,
            "scenicNameList": scenicNameList, "scenicData": scenicData,
            "ticketPie": ticketPie, "cityPie": cityPie,
            "warnList": warnList, "overloadList": overloadList,
        })
    except Exception as e:
        return jsonify({"error": str(e)}), 500

if __name__ == '__main__':
    print("大屏后端已启动！请在浏览器访问: http://192.168.88.151:5000")
    app.run(host='0.0.0.0', port=5000)