/* LogDet · 实时大屏（live.html）
 * 数据源：GET {API}/api/live/overview（node1 读 MySQL / Kafka），3 秒轮询。
 * 本文件不引用前端模拟数据；没有前端随机数，也没有写死的业务指标。
 */
(function () {
  'use strict';

  window.addEventListener('error', function (ev) {
    var m = (ev && (ev.message || (ev.error && ev.error.message))) || 'unknown';
    var st = document.getElementById('liveState'); if (st) st.textContent = 'JS 错误: ' + m;
    var ps = document.getElementById('pageSub'); if (ps) ps.textContent = 'JS ERROR: ' + m;
    try { window.__ldliveErr = m; } catch (e) {}
  });
  window.addEventListener('unhandledrejection', function (ev) {
    var m = (ev && ev.reason && ev.reason.message) || String(ev && ev.reason || 'unhandled');
    var st = document.getElementById('liveState'); if (st) st.textContent = 'JS 错误: ' + m;
    try { window.__ldliveErr = m; } catch (e) {}
  });

  var $ = function (sel) { return document.querySelector(sel); };
  var $$ = function (sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); };

  var PARAMS = new URLSearchParams(location.search);
  var API_BASE = (PARAMS.get('api') || localStorage.getItem('ldlive.api') ||
    ('http://' + ((location.hostname && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') ? location.hostname : '192.168.88.151') + ':8766')).replace(/\/+$/, '');
  if (PARAMS.get('api')) { try { localStorage.setItem('ldlive.api', API_BASE); } catch (e) {} }

  var STAGES = ['RECON', 'BRUTE', 'AUTH', 'EXPLOIT', 'PIVOT'];
  var STAGE_CN = { RECON: '侦察扫描', BRUTE: '口令爆破', AUTH: '账户失陷', EXPLOIT: '漏洞利用', PIVOT: '横向移动' };
  var STAGE_COLOR = { RECON: 'cyan', BRUTE: 'amber', AUTH: 'violet', EXPLOIT: 'red', PIVOT: 'green' };
  var CAT_CN = { scan: '扫描探测', brute: '口令爆破', auth: '账户失陷', inject: '注入攻击', unauth: '越权访问', anomaly: '模型异常', pivot: '横向移动', exfil: '数据外传', bot: '僵尸网络' };
  var CAT_COLOR = { scan: 'cyan', brute: 'amber', auth: 'violet', inject: 'red', unauth: 'green', anomaly: 'blue', pivot: 'green', exfil: 'amber', bot: 'slate' };
  var ENG_CN = { rule: '规则', model: '模型', fused: '融合' };
  var VIEW_TITLE = { overview: '实时总览', geo: '全球攻击路线', alerts: '告警中心', chains: '攻击链溯源', dataset: 'CIC 数据基准', pipeline: '数据链路' };
  var VIEW_SUB = { overview: '真实 MySQL 数据 · 每 3 秒自动刷新', geo: '公网源 GeoIP + X-Forwarded-For 演练（真实告警）', alerts: 'logdet.alert · 实时告警明细', chains: 'attack_chain / chain_stage', dataset: '下载数据 · CICIDS2017 全量聚合', pipeline: '靶站 → Kafka → Spark → MySQL → 本屏' };

  var state = { data: null, view: 'overview', loading: false, lastError: '', lastOK: 0, knownAlertIds: {}, geoBuilt: false };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function num(v) { return Number(v || 0).toLocaleString('zh-CN'); }
  function compact(v) {
    var n = Number(v || 0);
    if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e4) return (n / 1e3).toFixed(1) + 'k';
    return String(n);
  }
  function fixed(v, d) { return Number(v || 0).toFixed(d == null ? 3 : d); }
  function timeOnly(ts) { return String(ts || '').slice(11, 19); }
  function hm(ts) { return String(ts || '').slice(11, 16); }
  function stageName(s) { return STAGE_CN[s] || s || '—'; }
  function catName(c) { return CAT_CN[c] || c || '—'; }
  function pal() {
    try { if (window.LDTheme && typeof window.LDTheme.palette === 'function') return window.LDTheme.palette(); } catch (e) {}
    return { cyan: '#22d3ee', violet: '#a78bfa', amber: '#fbbf24', red: '#f87171', green: '#34d399', blue: '#60a5fa', slate: '#64748b' };
  }
  function evBrief(e) {
    if (e == null) return '—';
    if (typeof e === 'string') { return e.length > 110 ? e.slice(0, 110) + '…' : e; }
    var parts = [];
    var keys = ['req_cnt', 'n404', 'uniq_path', 'path_entropy', 'n_sens', 'n_inj', 'events', 'fails', 'ok', 'idor', 'model_score', 's_fused'];
    for (var i = 0; i < keys.length; i++) {
      if (e[keys[i]] != null) {
        var v = e[keys[i]];
        if (typeof v === 'number') v = Math.round(v * 1000) / 1000;
        parts.push(keys[i] + '=' + v);
      }
    }
    if (!parts.length) parts.push(JSON.stringify(e));
    var s = parts.join(' ');
    return s.length > 140 ? s.slice(0, 140) + '…' : s;
  }

  // ---------------------------------------------------------------- 状态
  function setLive(ok) {
    var pill = $('#livePill'), st = $('#liveState'), side = $('#sideState');
    if (pill) pill.className = 'pill ' + (ok ? 'ok' : 'bad');
    if (st) st.textContent = ok ? 'LIVE · 真实数据' : 'API 离线 · 重试中';
    if (side) side.textContent = ok ? 'LIVE' : '离线';
    var dbdot = $('#dbDot'); if (dbdot) dbdot.className = 'dot' + (ok ? '' : ' bad');
    if (ok && state.data) {
      var k = state.data.kafka || {};
      $('#stDb').textContent = 'ok';
      $('#stKafka').textContent = k.ok ? num(k.total) : '—';
      $('#stTruth').textContent = num(state.data.groundtruth && state.data.groundtruth.total);
    } else {
      $('#stDb').textContent = 'offline';
    }
  }

  // ---------------------------------------------------------------- KPI
  function renderKpis(d) {
    var e = d.alerts || {}, c = d.chains || {};
    var eng = e.by_engine || {};
    var ruleN = eng.rule || 0, modelN = (eng.model || 0) + (eng.fused || 0), total = e.total || 0;
    $('#kTotal').innerHTML = num(total) + '<small>条</small>';
    $('#kTotalD').textContent = '规则 ' + ruleN + ' · 模型/融合 ' + modelN;
    $('#kOpen').innerHTML = num(e.open) + '<small>条</small>';
    $('#kOpenD').textContent = total ? ('占全部 ' + Math.round(100 * e.open / total) + '%') : '暂无告警';
    $('#kChains').innerHTML = num(c.total) + '<small>条</small>';
    $('#kChainsD').textContent = '≥3 阶段 ' + (c.ge3 || 0) + ' · 断链 ' + (c.broken || 0);
    var sc = c.stage_counts || {}, covered = 0;
    STAGES.forEach(function (s) { if (sc[s]) covered++; });
    $('#kStages').innerHTML = String(covered) + '<small>/ 5</small>';
    var latest = (c.latest && c.latest[0]) || null;
    $('#kStagesD').textContent = latest && latest.max_stage ? ('最新链最高 ' + latest.max_stage) : '尚无链';
    $('#navAlertCount').textContent = num(total);
    $('#navChainCount').textContent = num(c.total);
    var cic = window.LDCICIDS;
    $('#navDatasetCount').textContent = cic ? compact(cic.meta.rows) : '—';
  }

  // ---------------------------------------------------------------- 图表
  function drawCharts(d) {
    if (!window.LDChart) return;
    var p = pal(), tl = d.timeline || { labels: [], alerts: [], truth: [] };
    var tc = $('#trendChart');
    if (tc) {
      window.LDChart.line(tc, {
        labels: tl.labels || [],
        height: 210,
        series: [
          { name: '告警', data: tl.alerts || [], color: p.cyan, area: true },
          { name: '真值事件', data: tl.truth || [], color: p.violet, area: false }
        ]
      });
    }
    var sp = $('#spkTotal');
    if (sp) window.LDChart.spark(sp, { data: (tl.alerts || []).slice(-24), color: p.cyan, height: 30 });
    if ($('#trendSub')) $('#trendSub').textContent = '逐分钟 · 锚点 ' + (tl.anchor || '—') + ' 前 60 分钟';

    var cats = (d.alerts && d.alerts.by_category) || [];
    var donut = $('#catDonut'), leg = $('#catLegend');
    if (donut) {
      if (!cats.length) {
        donut.innerHTML = '';
        if (leg) leg.innerHTML = '<div class="lv-empty">暂无告警</div>';
      } else {
        var items = cats.map(function (c) {
          return { value: c.n, color: p[CAT_COLOR[c.key] || 'blue'] };
        });
        window.LDChart.donut(donut, {
          size: 186,
          items: items,
          center: { value: num(d.alerts.total), label: '告警（条）' }
        });
        if (leg) {
          var total = d.alerts.total || 1;
          leg.innerHTML = cats.map(function (c) {
            var color = p[CAT_COLOR[c.key] || 'blue'];
            var pct = Math.round(100 * c.n / total);
            return '<div class="lv-legend-row">' +
              '<span class="name"><i style="background:' + color + '"></i>' + esc(catName(c.key)) + '</span>' +
              '<span class="n">' + num(c.n) + '</span><span class="p">' + pct + '%</span></div>';
          }).join('');
        }
      }
    }
  }

  // ---------------------------------------------------------------- 概览：告警流 / 阶段 / 来源
  function renderFeed(d) {
    var box = $('#alertFeed'); if (!box) return;
    var list = (d.recent_alerts || []).slice(0, 8);
    if (!list.length) {
      box.innerHTML = '<div class="lv-empty">暂无告警 — 等待实时数据流中的下一批事件</div>';
      return;
    }
    box.innerHTML = list.map(function (a) {
      var isNew = !state.knownAlertIds[a.alert_uid];
      state.knownAlertIds[a.alert_uid] = 1;
      return '<div class="lv-feed-row' + (isNew ? ' new' : '') + '" title="' + esc(a.rule_id || '') + ' · ' + esc(catName(a.category)) + ' · ' + esc(a.status) + '">' +
        '<span class="t">' + esc(timeOnly(a.ts)) + '</span>' +
        '<span class="ip">' + esc(a.src_ip) + '</span>' +
        '<span class="rule">' + esc(a.rule_id || '—') + '</span>' +
        '<span class="eng">' + esc(ENG_CN[a.engine] || a.engine || '') + '</span>' +
        '<span class="lv-sev lv-sev-' + esc(a.severity) + '">P' + (Number(a.severity || 2) - 1) + '</span>' +
        '</div>';
    }).join('');
  }

  function renderStageBars(d) {
    var box = $('#stageBars'); if (!box || !window.LDChart) return;
    var p = pal(), sc = (d.chains && d.chains.stage_counts) || {};
    window.LDChart.hbars(box, {
      items: STAGES.map(function (s) {
        return { label: stageName(s), value: sc[s] || 0, color: p[STAGE_COLOR[s]] };
      })
    });
  }

  function renderSources(d) {
    var box = $('#topSources'); if (!box || !window.LDChart) return;
    var p = pal(), list = d.sources || [];
    if (!list.length) { box.innerHTML = '<div class="lv-empty">暂无来源</div>'; return; }
    window.LDChart.hbars(box, {
      items: list.slice(0, 8).map(function (s) { return { label: s.ip, value: s.n, color: p.cyan }; })
    });
  }

  function renderLatestChain(d) {
    var box = $('#latestChain'); if (!box) return;
    var c = (d.chains && d.chains.latest && d.chains.latest[0]) || null;
    if (!c) { box.innerHTML = '<div class="lv-empty">尚未重建出攻击链</div>'; return; }
    var h = '<div class="lv-inline-chain">';
    (c.stages || []).forEach(function (s, i) {
      if (i) h += '<span class="lv-inline-arrow">→</span>';
      h += '<span class="lv-inline-stage on"><b>' + esc(s.stage) + '</b> ' + esc(stageName(s.stage)) + '</span>';
    });
    h += '</div>';
    h += '<div class="lv-note" style="margin-top:10px">源 <b>' + esc(c.src_ip) + '</b> · 开始 ' + esc(c.start_ts || '') + ' · 置信度 <b>' + fixed(c.confidence, 3) + '</b> · ' + (c.is_broken ? '断链' : '完整链') + ' · 阶段数 <b>' + c.stage_count + '</b></div>';
    box.innerHTML = h;
    var sub = $('#latestChainSub');
    if (sub) sub.textContent = '最新 1 条 · 共 ' + (d.chains.total || 0) + ' 条';
  }

  function kvRow(k, v) {
    return '<div class="lv-kvrow"><span class="k">' + esc(k) + '</span><div class="v">' + v + '</div></div>';
  }

  function renderDataNotes(d) {
    var box = $('#dataNotes'); if (!box) return;
    var k = d.kafka || {}, cic = window.LDCICIDS;
    var sc = (d.chains && d.chains.stage_counts) || {};
    var stageRows = 0; STAGES.forEach(function (s) { stageRows += (sc[s] || 0); });
    var rows = [
      ['实时告警', 'MySQL <b>logdet.alert</b> · <b>' + num(d.alerts.total) + '</b> 条（规则 ' + (d.alerts.by_engine.rule || 0) + ' / 模型·融合 ' + ((d.alerts.by_engine.model || 0) + (d.alerts.by_engine.fused || 0)) + '）'],
      ['攻击链', 'MySQL <b>attack_chain</b> <b>' + num(d.chains.total) + '</b> 条 / <b>chain_stage</b> ' + stageRows + ' 个阶段'],
      ['真值事件', 'MySQL <b>groundtruth_event</b> · <b>' + num(d.groundtruth.total) + '</b> 条（self truth JSONL）'],
      ['Kafka 接入', 'web-access <b>' + num(k.access) + '</b> + web-login <b>' + num(k.login) + '</b> = <b>' + num(k.total) + '</b> 条'],
      ['下载数据', cic ? ('CICIDS2017 · <b>' + num(cic.meta.rows) + '</b> 条流 / <b>' + cic.meta.fileCount + '</b> 个官方 CSV') : 'CICIDS2017 数据未加载'],
      ['本页数据', '全部由 API 实时返回，无前端随机数 / 不使用前端模拟数据']
    ];
    box.innerHTML = rows.map(function (r) { return kvRow(r[0], r[1]); }).join('') +
      '<div class="lv-note">页面每 3 秒轮询 /api/live/overview；节点数据来自 MySQL，Kafka 数字来自 end offset。若数字为零，说明链路还没有新数据。</div>';
  }

  // ---------------------------------------------------------------- 告警中心
  function alertMatches(a, q, sev) {
    if (sev !== 'all' && String(a.severity) !== String(sev)) return false;
    if (!q) return true;
    var hay = (a.src_ip + ' ' + (a.rule_id || '') + ' ' + (a.category || '') + ' ' + (a.engine || '') + ' ' + (a.alert_uid || '')).toLowerCase();
    return hay.indexOf(q) >= 0;
  }

  function renderAlerts(d) {
    var body = $('#alertsBody');
    if (!body) return;
    var q = ($('#alertSearch') && $('#alertSearch').value || '').trim().toLowerCase();
    var sev = ($('#sevFilter') && $('#sevFilter').value) || 'all';
    var all = d.recent_alerts || [];
    var rows = all.filter(function (a) { return alertMatches(a, q, sev); });
    body.innerHTML = rows.map(function (a) {
      return '<tr title="alert_uid=' + esc(a.alert_uid) + '">' +
        '<td class="mono">' + esc(a.ts) + '</td>' +
        '<td class="mono">' + esc(a.src_ip) + '</td>' +
        '<td>' + esc(catName(a.category)) + '</td>' +
        '<td><span class="mono">' + esc(a.rule_id || '—') + '</span> <span class="lv-badge ' + esc(a.engine) + '">' + esc(ENG_CN[a.engine] || a.engine) + '</span></td>' +
        '<td><span class="lv-sev lv-sev-' + esc(a.severity) + '">P' + (Number(a.severity || 2) - 1) + '</span></td>' +
        '<td class="mono">' + fixed(a.confidence, 2) + '</td>' +
        '<td>' + esc(a.status) + '</td>' +
        '<td class="lv-ev" title="' + esc(typeof a.evidence === 'string' ? a.evidence : JSON.stringify(a.evidence || {})) + '">' + esc(evBrief(a.evidence)) + '</td>' +
        '</tr>';
    }).join('');
    var emp = $('#alertsEmpty');
    if (emp) emp.style.display = rows.length ? 'none' : '';
  }

  // ---------------------------------------------------------------- 攻击链
  function renderChains(d) {
    var stats = $('#chainStats'), list = $('#chainList');
    if (!stats || !list) return;
    var c = d.chains || {}, sc = c.stage_counts || {};
    var stageRows = 0; STAGES.forEach(function (s) { stageRows += (sc[s] || 0); });
    stats.innerHTML = [
      ['攻击链总数', c.total || 0, 'attack_chain'],
      ['≥3 阶段链', c.ge3 || 0, '可复盘完整链'],
      ['断链', c.broken || 0, 'is_broken=1'],
      ['阶段节点', stageRows, 'chain_stage 行数']
    ].map(function (x) {
      return '<div class="card lv-chain-stat"><div class="lbl">' + x[0] + ' <span class="lv-tag">' + x[2] + '</span></div><div class="val">' + num(x[1]) + '</div></div>';
    }).join('');

    var chains = c.latest || [];
    if (!chains.length) {
      list.innerHTML = '<div class="card"><div class="card-b lv-empty">还没有攻击链 — 等 30_chain.py 把告警送入 chain_core 后这里会出现。</div></div>';
      return;
    }
    list.innerHTML = chains.map(function (ch) {
      var h = '<div class="card lv-chain-card">';
      h += '<div class="lv-chain-head"><b>' + esc(ch.chain_uid) + '</b>' +
        '<span class="lv-chain-badge' + (ch.is_broken ? ' broken' : '') + '">' + (ch.is_broken ? '断链' : '完整链') + '</span>' +
        '<span class="lv-note" style="margin:0">源 ' + esc(ch.src_ip) + ' · ' + esc(ch.start_ts) + ' → ' + esc(timeOnly(ch.end_ts)) + '</span>' +
        '<span class="lv-note" style="margin:0;margin-left:auto">最高 <b>' + esc(ch.max_stage || '—') + '</b> · 置信度 <b>' + fixed(ch.confidence, 3) + '</b> · 阶段 ' + ch.stage_count + '</span></div>';
      h += '<div class="lv-chain-meta"><span>源 IP <b>' + esc(ch.src_ip) + '</b></span><span>会话 <b>' + esc(ch.session_key) + '</b></span>' +
        '<span>持续 <b>' + ch.duration_sec + ' s</b></span><span>is_broken <b>' + (ch.is_broken ? '1' : '0') + '</b></span></div>';
      h += '<div class="lv-stages">';
      (ch.stages || []).forEach(function (s) {
        h += '<div class="lv-stage" data-stage="' + esc(s.stage) + '">' +
          '<div class="lv-stage-no">阶段 ' + s.stage_order + ' / ' + esc(s.stage) + '</div>' +
          '<div class="lv-stage-name">' + esc(stageName(s.stage)) + '</div>' +
          '<div class="lv-stage-time">' + esc(s.ts) + '</div>' +
          '<div class="lv-stage-summary">' + esc(s.summary || '') + '</div></div>';
      });
      h += '</div></div>';
      return h;
    }).join('');
  }

  // ---------------------------------------------------------------- 数据基准
  function renderDataset() {
    var C = window.LDCICIDS;
    if (!C) return;
    var m = C.meta, p = pal();
    $('#dsRows').textContent = num(m.rows);
    $('#dsKTotal').innerHTML = num(m.rows) + '<small>条</small>';
    $('#dsKTotalD').textContent = m.fileCount + ' CSV · ' + m.columns + ' 列';
    $('#dsKAttack').innerHTML = num(m.attack) + '<small>条</small>';
    $('#dsKAttackD').textContent = (100 * m.attack / m.rows).toFixed(2) + '% 攻击占比';
    $('#dsKBenign').innerHTML = num(m.benign) + '<small>条</small>';
    $('#dsKBenignD').textContent = (100 * m.benign / m.rows).toFixed(2) + '% 正常流';
    $('#dsKLabels').innerHTML = m.labelCount + '<small> / ' + m.groupCount + ' 大类</small>';
    $('#dsKLabelsD').textContent = 'CICFlowMeter 流级特征';

    var gs = (C.groups || []).slice().sort(function (a, b) { return b.count - a.count; });
    var max = gs.length ? gs[0].count : 1;
    var colors = [p.cyan, p.red, p.amber, p.violet, p.blue, p.green, p.slate, p.cyan];
    $('#dsGroups').innerHTML = gs.map(function (g, i) {
      var w = Math.max(1.5, 100 * g.count / max);
      return '<div class="lv-ds-row"><span class="n" title="' + esc(g.hint) + '">' + esc(g.name) + '</span>' +
        '<span class="track"><span class="fill" style="width:' + w.toFixed(1) + '%;background:' + colors[i % colors.length] + '"></span></span>' +
        '<span class="v">' + num(g.count) + '</span></div>';
    }).join('');

    var files = (C.files || []).slice();
    $('#dsFiles').innerHTML = files.map(function (f) {
      var pct = f.total ? (100 * f.attack / f.total).toFixed(1) + '%' : '0%';
      return '<div class="lv-ds-file" title="' + esc(f.file) + ' · ' + esc(f.note || '') + '"><span class="fn">' + esc(f.short + ' · ' + f.note) + '</span>' +
        '<span class="n b">' + num(f.total) + '</span><span class="n a">' + num(f.attack) + ' / ' + pct + '</span></div>';
    }).join('') + '<div class="lv-note">列：文件 · 总流数 · 攻击流 / 攻击占比。完整文件名见 title 或原始目录 03_数据/CICIDS2017。</div>';

    $('#dsNotes').innerHTML = [
      ['真实来源', 'Canadian Institute for Cybersecurity, UNB · CICIDS2017 官方 CSV · <b>03_数据/CICIDS2017</b>'],
      ['规模', '<b>' + num(m.rows) + '</b> 条流 × ' + m.columns + ' 列（' + m.featureColumns + ' 特征）· ' + (m.bytes / 1048576).toFixed(1) + ' MB · 生成日期 ' + esc(m.generatedAt)],
      ['标签', 'BENIGN ' + num(m.benign) + ' / 攻击 ' + num(m.attack) + '（' + (100 * m.attack / m.rows).toFixed(2) + '%）· 14 个攻击标签归为 8 大类'],
      ['边界', 'CICFlowMeter 流级统计特征，不含 IP / URL / User-Agent / 状态码；只用于流量侧基线与泛化对照，不能与实时 Web 日志混算或用于路径熵/地理溯源。'],
      ['未解析', '03_数据/AIT-LDS-v2.1 的原始 zip 已下载，但尚未聚合解析，因此本页不展示它的数字（不编造）。']
    ].map(function (r) { return kvRow(r[0], r[1]); }).join('') +
      '<div class="lv-note">聚合快照：web/assets/cicids-data.js；由 web/tools/build_cicids_dataset.py 全量读取 8 个 CSV 生成。它不是前端模拟生成的随机数据。</div>';
  }

  // ---------------------------------------------------------------- 数据链路
  function renderPipeline(d) {
    var box = $('#pipeList'); if (!box) return;
    var k = d.kafka || {};
    var steps = [
      ['靶站与日志', 'Flask <code>deploy/site/app.py</code> :8000 写 <code>login.jsonl</code>；nginx :8080 写 <code>access.log</code>。本轮由流量生成器真实请求这些端点。'],
      ['采集入 Kafka', '<code>tail_to_kafka.py</code> 跟随 access/login 日志，推送到 <code>web-access</code> / <code>web-login</code>。当前 Kafka 端 offset：' + num(k.access) + ' + ' + num(k.login) + ' = <b>' + num(k.total) + '</b> 条。'],
      ['入湖（Spark）', '<code>10_to_lake.py</code> 读 Kafka → HDFS <code>/app/logdet/demo_20261225/lake/events</code>（dt=/hr= 分区 Parquet），checkpoint 在 <code>.../checkpoint/to_lake</code>。'],
      ['规则检测（Spark）', '<code>20_detect_rules.py</code> 会话时间窗聚合 → HDFS <code>lake/alerts</code> + Kafka <code>alert-events</code>。当前 <b>' + num(d.alerts.total) + '</b> 条告警。'],
      ['告警入库', '<code>alerts_to_mysql.py</code> 消费 <code>alert-events</code> → MySQL <code>alert</code> 表（幂等 alert_uid）。'],
      ['攻击链重建', '<code>30_chain.py</code> → chains.json → <code>chains_to_mysql.py</code> → MySQL <code>attack_chain</code> / <code>chain_stage</code>（当前 <b>' + num(d.chains.total) + '</b> 条链）。'],
      ['实时大屏', '本页每 3 秒调用 <code>/api/live/overview</code>；API 在 node1 查 MySQL，并用 Kafka end offset 统计接入量。']
    ];
    box.innerHTML = steps.map(function (s, i) {
      return '<div class="lv-pipe-step"><div class="lv-pipe-idx">' + (i + 1).toString() + '</div><div><div class="lv-pipe-name">' + s[0] + '</div><div class="lv-pipe-desc">' + s[1] + '</div></div></div>';
    }).join('');
    $('#pipeStatus').innerHTML = [
      ['API 时间', '<b>' + esc(d.generated_at) + '</b>'],
      ['MySQL', '已连接 · <b>logdet</b> · 告警 ' + num(d.alerts.total) + ' / 链 ' + num(d.chains.total) + ' / 真值 ' + num(d.groundtruth.total)],
      ['Kafka 接入', '<b>' + num(k.access) + '</b> access + <b>' + num(k.login) + '</b> login = <b>' + num(k.total) + '</b> 条'],
      ['数据日期', '<b>' + esc(d.data_date || '—') + '</b>'],
      ['模型版本', (d.models && d.models.length) ? d.models.length + ' 个' : '0（本轮为规则引擎输出）'],
      ['刷新方式', '浏览器每 3 秒 GET /api/live/overview；无前端模拟数据']
    ].map(function (r) { return kvRow(r[0], r[1]); }).join('');
  }

  // ---------------------------------------------------------------- 全球攻击路线
  function renderGeo(d) {
    var g = d.geo || {};
    var items = g.items || [], internal = g.internal || [], unknown = g.unknown || [];
    var totalAlerts = (d.alerts && d.alerts.total) || 0;
    var located = items.reduce(function (s, x) { return s + (x.n || 0); }, 0);
    var inside = internal.reduce(function (s, x) { return s + (x.n || 0); }, 0) + unknown.reduce(function (s, x) { return s + (x.n || 0); }, 0);
    var cmap = {};
    items.forEach(function (it) {
      var k = it.countryCode || it.country || "??";
      if (!cmap[k]) cmap[k] = { code: k, name: it.country || k, n: 0 };
      cmap[k].n += it.n;
    });
    var countries = Object.keys(cmap).map(function (k) { return cmap[k]; }).sort(function (a, b) { return b.n - a.n; });
    var nav = $("#navGeoCount"); if (nav) nav.textContent = items.length;
    $("#gKpiSources").innerHTML = items.length + '<small>个</small>';
    $("#gKpiSourcesD").textContent = items.length ? ("公网 IP · GeoIP: " + (g.source || "ip-api.com")) : "等待公网源告警";
    $("#gKpiCountries").innerHTML = countries.length + '<small>个</small>';
    $("#gKpiCountriesD").textContent = countries.length ? countries.slice(0, 4).map(function (x) { return x.code; }).join(" · ") : "—";
    $("#gKpiAlerts").innerHTML = num(located) + '<small>条</small>';
    $("#gKpiAlertsD").textContent = totalAlerts ? ("占全部告警 " + Math.round(100 * located / totalAlerts) + "%") : "暂无告警";
    $("#gKpiInternal").innerHTML = num(inside) + '<small>条</small>';
    $("#gKpiInternalD").textContent = inside ? "回环/内网地址 · 不上图" : "全部来源已定位";
    drawGeoMap(g);
    var empty = $("#geoEmpty"); if (empty) empty.style.display = items.length ? "none" : "";
    var foot = $("#geoFoot");
    if (foot) {
      var t = g.target || {};
      var bits = [];
      if (t.city || t.country) bits.push("目标：" + [t.city, t.country].filter(Boolean).join(", ") + "（部署出口近似）");
      bits.push("已定位 " + items.length + " 个公网源 / " + located + " 条告警");
      if (g.updated_at) bits.push("GeoIP 缓存 " + g.updated_at);
      bits.push("底图 Natural Earth 1:110m（离线）");
      foot.textContent = bits.join(" · ");
    }
    $("#geoCountries").innerHTML = countries.length ? countries.map(function (c) {
      var pct = Math.round(100 * c.n / Math.max(1, located));
      return '<div class="lv-geo-country"><span class="code">' + esc(c.code) + '</span><span class="name">' + esc(c.name) + '</span><span class="n">' + num(c.n) + '</span><span class="bar"><i style="width:' + pct + '%"></i></span></div>';
    }).join("") : '<div class="lv-empty">暂无已定位来源</div>';

    $("#geoSources").innerHTML = items.length ? items.map(function (it) {
      return '<div class="lv-geo-item"><span class="lv-geo-code">' + esc(it.countryCode || "--") + '</span>' +
        '<div class="where"><b>' + esc(it.city || it.regionName || it.countryCode) + '</b>, ' + esc(it.country || "") +
        '<small>' + esc(it.ip) + ' · ' + esc(it.as || it.org || it.isp || "") + '</small></div>' +
        '<span class="n">' + num(it.n) + '</span></div>';
    }).join("") : '<div class="lv-empty">还没有可定位的公网来源</div>';

    var un = [];
    internal.forEach(function (x) { un.push('<span class="lv-inline-stage"><b>' + esc(x.ip) + '</b> × ' + num(x.n) + ' 条</span>'); });
    unknown.forEach(function (x) { un.push('<span class="lv-inline-stage">' + esc(x.ip) + ' × ' + num(x.n) + ' · 待 GeoIP</span>'); });
    $("#geoInternal").innerHTML = un.length ?
      '<div class="lv-geo-internal">' + un.join("") + '</div><div class="lv-note">回环 127.0.0.1 等内网地址无法公网定位；只按真实告警条数列出，不在地图上编造位置。</div>' :
      '<div class="lv-empty">没有未定位告警</div>';

    var t = g.target || {};
    var notes = [
      ["GeoIP 来源", "ip-api.com 按 src_ip 实时查询；结果缓存 node1 <b>live_geo_cache.json</b>（更新 " + esc(g.updated_at || "—") + "）"],
      ["演练源 IP", "10 个公网 IP 只通过 <b>X-Forwarded-For</b> 传入靶站（仅标日志源身份，不向外部 IP 发包）；nginx realip 写入 access.log"],
      ["目标定位", (t.ip ? "部署出口公网 IP <b>" + esc(t.ip) + "</b> " : "") + (t.city ? ("→ " + esc(t.city) + " / " + esc(t.regionName || "") + " / " + esc(t.country || "")) : "尚未取得") + " · <b>approx=true</b>（出口 IP 估算，不是精确站点坐标）"],
      ["底图", "Natural Earth 1:110m via world-atlas@2 (ISC) → 离线 <b>world-map.js</b>；中央经线 110°E，1000×509 viewBox"],
      ["未定位处理", "回环 / 内网 IP 不画地图、不编造归属；单列于左侧“未定位的告警源”"]
    ];
    $("#geoNotes").innerHTML = notes.map(function (r) { return kvRow(r[0], r[1]); }).join("");
  }

  function drawGeoMap(g) {
    var box = $("#geoMap"); if (!box) return;
    var W = window.LDWorldMap; if (!W || typeof W.project !== "function") { box.innerHTML = '<div class="lv-empty">world-map.js 未加载</div>'; return; }
    if (!state.geoBuilt) {
      var paths = [];
      Object.keys(W.countries).forEach(function (k) { paths.push('<path d="' + W.countries[k] + '"/>'); });
      box.innerHTML = '<svg class="lv-geo-svg" viewBox="0 0 1000 509" preserveAspectRatio="xMidYMid meet" aria-label="全球攻击路线地图">' +
        '<defs><radialGradient id="lvGeoBg" cx="50%" cy="45%" r="70%">' +
        '<stop offset="0%" stop-color="rgba(34,211,238,.09)"/><stop offset="100%" stop-color="rgba(34,211,238,0)"/></radialGradient></defs>' +
        '<rect x="0" y="0" width="1000" height="509" fill="url(#lvGeoBg)"/>' +
        '<g class="lv-geo-land">' + paths.join("") + '</g>' +
        '<g id="geoPaths"></g><g id="geoTarget"></g><g id="geoPoints"></g></svg>';
      state.geoBuilt = true;
    }
    var t = g.target || null;
    var tx = null, ty = null;
    if (t && t.lat != null && t.lon != null) { var tp = W.project(t.lon, t.lat); tx = tp[0]; ty = tp[1]; }
    var items = g.items || [];
    var arcs = [], targetHtml = '', pts = [];
    if (tx != null) {
      targetHtml += '<circle class="lv-geo-target-ring" cx="' + tx.toFixed(1) + '" cy="' + ty.toFixed(1) + '" r="11"/>' +
        '<circle class="lv-geo-target" cx="' + tx.toFixed(1) + '" cy="' + ty.toFixed(1) + '" r="5.5"/>' +
        '<text class="lv-geo-target-label" x="' + (tx + 10).toFixed(1) + '" y="' + (ty - 10).toFixed(1) + '">目标 · ' + esc(t.city || t.country || "站点") + '</text>';
    }
    items.forEach(function (it) {
      var p = W.project(it.lon, it.lat); if (!p) return;
      var sx = p[0], sy = p[1];
      if (tx != null) {
        var mx = (sx + tx) / 2, my = (sy + ty) / 2;
        var dist = Math.sqrt((tx - sx) * (tx - sx) + (ty - sy) * (ty - sy));
        var dd = "M" + sx.toFixed(1) + "," + sy.toFixed(1) + " Q" + mx.toFixed(1) + "," + (my - Math.max(16, dist * 0.20)).toFixed(1) + " " + tx.toFixed(1) + "," + ty.toFixed(1);
        var sw = (1.2 + Math.min(2.4, Math.log(it.n + 1) / Math.LN2 * 0.55)).toFixed(1);
        arcs.push('<path class="lv-geo-arc" d="' + dd + '" stroke-width="' + sw + '"><title>' + esc(it.ip + " " + (it.city || "") + " · " + it.n + " 条告警") + '</title></path>');
      }
      var rr = 3 + Math.min(5, Math.sqrt(it.n) * 0.9);
      pts.push('<circle class="lv-geo-src-ring" cx="' + sx.toFixed(1) + '" cy="' + sy.toFixed(1) + '" r="' + (rr + 3).toFixed(1) + '"/>');
      pts.push('<circle class="lv-geo-src" cx="' + sx.toFixed(1) + '" cy="' + sy.toFixed(1) + '" r="' + rr.toFixed(1) + '"><title>' + esc(it.ip + " " + (it.city || "") + " · " + it.n + " 条") + '</title></circle>');
      pts.push('<text class="lv-geo-label" x="' + (sx + 8).toFixed(1) + '" y="' + (sy - 6).toFixed(1) + '">' + esc(it.city || it.countryCode || "") + '</text>');
    });
    var ep = box.querySelector("#geoPaths"), et = box.querySelector("#geoTarget"), eq = box.querySelector("#geoPoints");
    if (ep) ep.innerHTML = arcs.join("");
    if (et) et.innerHTML = targetHtml;
    if (eq) eq.innerHTML = pts.join("");
  }

  // ---------------------------------------------------------------- 渲染总入口
  function renderAll(d) {
    renderKpis(d);
    drawCharts(d);
    renderGeo(d);
    renderFeed(d);
    renderStageBars(d);
    renderSources(d);
    renderLatestChain(d);
    renderDataNotes(d);
    renderAlerts(d);
    renderChains(d);
    renderPipeline(d);
    $('#pageSub').textContent = VIEW_SUB[state.view] + ' · 更新 ' + timeOnly(d.generated_at);
  }

  // ---------------------------------------------------------------- 拉数
  function load() {
    if (state.loading) return;
    state.loading = true;
    var ctrl = window.AbortController ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, 8000);
    fetch(API_BASE + '/api/live/overview', { cache: 'no-store', signal: ctrl ? ctrl.signal : undefined })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (d) {
        clearTimeout(timer); state.loading = false;
        if (!d || !d.ok) throw new Error((d && d.error) || 'API error');
        state.data = d; state.lastOK = Date.now(); state.lastError = '';
        setLive(true);
        renderAll(d);
      })
      .catch(function (err) {
        clearTimeout(timer); state.loading = false; state.lastError = String(err && err.message || err);
        setLive(false);
      });
  }

  // ---------------------------------------------------------------- 交互
  function switchView(name) {
    if (!VIEW_TITLE[name]) return;
    state.view = name;
    $$('.nav-item[data-view]').forEach(function (n) { n.classList.toggle('active', n.getAttribute('data-view') === name); });
    $$('.view').forEach(function (v) { v.classList.toggle('active', v.id === 'view-' + name); });
    $('#pageTitle').textContent = VIEW_TITLE[name];
    $('#pageSub').textContent = VIEW_SUB[name] + (state.data ? ' · 更新 ' + timeOnly(state.data.generated_at) : '');
    if (state.data) setTimeout(function () { drawCharts(state.data); }, 40);
    try { history.replaceState(null, '', location.pathname + location.search + '#' + name); } catch (e) {}
  }

  function bind() {
    $$('.nav-item[data-view]').forEach(function (n) {
      n.addEventListener('click', function () { switchView(n.getAttribute('data-view')); });
    });
    $('#btnRefresh').addEventListener('click', load);
    $('#btnFull').addEventListener('click', function () {
      if (!document.fullscreenElement) {
        if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen();
      } else if (document.exitFullscreen) document.exitFullscreen();
    });
    document.addEventListener('fullscreenchange', function () { $('#btnFull').textContent = document.fullscreenElement ? '退出全屏' : '全屏'; });
    document.addEventListener('ldtheme', function () { if (state.data) drawCharts(state.data); });
    if ($('#alertSearch')) $('#alertSearch').addEventListener('input', function () { if (state.data) renderAlerts(state.data); });
    if ($('#sevFilter')) $('#sevFilter').addEventListener('change', function () { if (state.data) renderAlerts(state.data); });
    document.addEventListener('visibilitychange', function () { if (!document.hidden) load(); });
    var start = location.hash.replace('#', '');
    if (start && VIEW_TITLE[start]) switchView(start);
    setInterval(function () {
      var d = new Date();
      var pad = function (x) { return String(x).padStart(2, '0'); };
      $('#clock').textContent = pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
    }, 1000);
    setInterval(function () { if (!document.hidden) load(); }, 3000);
    window.addEventListener('resize', function () {
      if (state.data) setTimeout(function () { drawCharts(state.data); }, 160);
    });
    load();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { renderDataset(); bind(); });
  else { renderDataset(); bind(); }
})();
