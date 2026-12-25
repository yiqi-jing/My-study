/* LogDet · 实时大屏（live.html）
 * 数据源：GET {API}/api/live/overview（node1 读 MySQL / Kafka），每秒轮询。
 * 数据来自 GET /api/live/overview（每 每秒轮询）；实验对比来自 assets/live-exp-result.json。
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
  var CAT_ORDER = ['scan', 'brute', 'auth', 'inject', 'unauth', 'pivot', 'exfil', 'anomaly', 'bot'];
  var ENG_CN = { rule: '规则', model: '模型', fused: '融合' };
  var VIEW_TITLE = { overview: '实时总览', geo: '溯源地图', alerts: '告警中心', chains: '攻击链溯源', dataset: 'CIC 数据基准', pipeline: '数据流水线', exp: '实验对比' };
  var VIEW_SUB = { overview: 'MySQL 在线 · 每秒自动刷新', geo: 'GeoIP 归属 · 滚轮缩放 / 拖拽平移', alerts: 'logdet.alert · 告警明细', chains: 'attack_chain / chain_stage', dataset: '下载数据 · CICIDS2017 全量聚合', pipeline: '靶站 → Kafka → Spark → MySQL → 本屏', exp: '本轮数据离线复算 · 5 组配置 · 测试集指标' };

  // GeoIP 英文 -> 中文（溯源地图详情展示；未知只显示英文，不编造）
  var GEO_COUNTRY_ZH = {
    'United States': '美国', 'Australia': '澳大利亚', 'Russia': '俄罗斯', 'Japan': '日本', 'Brazil': '巴西',
    'South Africa': '南非', 'Germany': '德国', 'Switzerland': '瑞士', 'Cyprus': '塞浦路斯', 'Canada': '加拿大',
    'Poland': '波兰', 'South Korea': '韩国', 'China': '中国', 'The Netherlands': '荷兰', 'Netherlands': '荷兰',
    'Sweden': '瑞典', 'Pakistan': '巴基斯坦', 'Hong Kong': '中国香港',
    'United Kingdom': '英国', 'France': '法国', 'Singapore': '新加坡', 'India': '印度', 'Spain': '西班牙',
    'Italy': '意大利', 'Mexico': '墨西哥', 'Argentina': '阿根廷', 'Turkey': '土耳其', 'Indonesia': '印度尼西亚',
    'Vietnam': '越南', 'Thailand': '泰国', 'Malaysia': '马来西亚', 'Ukraine': '乌克兰', 'Czechia': '捷克',
    'Austria': '奥地利', 'Ireland': '爱尔兰', 'Finland': '芬兰', 'Norway': '挪威', 'Denmark': '丹麦',
    'Belgium': '比利时', 'Portugal': '葡萄牙', 'Greece': '希腊', 'Israel': '以色列', 'Egypt': '埃及',
    'Nigeria': '尼日利亚', 'Kenya': '肯尼亚', 'Chile': '智利', 'Colombia': '哥伦比亚', 'New Zealand': '新西兰',
    'Taiwan': '中国台湾', 'Macao': '中国澳门', 'Romania': '罗马尼亚', 'Bulgaria': '保加利亚', 'Iran': '伊朗',
    'Saudi Arabia': '沙特阿拉伯', 'United Arab Emirates': '阿联酋'
  };
  var GEO_REGION_ZH = {
    'Saxony': '萨克森州', 'Shandong': '山东省', 'Islamabad': '伊斯兰堡', 'São Paulo': '圣保罗州', 'Sao Paulo': '圣保罗州',
    'Seoul': '首尔特别市', 'New South Wales': '新南威尔士州', 'Virginia': '弗吉尼亚州', 'Ontario': '安大略省',
    'Beijing': '北京市', 'California': '加利福尼亚州', 'Kanagawa': '神奈川县', 'Limassol District': '利马索尔区',
    'Stockholm County': '斯德哥尔摩省', 'Queensland': '昆士兰州', 'Tokyo': '东京都', 'Moscow': '莫斯科',
    'Mazovia': '马佐夫舍省', 'North Holland': '北荷兰省', 'Bern': '伯尔尼州', 'Kwai Tsing District': '葵青区',
    'Western Cape': '西开普省', 'Guangxi': '广西壮族自治区'
  };
  var GEO_CITY_ZH = {
    'Falkenstein': '法尔肯施泰因', 'Jinan': '济南', 'Islamabad': '伊斯兰堡', 'São Paulo': '圣保罗', 'Sao Paulo': '圣保罗',
    'Seoul': '首尔', 'St Leonards': '圣伦纳兹', 'Ashburn': '阿什本', 'Toronto': '多伦多', 'Beijing': '北京',
    'San Jose': '圣何塞', 'Berkeley': '伯克利', 'Jongno-gu': '钟路区', 'Fujisawa': '藤泽', 'Limassol': '利马索尔',
    'Solna': '索尔纳', 'South Brisbane': '南布里斯班', 'Chiyoda City': '千代田区', 'Chiyoda': '千代田区',
    'Moscow': '莫斯科', 'Warsaw': '华沙', 'Amsterdam': '阿姆斯特丹', 'Bern': '伯尔尼', 'Kwai Chung': '葵涌',
    'Cape Town': '开普敦', 'Liuzhou': '柳州',
    'New York': '纽约', 'San Francisco': '旧金山', 'Los Angeles': '洛杉矶', 'London': '伦敦', 'Paris': '巴黎',
    'Tokyo': '东京', 'Singapore': '新加坡', 'Hong Kong': '香港', 'Taipei': '台北', 'Shanghai': '上海',
    'Shenzhen': '深圳', 'Guangzhou': '广州', 'Hangzhou': '杭州'
  };

  var state = { data: null, view: 'overview', loading: false, lastError: '', lastOK: 0, knownAlertIds: {}, geoBuilt: false, geoView: { k: 1, x: 0, y: 0 }, geoDrag: null, geoBound: false, geoTargetPoint: null, geoSelected: null, geoHoverIp: null, geoHoverX: 0, geoHoverY: 0, selChain: null, alertRule: null, alertCat: null, exp: null, expMetric: 'f1', prevTraffic: null, trafficDelta: 0, auto: true, pipeNode: 'site', flowOn: true, bursting: false, burstPromise: null };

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
  function _geoZh(en, map) { return en && map ? (map[en] || '') : ''; }
  function _geoPair(en, map) { var z = _geoZh(en, map); return en ? (esc(en) + (z ? ' <span class="lv-zh-name">' + esc(z) + '</span>' : '')) : ''; }
  function _geoPairText(en, map) { var z = _geoZh(en, map); return en ? (en + (z ? ' ' + z : '')) : ''; }
  function catRank(k) { var i = CAT_ORDER.indexOf(k); return i < 0 ? 99 : i; }
  function _sortCats(list) {
    return (list || []).slice().sort(function (a, b) {
      return (Number(b.n) - Number(a.n)) || (catRank(a.key) - catRank(b.key)) || String(a.key).localeCompare(String(b.key));
    });
  }
  function _sortRules(list) {
    return (list || []).slice().sort(function (a, b) {
      return (Number(b.n) - Number(a.n)) || String(a.key).localeCompare(String(b.key));
    });
  }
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
    if (st) st.textContent = ok ? 'LIVE · 已连接' : 'API 离线 · 重试中';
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
    var kk = d.kafka || {};
    var totalTraffic = Number(kk.total || 0), accessN = Number(kk.access || 0), loginN = Number(kk.login || 0);
    $('#tTotal').innerHTML = num(totalTraffic) + '<small>条</small>';
    $('#tTotalD').textContent = 'access ' + num(accessN) + ' · login ' + num(loginN);
    $('#tAccessBar').style.width = (totalTraffic ? 100 * accessN / totalTraffic : 0).toFixed(1) + '%';
    $('#tLoginBar').style.width = (totalTraffic ? 100 * loginN / totalTraffic : 0).toFixed(1) + '%';
    if (state.prevTraffic != null) {
      var tdelta = totalTraffic - state.prevTraffic;
      state.trafficDelta = Math.max(0, tdelta);
      $('#tRate').textContent = (tdelta >= 0 ? '+' : '') + num(tdelta);
      $('#tRate').title = '较上次刷新 ' + (tdelta >= 0 ? '+' : '') + tdelta + ' 条 Kafka 消息';
    } else { $('#tRate').textContent = '首次'; state.trafficDelta = 0; }
    state.prevTraffic = totalTraffic;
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
    var topchain = _chainSorted(d)[0] || null;
    $('#kStagesD').textContent = topchain && topchain.max_stage ? ('最高阶段 ' + topchain.max_stage) : '尚无链';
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

    var cats = _sortCats((d.alerts && d.alerts.by_category) || []);
    var donut = $('#catDonut'), leg = $('#catLegend');
    if (donut) {
      if (!cats.length) {
        donut.innerHTML = '';
        donut.removeAttribute('data-sig');
        if (leg) { leg.innerHTML = '<div class="lv-empty">暂无告警</div>'; leg.removeAttribute('data-sig'); }
      } else {
        var colors = cats.map(function (c) { return p[CAT_COLOR[c.key] || 'blue']; });
        // 数据/颜色都没变时不重建 donut 与图例；并列类别按 CAT_ORDER 稳定排序（避免 1s 轮询时扇区互换）
        var sig = cats.map(function (c) { return c.key + ':' + c.n; }).join('|') + '#' + Number(d.alerts.total || 0) + '#' + colors.join(',');
        if (donut.getAttribute('data-sig') !== sig) {
          window.LDChart.donut(donut, {
            size: 186,
            items: cats.map(function (c, i) { return { value: c.n, color: colors[i] }; }),
            center: { value: num(d.alerts.total), label: '告警（条）' }
          });
          donut.setAttribute('data-sig', sig);
        }
        if (leg && leg.getAttribute('data-sig') !== sig) {
          var total = d.alerts.total || 1;
          leg.innerHTML = cats.map(function (c) {
            var color = p[CAT_COLOR[c.key] || 'blue'];
            var pct = Math.round(100 * c.n / total);
            return '<div class="lv-legend-row" data-cat="' + esc(c.key) + '">' +
              '<span class="name"><i style="background:' + color + '"></i>' + esc(catName(c.key)) + '</span>' +
              '<span class="n">' + num(c.n) + '</span><span class="p">' + pct + '%</span></div>';
          }).join('');
          leg.setAttribute('data-sig', sig);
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
    var c = _chainSorted(d)[0] || null;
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
    if (sub) sub.textContent = '最高阶段 1 条 · 共 ' + (d.chains.total || 0) + ' 条';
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
      ['刷新', '每秒 GET /api/live/overview']
    ];
    box.innerHTML = rows.map(function (r) { return kvRow(r[0], r[1]); }).join('') +
      '<div class="lv-note">页面每 每秒轮询 /api/live/overview；节点数据来自 MySQL，Kafka 数字来自 end offset。若数字为零，说明链路还没有新数据。</div>';
  }

  // ---------------------------------------------------------------- 告警中心
  var RULE_CN = {
    R_SCAN_404: '扫描 404', R_SCAN_PATHS: '扫描路径', R_SCAN_ENTROPY: '扫描熵异常',
    R_RECON_SENS: '敏感路径探测', R_INJECT: '注入 / 穿越探测', R_BRUTE: '口令爆破',
    R_BRUTE_SUCCESS: '成功登录', R_IDOR: '越权访问'
  };
  var RULE_CAT = { R_SCAN_404: 'scan', R_SCAN_PATHS: 'scan', R_SCAN_ENTROPY: 'scan', R_RECON_SENS: 'scan', R_INJECT: 'inject', R_BRUTE: 'brute', R_BRUTE_SUCCESS: 'auth', R_IDOR: 'unauth' };
  function ruleName(id) { return RULE_CN[id] || id || '—'; }
  function _countOf(list, key) {
    for (var i = 0; i < (list || []).length; i++) if (String(list[i].key) === String(key)) return Number(list[i].n || 0);
    return 0;
  }

  function alertMatches(a, q, sev) {
    if (sev !== 'all' && String(a.severity) !== String(sev)) return false;
    if (state.alertRule && a.rule_id !== state.alertRule) return false;
    if (state.alertCat && a.category !== state.alertCat) return false;
    if (!q) return true;
    var hay = (a.src_ip + ' ' + (a.rule_id || '') + ' ' + ruleName(a.rule_id) + ' ' + (a.category || '') + ' ' + catName(a.category) + ' ' + (a.engine || '') + ' ' + (a.alert_uid || '')).toLowerCase();
    return hay.indexOf(q) >= 0;
  }

  function _acRow(attr, nameHtml, n, max, pct, color, on, title) {
    var w = max > 0 ? Math.max(2, Math.round(100 * n / max)) : 0;
    return '<div class="lv-ac-row' + (on ? ' on' : '') + '" ' + attr + ' role="button" tabindex="0" title="' + esc(title || '') + '">' +
      '<span class="nm">' + nameHtml + '</span>' +
      '<span class="lv-ac-bar"><i style="width:' + w + '%;background:' + color + '"></i></span>' +
      '<b class="lv-ac-n">' + num(n) + '</b>' +
      '<span class="lv-ac-p">' + pct + '%</span></div>';
  }

  function renderAlertSummary(d) {
    var a = d.alerts || {}, total = Number(a.total || 0), p = pal();
    var sevs = a.by_severity || [], stats = a.by_status || [];
    var openN = _countOf(stats, 'open');
    var p0 = _countOf(sevs, '1'), p1 = _countOf(sevs, '2');
    var bruteN = _countOf(a.by_rule, 'R_BRUTE'), okN = _countOf(a.by_rule, 'R_BRUTE_SUCCESS');
    $('#alertKAll').textContent = num(total);
    var allS = $('#alertKAllS');
    if (allS) allS.textContent = a.max_ts ? ('MySQL 全量 · 最新 ' + timeOnly(a.max_ts)) : 'MySQL 全量';
    $('#alertKOpen').textContent = num(openN);
    $('#alertKP0').textContent = num(p0);
    $('#alertKP1').textContent = num(p1);
    $('#alertKAuth').textContent = num(okN);
    var authS = $('#alertKAuthS');
    if (authS) authS.textContent = bruteN > 0 ? ('占爆破 ' + (Math.round(1000 * okN / bruteN) / 10) + '% · R_BRUTE ' + num(bruteN)) : 'R_BRUTE_SUCCESS';
    var items = (d.geo && d.geo.items) || [];
    var cc = {}; items.forEach(function (it) { cc[it.countryCode || '?'] = 1; });
    $('#alertKSrc').textContent = num(items.length);
    var srcS = $('#alertKSrcS');
    if (srcS) srcS.textContent = items.length ? (Object.keys(cc).length + ' 个国家/地区 · GeoIP') : 'GeoIP 可定位';

    var rcats = _sortCats(a.by_category || []);
    var catSel = $('#catFilter');
    if (catSel) {
      var sig = rcats.map(function (x) { return x.key; }).join(',');
      if (catSel.getAttribute('data-sig') !== sig) {
        catSel.innerHTML = '<option value="all">全部类别</option>' + rcats.map(function (x) { return '<option value="' + esc(x.key) + '">' + esc(catName(x.key)) + ' (' + num(x.n) + ')</option>'; }).join('');
        catSel.setAttribute('data-sig', sig);
      }
      if (state.alertCat && !rcats.some(function (x) { return x.key === state.alertCat; })) state.alertCat = null;
      catSel.value = state.alertCat || 'all';
    }

    var rules = _sortRules(a.by_rule || []);
    var rmax = rules.length ? rules[0].n : 0;
    var rbox = $('#alertRuleCounts');
    if (rbox) {
      rbox.innerHTML = rules.length ? rules.map(function (r) {
        var col = p[CAT_COLOR[RULE_CAT[r.key] || 'blue'] || 'blue'];
        return _acRow('data-alert-rule="' + esc(r.key) + '"', '<span title="' + esc(ruleName(r.key)) + '">' + esc(r.key) + '<small>' + esc(ruleName(r.key)) + '</small></span>', Number(r.n), rmax, total ? (Math.round(1000 * r.n / total) / 10) : 0, col, state.alertRule === r.key, ruleName(r.key) + ' · 点击仅看该规则');
      }).join('') : '<div class="lv-ac-empty">暂无告警</div>';
    }

    var cats = rcats;
    var cmax = cats.length ? cats[0].n : 0;
    var cbox = $('#alertCatCounts');
    if (cbox) {
      cbox.innerHTML = cats.length ? cats.map(function (c) {
        var col = p[CAT_COLOR[c.key] || 'blue'];
        return _acRow('data-alert-cat="' + esc(c.key) + '"', esc(catName(c.key)), Number(c.n), cmax, total ? (Math.round(1000 * c.n / total) / 10) : 0, col, state.alertCat === c.key, '点击仅看该类别');
      }).join('') : '<div class="lv-ac-empty">暂无告警</div>';
    }

    var srcs = (d.sources || []).slice(0, 8);
    var smax = srcs.length ? srcs[0].n : 0;
    var sbox = $('#alertSourceCounts');
    if (sbox) {
      sbox.innerHTML = srcs.length ? srcs.map(function (s) {
        return _acRow('data-alert-src="' + esc(s.ip) + '"', esc(s.ip), Number(s.n), smax, total ? (Math.round(1000 * s.n / total) / 10) : 0, p.cyan, false, '点击仅看该来源 IP');
      }).join('') : '<div class="lv-ac-empty">暂无来源</div>';
    }
  }

  function renderAlerts(d) {
    var body = $('#alertsBody');
    if (!body) return;
    renderAlertSummary(d);
    var qRaw = ($('#alertSearch') && $('#alertSearch').value || '').trim();
    var q = qRaw.toLowerCase();
    var sev = ($('#sevFilter') && $('#sevFilter').value) || 'all';
    var all = d.recent_alerts || [];
    var total = Number((d.alerts && d.alerts.total) || 0);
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
    if ($('#alertKShown')) $('#alertKShown').textContent = num(rows.length);
    if ($('#alertResultCount')) $('#alertResultCount').textContent = '筛选命中 ' + num(rows.length) + ' 条 / 已加载 ' + num(all.length) + ' 条';

    var f = [];
    if (state.alertRule) f.push('规则 ' + state.alertRule);
    if (state.alertCat) f.push('类别 ' + catName(state.alertCat));
    if (sev !== 'all') f.push('级别 P' + (Number(sev) - 1));
    if (q) f.push('搜索 “' + esc(qRaw) + '”');
    var af = $('#alertActiveFilters');
    if (af) af.innerHTML = f.length ? f.map(function (x) { return '<span class="lv-filter-chip">' + x + '</span>'; }).join('') : '<span class="lv-ac-empty">未筛选 · 当前显示全部</span>';
    var ld = $('#alertLoaded');
    if (ld) ld.innerHTML = '已加载最新 <b>' + num(all.length) + '</b> / 全量 <b>' + num(total) + '</b> 条 · 计数为 MySQL 全量聚合 · 每秒刷新';
    var bc = $('#btnAlertClear'); if (bc) bc.disabled = !f.length;
  }

  // ---------------------------------------------------------------- 攻击链溯源（旧版列表 + 时间线）
  var CHAIN4 = ['RECON', 'BRUTE', 'AUTH', 'EXPLOIT'];
  var CHAIN_MARK = { RECON: '侦', BRUTE: '爆', AUTH: '陷', EXPLOIT: '用' };
  var CHAIN_COUNTRY_ZH = { US: '美国', AU: '澳大利亚', RU: '俄罗斯', JP: '日本', BR: '巴西', ZA: '南非', DE: '德国', CH: '瑞士', CN: '中国' };

  function _chainMissing(c) {
    var have = {}; (c.stages || []).forEach(function (x) { have[x.stage] = true; });
    var mx = CHAIN4.indexOf(c.max_stage); if (mx < 0) mx = CHAIN4.length - 1;
    return CHAIN4.filter(function (st) { return CHAIN4.indexOf(st) <= mx && !have[st]; });
  }
  function _chainBroken(c, missing) { return !!c.is_broken || missing.length > 0; }
  function _stageRuleIds(s) {
    var m = String(s.summary || '').match(/规则=([^）)]+)/);
    return m ? m[1].split(',').map(function (x) { return x.trim(); }).filter(Boolean) : [];
  }
  function _stageCount(s) {
    var m = String(s.summary || '').match(/（\s*(\d+)\s*条告警/);
    return m ? Number(m[1]) : 1;
  }
  function _chainSeverity(rules, d) {
    var best = 4, seen = (d && d.recent_alerts) || [];
    rules.forEach(function (rid) {
      for (var i = 0; i < seen.length; i++) if (seen[i].rule_id === rid) { var sv = Number(seen[i].severity || 2); if (sv < best) best = sv; break; }
    });
    if (best === 4) {
      var fb = { R_SCAN_404: 1, R_SCAN_PATHS: 1, R_SCAN_ENTROPY: 1, R_INJECT: 1, R_BRUTE: 1, R_BRUTE_SUCCESS: 1, R_RECON_SENS: 2, R_IDOR: 2 };
      rules.forEach(function (rid) { if (fb[rid] && fb[rid] < best) best = fb[rid]; });
    }
    return best;
  }
  function _chainSorted(d) {
    var arr = ((d && d.chains && d.chains.latest) || []).slice();
    arr.sort(function (a, b) {
      var x = (b.stage_count || 0) - (a.stage_count || 0); if (x) return x;
      return String(b.start_ts || '').localeCompare(String(a.start_ts || ''));
    });
    return arr;
  }
  function _chainByUid(d, uid) {
    var arr = (d && d.chains && d.chains.latest) || [];
    for (var i = 0; i < arr.length; i++) if (arr[i].chain_uid === uid) return arr[i];
    return null;
  }
  function _chainGeoItem(ip) {
    var items = (state.data && state.data.geo && state.data.geo.items) || [];
    for (var i = 0; i < items.length; i++) if (items[i].ip === ip) return items[i];
    return null;
  }

  function renderChainGeo(c) {
    var box = $('#chainGeo'); if (!box) return;
    var d = state.data || {};
    var it = _chainGeoItem(c.src_ip);
    var tg = (d.geo && d.geo.target) || {};
    var tname = (CHAIN_COUNTRY_ZH[tg.countryCode] || tg.country || '') + (tg.city ? ' · ' + tg.city : '');
    if (!it) {
      box.innerHTML = '<div class="cg-main"><span class="cg-item"><i class="cg-dot src"></i><span class="cg-k">来源</span><b>本机 / 内网</b><span class="cg-ip">' + esc(c.src_ip) +
        '</span></span><span class="cg-arrow">→</span><span class="cg-item"><i class="cg-dot tgt"></i><span class="cg-k">目标</span><b>本机 IP 位置' +
        (tname ? ' · ' + esc(tname) : '') + '</b></span><span class="cg-dist">内网来源 · 无地理距离</span></div><span class="cg-hint">该来源未做地理定位</span>';
      return;
    }
    var dist = null;
    if (tg.lat != null && tg.lon != null) dist = geoDistanceKm({ lat: it.lat, lon: it.lon }, { lat: tg.lat, lon: tg.lon });
    var sname = (CHAIN_COUNTRY_ZH[it.countryCode] || it.country || '') + (it.city ? ' · ' + it.city : '');
    box.innerHTML = '<div class="cg-main">' +
      '<span class="cg-item"><i class="cg-dot src"></i><span class="cg-k">来源</span><b>' + esc(sname) + '</b><span class="cg-ip">' + esc(c.src_ip) + '</span></span>' +
      '<span class="cg-arrow">→</span>' +
      '<span class="cg-item"><i class="cg-dot tgt"></i><span class="cg-k">目标</span><b>本机 IP 位置' + (tname ? ' · ' + esc(tname) : '') + '</b></span>' +
      (dist != null ? '<span class="cg-dist">约 ' + dist.toLocaleString('en-US') + ' km</span>' : '') +
      '</div><button class="btn ghost" id="btnGeoLink" type="button">溯源地图 →</button>';
  }

  function renderChainList(d) {
    var box = $('#chainList'); if (!box) return;
    var arr = _chainSorted(d), scroll = box.scrollTop;
    var brokenN = 0;
    arr.forEach(function (c) { if (_chainBroken(c, _chainMissing(c))) brokenN++; });
    if ($('#chainStat')) $('#chainStat').textContent = arr.length + ' 条 · 断链 ' + brokenN;
    if ($('#chainBroken')) $('#chainBroken').textContent = String(brokenN);
    if ($('#chainTotal')) $('#chainTotal').textContent = String(arr.length);
    if ($('#chainRate')) $('#chainRate').textContent = (arr.length ? Math.round(100 * brokenN / arr.length) : 0) + '% 断链';
    if (!arr.length) { box.innerHTML = '<div class="empty">暂无攻击链</div>'; return; }
    box.innerHTML = arr.map(function (c) {
      var miss = _chainMissing(c), br = _chainBroken(c, miss);
      var bars = CHAIN4.map(function (st) {
        var has = (c.stages || []).some(function (s) { return s.stage === st; });
        return '<i class="' + (has ? 'on' : (miss.indexOf(st) >= 0 ? 'gap' : '')) + '"></i>';
      }).join('');
      return '<div class="chain-item' + (state.selChain === c.chain_uid ? ' on' : '') + '" data-id="' + esc(c.chain_uid) + '">' +
        '<div class="row1"><span class="ip">' + esc(c.src_ip) + '</span>' +
        '<span class="badge ' + (br ? 'red' : 'fused') + '" style="margin-left:auto">' + (br ? '断链' : '完整') + '</span></div>' +
        '<div class="row2"><span>' + esc(String(c.start_ts || '').slice(11, 16)) + '</span><span>·</span><span>' + (c.stage_count || 0) + ' 阶段</span><span>·</span><span>置信 ' + fixed(c.confidence, 2) + '</span></div>' +
        '<div class="stage-bars">' + bars + '</div></div>';
    }).join('');
    box.scrollTop = scroll;
  }

  function renderChainTimeline(c, animate) {
    var title = $('#chainTitle'), badge = $('#chainBadge'), tl = $('#chainTimeline');
    if (!title || !badge || !tl) return;
    if (!c) {
      title.textContent = '选择左侧一条链';
      badge.className = 'badge gray'; badge.textContent = '—';
      tl.innerHTML = '<div class="empty">从左侧选择一条攻击链，查看阶段时间线与证据</div>';
      var cg0 = $('#chainGeo'); if (cg0) cg0.innerHTML = '<span class="cg-hint">选择一条攻击链后显示来源 → 目标</span>';
      return;
    }
    var d = state.data || {};
    var miss = _chainMissing(c), broken = _chainBroken(c, miss);
    title.textContent = '攻击链 · ' + c.src_ip;
    badge.className = 'badge ' + (broken ? 'red' : 'fused');
    badge.textContent = (broken ? '断链' : '完整') + ' · 置信 ' + fixed(c.confidence, 2);
    renderChainGeo(c);

    var map = {}; (c.stages || []).forEach(function (s) { map[s.stage] = s; });
    var html = CHAIN4.map(function (st) {
      var obs = map[st];
      if (!obs) {
        return '<div class="stage miss"><div class="mark">?</div><div class="st-card">' +
          '<div class="st-title">' + esc(stageName(st)) + '<span class="st-time">缺失</span></div>' +
          '<div class="st-sum">未观测到该阶段（可能漏检或未采集）；该链缺少此阶段的证据。</div></div></div>';
      }
      var rules = _stageRuleIds(obs);
      var sev = _chainSeverity(rules, d);
      var tags = '<span class="badge gray">' + _stageCount(obs) + ' 条告警</span>' +
        rules.map(function (r) { return '<span class="badge rule">' + esc(r) + '</span>'; }).join('');
      return '<div class="stage"><div class="mark">' + CHAIN_MARK[st] + '</div><div class="st-card">' +
        '<div class="st-title">' + esc(stageName(st)) + ' <span class="badge p' + (sev - 1) + '">P' + (sev - 1) + '</span>' +
        '<span class="st-time">' + esc(String(obs.ts || '').slice(5, 19)) + '</span></div>' +
        '<div class="st-sum">' + esc(obs.summary || '') + '</div>' +
        '<div class="st-tags">' + tags + '</div></div></div>';
    }).join('');
    var note = broken
      ? '断链原因：' + (miss.length ? '缺少阶段 ' + miss.map(stageName).join('、') : '阶段间时间跨度过大') + '。这类链需要人工结合原始日志补齐。'
      : '四个阶段均可由告警重建，证据闭合。重建时延 ' + (c.duration_sec || 0) + ' 秒。';
    tl.innerHTML = html + '<div class="note" style="margin-top:8px">' + esc(note) + '</div>';

    if (animate) {
      Array.prototype.forEach.call(tl.querySelectorAll('.stage'), function (el, i) {
        el.style.opacity = '0'; el.style.transform = 'translateX(-12px)'; el.style.transition = 'none';
        setTimeout(function () {
          el.style.transition = 'opacity .32s ease, transform .32s ease';
          el.style.opacity = '1'; el.style.transform = 'translateX(0)';
        }, 80 + i * 230);
      });
    }
  }

  function renderChains(d) {
    var arr = _chainSorted(d);
    if (!arr.length) {
      if ($('#chainStat')) $('#chainStat').textContent = '0 条';
      renderChainList(d); renderChainTimeline(null, false);
      return;
    }
    if (!state.selChain || !arr.some(function (c) { return c.chain_uid === state.selChain; })) state.selChain = arr[0].chain_uid;
    renderChainList(d);
    var c = null; for (var i = 0; i < arr.length; i++) if (arr[i].chain_uid === state.selChain) c = arr[i];
    if (c) renderChainTimeline(c, false);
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
      ['数据来源', 'Canadian Institute for Cybersecurity, UNB · CICIDS2017 官方 CSV · <b>03_数据/CICIDS2017</b>'],
      ['规模', '<b>' + num(m.rows) + '</b> 条流 × ' + m.columns + ' 列（' + m.featureColumns + ' 特征）· ' + (m.bytes / 1048576).toFixed(1) + ' MB · 生成日期 ' + esc(m.generatedAt)],
      ['标签', 'BENIGN ' + num(m.benign) + ' / 攻击 ' + num(m.attack) + '（' + (100 * m.attack / m.rows).toFixed(2) + '%）· 14 个攻击标签归为 8 大类'],
      ['边界', 'CICFlowMeter 流级统计特征，不含 IP / URL / User-Agent / 状态码；只用于流量侧基线与泛化对照，不能与实时 Web 日志混算或用于路径熵/地理溯源。'],
      ['未解析', '03_数据/AIT-LDS-v2.1 的原始 zip 已下载，但尚未聚合解析，因此本页不展示它的数字（不编造）。']
    ].map(function (r) { return kvRow(r[0], r[1]); }).join('') +
      '<div class="lv-note">聚合快照：web/assets/cicids-data.js；由 web/tools/build_cicids_dataset.py 全量读取 8 个 CSV 生成。</div>';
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
    var _selOk = false;
    for (var _i = 0; _i < items.length; _i++) if (items[_i].ip === state.geoSelected) _selOk = true;
    if (!_selOk) state.geoSelected = items.length ? items[0].ip : null;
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
      if (t.city || t.country) bits.push("本机 IP：" + (t.ip ? t.ip + " → " : "") + [ _geoPairText(t.city, GEO_CITY_ZH), _geoPairText(t.regionName, GEO_REGION_ZH), _geoPairText(t.country, GEO_COUNTRY_ZH) ].filter(Boolean).join(", ") + "（GeoIP 估算）");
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
      return '<div class="lv-geo-item" data-geo-ip="' + esc(it.ip) + '" role="button" tabindex="0"><span class="lv-geo-code">' + esc(it.countryCode || "--") + '</span>' +
        '<div class="where"><b>' + _geoPair(it.city || it.regionName || it.countryCode, GEO_CITY_ZH) + '</b>, ' + _geoPair(it.country || '', GEO_COUNTRY_ZH) +
        '<small>' + esc(it.ip) + ' · ' + esc(it.as || it.org || it.isp || "") + '</small></div>' +
        '<span class="n">' + num(it.n) + '</span></div>';
    }).join("") : '<div class="lv-empty">还没有可定位的公网来源</div>';
    applyGeoSelection();
    renderGeoDetail(d);

    var un = [];
    internal.forEach(function (x) { un.push('<span class="lv-inline-stage"><b>' + esc(x.ip) + '</b> × ' + num(x.n) + ' 条</span>'); });
    unknown.forEach(function (x) { un.push('<span class="lv-inline-stage">' + esc(x.ip) + ' × ' + num(x.n) + ' · 待 GeoIP</span>'); });
    $("#geoInternal").innerHTML = un.length ?
      '<div class="lv-geo-internal">' + un.join("") + '</div><div class="lv-note">回环 127.0.0.1 等内网地址无法公网定位；按告警条数列出，不在地图上编造位置。</div>' :
      '<div class="lv-empty">没有未定位告警</div>';

    var t = g.target || {};
    var notes = [
      ["GeoIP 来源", "ip-api.com 按 src_ip 实时查询；结果缓存 node1 <b>live_geo_cache.json</b>（更新 " + esc(g.updated_at || "—") + "）"],
      ["演练源 IP", "24 个公网 IP（17 个国家/地区）只通过 <b>X-Forwarded-For</b> 传入靶站（仅标日志源身份，不向外部 IP 发包）；nginx realip + Flask 信任本机代理后写入 access / login 日志"],
      ["本机 IP 位置", (t.ip ? "本机公网 IP <b>" + esc(t.ip) + "</b> " : "") + (t.city ? ("→ " + _geoPair(t.city, GEO_CITY_ZH) + " / " + _geoPair(t.regionName || "", GEO_REGION_ZH) + " / " + _geoPair(t.country || "", GEO_COUNTRY_ZH)) : "尚未取得") + " · <b>approx=true</b>（按本机出口公网 IP 的 GeoIP 估算）"],
      ["底图", "Natural Earth 1:110m via world-atlas@2 (ISC) → 离线 <b>world-map-live.js</b>；全球覆盖 · 中央经线 0° · 1000×547 viewBox"],
      ["未定位处理", "回环 / 内网 IP 不画地图、不编造归属；单列于左侧“未定位的告警源”"]
    ];
    $("#geoNotes").innerHTML = notes.map(function (r) { return kvRow(r[0], r[1]); }).join("");
  }

  function applyGeoSelection() {
    var ip = state.geoSelected;
    var root = document.querySelector('#geoMap');
    if (root) root.classList.toggle('has-sel', !!ip);
    var els = document.querySelectorAll('#geoMap [data-geo-ip], #geoSources [data-geo-ip]');
    Array.prototype.forEach.call(els, function (el) { el.classList.toggle('sel', el.getAttribute('data-geo-ip') === ip); });
  }

  function _geoHoverHtml(ip) {
    var d = state.data || {};
    var items = (d.geo && d.geo.items) || [], it = null, i;
    for (i = 0; i < items.length; i++) if (items[i].ip === ip) { it = items[i]; break; }
    if (!it) return '';
    var as = (d.recent_alerts || []).filter(function (a) { return a.src_ip === ip; });
    var rc = {};
    as.forEach(function (a) { if (a.rule_id) rc[a.rule_id] = (rc[a.rule_id] || 0) + 1; });
    var rules = Object.keys(rc).map(function (k) { return { k: k, n: rc[k] }; }).sort(function (x, y) { return (y.n - x.n) || String(x.k).localeCompare(String(y.k)); }).slice(0, 3);
    var chs = ((d.chains && d.chains.latest) || []).filter(function (c) { return c.src_ip === ip; });
    var ruleTxt = rules.length ? rules.map(function (r) { return esc(r.k) + ' × ' + r.n; }).join(' · ') : '最近明细未含该源';
    var chainTxt = chs.length ? ('关联链 ' + chs.length + ' 条 · 最高 ' + esc(chs[0].max_stage || '—')) : '尚无攻击链';
    return '<div class="lv-geo-tip-head"><span class="lv-geo-code">' + esc(it.countryCode || '--') + '</span><b>' + esc(ip) + '</b><em>' + num(it.n) + ' 条告警</em></div>' +
      '<div class="lv-geo-tip-line">' + _geoPair(it.city || '', GEO_CITY_ZH) + ' · ' + _geoPair(it.regionName || '', GEO_REGION_ZH) + ' · ' + _geoPair(it.country || '', GEO_COUNTRY_ZH) + '</div>' +
      '<div class="lv-geo-tip-line">' + chainTxt + '</div>' +
      '<div class="lv-geo-tip-rule">规则 ' + ruleTxt + '</div>' +
      '<div class="lv-geo-tip-hint">点击查看完整路线详情 →</div>';
  }

  function applyGeoHover() {
    var ip = state.geoHoverIp;
    var root = document.querySelector('#geoMap');
    if (root) root.classList.toggle('has-hover', !!ip);
    var els = root ? root.querySelectorAll('[data-geo-ip]') : [];
    Array.prototype.forEach.call(els, function (el) { el.classList.toggle('hover', !!ip && el.getAttribute('data-geo-ip') === ip); });
  }

  function _placeGeoTip() {
    var tip = $('#geoTip'), stage = document.querySelector('.lv-geomap-stage');
    if (!tip || !stage || !state.geoHoverIp) return;
    var sr = stage.getBoundingClientRect();
    var w = tip.offsetWidth || 280, h = tip.offsetHeight || 80;
    var x = state.geoHoverX - sr.left, y = state.geoHoverY - sr.top;
    var left = x + 16, top = y + 16;
    if (left + w > sr.width - 6) left = x - w - 16;
    if (top + h > sr.height - 6) top = y - h - 16;
    tip.style.left = Math.max(4, Math.round(left)) + 'px';
    tip.style.top = Math.max(4, Math.round(top)) + 'px';
  }

  function refreshGeoHover() {
    if (!state.geoHoverIp) return;
    applyGeoHover();
    var tip = $('#geoTip'); if (!tip) return;
    var html = _geoHoverHtml(state.geoHoverIp);
    if (!html) { _clearGeoHover(); return; }
    tip.innerHTML = html;
    tip.style.display = 'block';
    tip.setAttribute('aria-hidden', 'false');
    _placeGeoTip();
  }

  function _setGeoHover(ip, x, y) {
    if (!ip) return;
    var changed = state.geoHoverIp !== ip;
    state.geoHoverIp = ip; state.geoHoverX = x; state.geoHoverY = y;
    if (changed) {
      applyGeoHover();
      var tip = $('#geoTip');
      if (tip) { tip.innerHTML = _geoHoverHtml(ip); tip.style.display = 'block'; tip.setAttribute('aria-hidden', 'false'); }
    }
    _placeGeoTip();
  }

  function _clearGeoHover() {
    state.geoHoverIp = null;
    applyGeoHover();
    var tip = $('#geoTip');
    if (tip) { tip.style.display = 'none'; tip.setAttribute('aria-hidden', 'true'); }
  }

  function renderGeoDetail(d) {
    var box = $('#geoDetail'); if (!box) return;
    var sub = $('#geoDetailSub');
    var items = (d.geo && d.geo.items) || [];
    var it = null;
    for (var i = 0; i < items.length; i++) if (items[i].ip === state.geoSelected) it = items[i];
    if (!it) { if (items.length) { state.geoSelected = items[0].ip; it = items[0]; } }
    if (!it) {
      box.innerHTML = '<div class="lv-empty">暂无可地理定位的来源</div>';
      if (sub) sub.textContent = '悬停看摘要 · 点击地图上的弧线 / 来源点 / 右侧来源查看';
      return;
    }
    var all = (d.recent_alerts || []);
    var as = all.filter(function (a) { return a.src_ip === it.ip; });
    var rc = {}, sc = { 1: 0, 2: 0, 3: 0, 4: 0 };
    for (var j = 0; j < as.length; j++) {
      var a = as[j];
      if (a.rule_id) rc[a.rule_id] = (rc[a.rule_id] || 0) + 1;
      sc[Number(a.severity || 2)] = (sc[Number(a.severity || 2)] || 0) + 1;
    }
    var rules = Object.keys(rc).map(function (k) { return { k: k, n: rc[k] }; }).sort(function (x, y) { return y.n - x.n; });
    var ts = as.map(function (a) { return a.ts; }).sort();
    var first = ts.length ? ts[0] : '—', last = ts.length ? ts[ts.length - 1] : '—';
    var chs = ((d.chains && d.chains.latest) || []).filter(function (c) { return c.src_ip === it.ip; });
    var located = 0; items.forEach(function (x) { located += (x.n || 0); });
    var pct = located ? Math.round(100 * (it.n || 0) / located) : 0;

    var h = '<div class="lv-gd-head">' +
      '<div class="lv-gd-id"><span class="lv-geo-code">' + esc(it.countryCode || '--') + '</span>' +
      '<div><b>' + esc(it.ip) + '</b><small>' + _geoPair(it.city || '', GEO_CITY_ZH) + ' · ' + _geoPair(it.regionName || '', GEO_REGION_ZH) + ' · ' + _geoPair(it.country || '', GEO_COUNTRY_ZH) + '</small></div></div>' +
      '<div class="lv-gd-score"><span>告警数</span><b>' + num(it.n) + '</b></div>' +
      '<div class="lv-gd-actions"><button class="btn ghost" data-geo-action="back">↑ 返回地图</button><button class="btn" data-geo-action="filter">在告警中心筛选该 IP</button></div>' +
      '</div>';
    h += '<div class="lv-gd-stats">' +
      '<div class="lv-gd-stat"><span>占可定位告警</span><b>' + pct + '%</b></div>' +
      '<div class="lv-gd-stat"><span>级别分布</span><b>P0 ' + (sc[1] || 0) + ' · P1 ' + (sc[2] || 0) + ' · P2 ' + (sc[3] || 0) + ' · P3 ' + (sc[4] || 0) + '</b></div>' +
      '<div class="lv-gd-stat"><span>首次 → 最近告警</span><b>' + esc(timeOnly(first)) + ' → ' + esc(timeOnly(last)) + '</b></div>' +
      '<div class="lv-gd-stat"><span>关联攻击链</span><b>' + num(chs.length) + ' 条' + (chs.length ? (' · 最高 ' + esc(chs[0].max_stage || '—')) : '') + '</b></div>' +
      '</div>';
    h += '<div class="lv-gd-cols">';
    h += '<div class="lv-gd-col"><h4>GeoIP 归属</h4><dl class="lv-gd-kv">' +
      '<dt>国家/地区</dt><dd>' + esc(it.country || '—') + ' (' + esc(it.countryCode || '—') + ')' + (_geoZh(it.country, GEO_COUNTRY_ZH) ? ' <span class="lv-zh-name">' + esc(_geoZh(it.country, GEO_COUNTRY_ZH)) + '</span>' : '') + '</dd>' +
      '<dt>区域 / 城市</dt><dd>' + _geoPair(it.regionName || '—', GEO_REGION_ZH) + ' / ' + _geoPair(it.city || '—', GEO_CITY_ZH) + '</dd>' +
      '<dt>坐标</dt><dd>' + fixed(it.lat, 2) + ', ' + fixed(it.lon, 2) + '</dd>' +
      '<dt>ASN</dt><dd>' + esc(it.as || '—') + '</dd>' +
      '<dt>组织 / ISP</dt><dd>' + esc(it.org || it.isp || '—') + '</dd>' +
      '</dl></div>';
    h += '<div class="lv-gd-col"><h4>规则命中（最近 ' + as.length + ' 条明细）</h4>';
    if (rules.length) h += '<div class="lv-gd-rule">' + rules.map(function (r) { return '<span class="lv-gd-tag">' + esc(r.k) + ' <b>× ' + r.n + '</b></span>'; }).join('') + '</div>';
    else h += '<div class="lv-gd-empty">该源不在最近 120 条告警明细内</div>';
    if (as.length) h += '<div class="lv-gd-empty" style="margin-top:8px">最近一条：' + esc(as[0].ts) + ' · ' + esc(as[0].rule_id || '') + ' · P' + (Number(as[0].severity || 2) - 1) + '</div>';
    h += '</div>';
    h += '<div class="lv-gd-col"><h4>关联攻击链</h4>';
    if (chs.length) {
      chs.slice(0, 3).forEach(function (c) {
        h += '<div class="lv-gd-chain"><b>' + esc(String(c.chain_uid).slice(0, 13)) + '…</b>' +
          '<small>' + c.stage_count + ' 阶段 · max ' + esc(c.max_stage || '—') + ' · conf ' + fixed(c.confidence, 2) + ' · ' + (c.is_broken ? '断链' : '完整链') + '</small>' +
          '<div class="seq">' + esc((c.stages || []).map(function (s) { return stageName(s.stage); }).join(' → ')) + '</div></div>';
      });
    } else h += '<div class="lv-gd-empty">该来源尚未进入攻击链</div>';
    h += '</div></div>';

    box.innerHTML = h;
    if (sub) {
      var _tc = d.geo.target ? (d.geo.target.city || '') : '';
      sub.textContent = '当前选中 · ' + it.ip + ' → 本机 IP（' + _geoPairText(_tc, GEO_CITY_ZH) + '）· 点击其他路线切换';
    }
  }

  function geoDistanceKm(a, b) {
    var R = 6371;
    var dLat = (b.lat - a.lat) * Math.PI / 180;
    var dLon = (b.lon - a.lon) * Math.PI / 180;
    if (dLon > Math.PI) dLon -= 2 * Math.PI;
    if (dLon < -Math.PI) dLon += 2 * Math.PI;
    var s = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(a.lat * Math.PI / 180) * Math.cos(b.lat * Math.PI / 180) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(s))));
  }

  // 地图 viewBox 坐标 -> 经纬度（Natural Earth I 中央经线 110°E 的逆投影）。
  function geoInvert(sx, sy) {
    var W = window.LDWorldMap, e = W.extent, rad = Math.PI / 180;
    var px = e.xmin + (sx - e.pad) / e.scale;
    var py = e.ymax - (sy - e.pad) / e.scale;
    var fy = function (phi) {
      var p2 = phi * phi, p4 = p2 * p2;
      return phi * (1.007226 + p2 * (0.015085 + p4 * (-0.044475 + 0.028874 * p2 - 0.005916 * p4)));
    };
    var lo = -1.52, hi = 1.52;
    for (var i = 0; i < 48; i++) {
      var mid = (lo + hi) / 2;
      if (fy(mid) < py) lo = mid; else hi = mid;
    }
    var phi = (lo + hi) / 2, p2 = phi * phi, p4 = p2 * p2;
    var fx = 0.8707 - 0.131979 * p2 + p4 * (-0.013791 + p4 * (0.003971 * p2 - 0.001529 * p4));
    var lon = (fx ? px / fx : 0) / rad + W.centerLon;
    while (lon > 180) lon -= 360;
    while (lon < -180) lon += 360;
    return { lat: phi / rad, lon: lon };
  }

  function geoViewCenter() {
    var W = window.LDWorldMap, v = state.geoView;
    return geoInvert(v.x + W.width / v.k / 2, v.y + W.height / v.k / 2);
  }

  function updateGeoScale() {
    var W = window.LDWorldMap, svg = document.querySelector('#geoMap svg');
    var bar = $('#geoScaleBar'), txt = $('#geoScaleTxt'), cm = $('#geoScaleCm');
    if (!W || !svg || !bar) return;
    var rect = svg.getBoundingClientRect();
    if (!rect.width) return;
    var c = geoViewCenter();
    var lat = Math.max(-70, Math.min(80, c.lat));
    var p1 = W.project(c.lon - 0.5, lat), p2 = W.project(c.lon + 0.5, lat);
    var dx = p2[0] - p1[0];
    if (!(dx > 0.01)) return;
    var km = geoDistanceKm({ lat: lat, lon: c.lon - 0.5 }, { lat: lat, lon: c.lon + 0.5 });
    var kmPerPx = (km / dx) * (W.width / state.geoView.k) / rect.width;
    if (!(kmPerPx > 0)) return;
    var nice = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000];
    var best = nice[0];
    nice.forEach(function (d) { if (d / kmPerPx <= 124) best = d; });
    var px = Math.max(18, best / kmPerPx);
    bar.style.width = px.toFixed(1) + 'px';
    if (txt) txt.textContent = best.toLocaleString('en-US') + ' km';
    if (cm) cm.textContent = '1 cm ≈ ' + Math.round(kmPerPx * 96 / 2.54).toLocaleString('en-US') + ' km';
    var sc = $('#geoScale');
    if (sc) sc.title = '图形比例尺随缩放 / 平移更新（当前中心 ' + Math.abs(c.lat).toFixed(1) + '°' + (c.lat >= 0 ? 'N' : 'S') + ' ' +
      Math.abs(c.lon).toFixed(1) + '°' + (c.lon >= 0 ? 'E' : 'W') + '）';
  }

  function applyGeoView() {
    var W = window.LDWorldMap, svg = document.querySelector('#geoMap svg');
    if (!W || !svg) return;
    var v = state.geoView;
    v.k = Math.max(1, Math.min(8, +v.k || 1));
    var vw = W.width / v.k, vh = W.height / v.k;
    v.x = Math.min(Math.max(0, +v.x || 0), W.width - vw);
    v.y = Math.min(Math.max(0, +v.y || 0), W.height - vh);
    svg.setAttribute('viewBox', v.x.toFixed(2) + ' ' + v.y.toFixed(2) + ' ' + vw.toFixed(2) + ' ' + vh.toFixed(2));
    var z = $('#geoZoomVal'); if (z) z.textContent = v.k.toFixed(1) + '×';
    var box = $('#geoMap'); if (box) box.classList.toggle('is-zoomed', v.k > 1.001);
    // 放大时把字号按 k 缩小，让屏幕上的字号保持稳定
    Array.prototype.forEach.call(svg.querySelectorAll('.lv-geo-label'), function (e) {
      e.style.fontSize = (10 / v.k) + 'px'; e.style.strokeWidth = (3 / v.k) + 'px';
    });
    Array.prototype.forEach.call(svg.querySelectorAll('.lv-geo-target-label'), function (e) {
      e.style.fontSize = (11 / v.k) + 'px'; e.style.strokeWidth = (3 / v.k) + 'px';
    });
    updateGeoScale();
  }

  function geoZoomBy(factor, anchor) {
    var W = window.LDWorldMap, v = state.geoView;
    var nk = Math.max(1, Math.min(8, v.k * factor));
    if (Math.abs(nk - v.k) < 1e-6) return;
    var ax = anchor ? anchor[0] : v.x + W.width / v.k / 2;
    var ay = anchor ? anchor[1] : v.y + W.height / v.k / 2;
    v.x = ax - (ax - v.x) * (v.k / nk);
    v.y = ay - (ay - v.y) * (v.k / nk);
    v.k = nk;
    applyGeoView();
  }

  function geoClientPoint(clientX, clientY) {
    var svg = document.querySelector('#geoMap svg');
    if (!svg || !svg.createSVGPoint || !svg.getScreenCTM) return null;
    var pt = svg.createSVGPoint();
    pt.x = clientX; pt.y = clientY;
    var m = svg.getScreenCTM();
    if (!m) return null;
    var p = pt.matrixTransform(m.inverse());
    return [p.x, p.y];
  }

  function geoResetView() {
    state.geoView.k = 1; state.geoView.x = 0; state.geoView.y = 0;
    applyGeoView();
  }

  function geoLocateLocal() {
    if (!state.geoTargetPoint) return;
    var W = window.LDWorldMap, v = state.geoView;
    var k = Math.max(v.k, 3.2);
    v.k = k;
    v.x = state.geoTargetPoint[0] - W.width / k / 2;
    v.y = state.geoTargetPoint[1] - W.height / k / 2;
    applyGeoView();
  }

  function drawGeoMap(g) {
    var box = $("#geoMap"); if (!box) return;
    var W = window.LDWorldMap; if (!W || typeof W.project !== "function") { box.innerHTML = '<div class="lv-empty">world-map.js 未加载</div>'; return; }
    if (!state.geoBuilt) {
      var paths = [];
      Object.keys(W.countries).forEach(function (k) { paths.push('<path d="' + W.countries[k] + '"/>'); });
      box.innerHTML = '<svg class="lv-geo-svg" viewBox="0 0 ' + (W.width || 1000) + ' ' + (W.height || 509) + '" preserveAspectRatio="xMidYMid meet" aria-label="全球攻击路线地图" role="img">' +
        '<defs><radialGradient id="lvGeoBg" cx="50%" cy="45%" r="70%">' +
        '<stop offset="0%" stop-color="rgba(34,211,238,.09)"/><stop offset="100%" stop-color="rgba(34,211,238,0)"/></radialGradient></defs>' +
        '<rect x="0" y="0" width="' + (W.width || 1000) + '" height="' + (W.height || 509) + '" fill="url(#lvGeoBg)"/>' +
        '<g class="lv-geo-land">' + paths.join("") + '</g>' +
        '<g id="geoPaths"></g><g id="geoTarget"></g><g id="geoPoints"></g></svg>';
      state.geoBuilt = true;
    }
    var t = g.target || null;
    var tx = null, ty = null;
    if (t && t.lat != null && t.lon != null) { var tp = W.project(t.lon, t.lat); tx = tp[0]; ty = tp[1]; }
    state.geoTargetPoint = tx != null ? [tx, ty] : null;
    var items = g.items || [];
    var arcs = [], targetHtml = '', pts = [], labels = [], placed = [];
    if (tx != null) {
      placed.push([tx + 5, ty - 28, tx + 150, ty + 2]);
      var tName = t.city || t.country || "站点";
      var tip = "本机 IP 位置 · " + (t.ip || "") + " · " + [ _geoPairText(t.city, GEO_CITY_ZH), _geoPairText(t.regionName, GEO_REGION_ZH), _geoPairText(t.country, GEO_COUNTRY_ZH) ].filter(Boolean).join(", ");
      targetHtml += '<title>' + esc(tip) + '</title>' +
        '<circle class="lv-geo-target-ring" cx="' + tx.toFixed(1) + '" cy="' + ty.toFixed(1) + '" r="11"/>' +
        '<circle class="lv-geo-target" cx="' + tx.toFixed(1) + '" cy="' + ty.toFixed(1) + '" r="5.5"/>' +
        '<text class="lv-geo-target-label" x="' + (tx + 10).toFixed(1) + '" y="' + (ty - 10).toFixed(1) + '">本机 IP · ' + esc(tName) + '</text>';
    }
    items.forEach(function (it) {
      var p = W.project(it.lon, it.lat); if (!p) return;
      var sx = p[0], sy = p[1];
      if (tx != null) {
        var mx = (sx + tx) / 2, my = (sy + ty) / 2;
        var dist = Math.sqrt((tx - sx) * (tx - sx) + (ty - sy) * (ty - sy));
        var cy = Math.max(12, my - Math.max(16, dist * 0.20));
        var dd = "M" + sx.toFixed(1) + "," + sy.toFixed(1) + " Q" + mx.toFixed(1) + "," + cy.toFixed(1) + " " + tx.toFixed(1) + "," + ty.toFixed(1);
        var sw = (1.2 + Math.min(2.4, Math.log(it.n + 1) / Math.LN2 * 0.55)).toFixed(1);
        arcs.push('<path class="lv-geo-arc" data-geo-ip="' + esc(it.ip) + '" d="' + dd + '" stroke-width="' + sw + '"><title>' + esc(it.ip + " " + (it.city || "") + " · " + it.n + " 条告警") + '</title></path>');
        arcs.push('<path class="lv-geo-hit" data-geo-ip="' + esc(it.ip) + '" d="' + dd + '"/>');
      }
      var rr = 3 + Math.min(5, Math.sqrt(it.n) * 0.9);
      pts.push('<circle class="lv-geo-src-ring" data-geo-ip="' + esc(it.ip) + '" cx="' + sx.toFixed(1) + '" cy="' + sy.toFixed(1) + '" r="' + (rr + 3).toFixed(1) + '"/>');
      pts.push('<circle class="lv-geo-src" data-geo-ip="' + esc(it.ip) + '" cx="' + sx.toFixed(1) + '" cy="' + sy.toFixed(1) + '" r="' + rr.toFixed(1) + '"><title>' + esc(it.ip + " " + (it.city || "") + " · " + it.n + " 条") + '</title></circle>');

      // 标签避让：尝试右侧/左侧 x 上方/下方，碰撞就换位置，实在放不下就不画（右侧榜单仍有详情）
      var text = it.city || it.countryCode || "";
      var w = Math.max(26, text.length * 6.3 + 4);
      var cand = [[sx + rr + 4, sy + 3], [sx - rr - 4 - w, sy + 3],
        [sx + rr + 4, sy - 10], [sx - rr - 4 - w, sy - 10],
        [sx + rr + 4, sy + 17], [sx - rr - 4 - w, sy + 17]];
      for (var ci = 0; ci < cand.length; ci++) {
        var lx = cand[ci][0], ly = cand[ci][1];
        if (lx < 4 || lx + w > 996) continue;
        var lb = [lx - 2, ly - 10, lx + w + 2, ly + 3];
        var hit = placed.some(function (q) { return !(lb[2] < q[0] || lb[0] > q[2] || lb[3] < q[1] || lb[1] > q[3]); });
        if (hit) continue;
        placed.push(lb);
        labels.push('<text class="lv-geo-label" data-geo-ip="' + esc(it.ip) + '" x="' + lx.toFixed(1) + '" y="' + ly.toFixed(1) + '">' + esc(text) + '</text>');
        break;
      }
    });
    var ep = box.querySelector("#geoPaths"), et = box.querySelector("#geoTarget"), eq = box.querySelector("#geoPoints");
    if (ep) ep.innerHTML = arcs.join("");
    if (et) et.innerHTML = targetHtml;
    if (eq) eq.innerHTML = pts.join("") + labels.join("");
    applyGeoSelection();
    applyGeoView();
    refreshGeoHover();
  }

  function bindGeoControls() {
    if (state.geoBound) return;
    state.geoBound = true;
    var box = $("#geoMap"); if (!box) return;
    var zi = $("#geoZoomIn"), zo = $("#geoZoomOut"), zr = $("#geoReset"), zl = $("#geoLocate");
    if (zi) zi.addEventListener("click", function () { geoZoomBy(1.35); });
    if (zo) zo.addEventListener("click", function () { geoZoomBy(1 / 1.35); });
    if (zr) zr.addEventListener("click", geoResetView);
    if (zl) zl.addEventListener("click", geoLocateLocal);

    box.addEventListener("wheel", function (e) {
      e.preventDefault();
      var p = geoClientPoint(e.clientX, e.clientY);
      geoZoomBy(e.deltaY < 0 ? 1.16 : 1 / 1.16, p);
    }, { passive: false });
    box.addEventListener("dblclick", function (e) {
      var p = geoClientPoint(e.clientX, e.clientY);
      geoZoomBy(1.7, p);
    });
    box.addEventListener('mousemove', function (e) {
      if (state.geoDrag) return;
      var el = e.target && e.target.closest ? e.target.closest('[data-geo-ip]') : null;
      if (!el) { _clearGeoHover(); return; }
      _setGeoHover(el.getAttribute('data-geo-ip'), e.clientX, e.clientY);
    });
    box.addEventListener('mouseleave', function () { _clearGeoHover(); });
    box.addEventListener("pointerdown", function (e) {
      if (e.button != null && e.button !== 0) return;
      if (state.geoView.k <= 1.001) return;
      state.geoDrag = { id: e.pointerId, sx: e.clientX, sy: e.clientY, vx: state.geoView.x, vy: state.geoView.y };
      try { box.setPointerCapture(e.pointerId); } catch (err) {}
      box.classList.add("is-dragging");
      e.preventDefault();
    });
    box.addEventListener("pointermove", function (e) {
      var d = state.geoDrag;
      if (!d || d.id !== e.pointerId) return;
      var svg = box.querySelector("svg"); var r = svg ? svg.getBoundingClientRect() : null;
      if (!r || !r.width) return;
      var dx = (e.clientX - d.sx) * (1000 / state.geoView.k) / r.width;
      var dy = (e.clientY - d.sy) * ((window.LDWorldMap ? window.LDWorldMap.height : 509) / state.geoView.k) / r.height;
      state.geoView.x = d.vx - dx;
      state.geoView.y = d.vy - dy;
      applyGeoView();
    });
    var endDrag = function (e) {
      if (!state.geoDrag || state.geoDrag.id !== e.pointerId) return;
      state.geoDrag = null;
      box.classList.remove("is-dragging");
      try { box.releasePointerCapture(e.pointerId); } catch (err) {}
    };
    box.addEventListener("pointerup", endDrag);
    box.addEventListener("pointercancel", endDrag);
  }

  // ---------------------------------------------------------------- 实验对比
  var EXP_ORDER = ['E0_rule', 'E1_ocsvm', 'E2_iforest', 'E3_union', 'E4_weighted'];
  var EXP_NAME = { E0_rule: 'E0 规则', E1_ocsvm: 'E1 OCSVM', E2_iforest: 'E2 IForest', E3_union: 'E3 并集', E4_weighted: 'E4 加权' };
  var EXP_DESC = { E0_rule: '规则阈值（当前在线引擎）', E1_ocsvm: 'OCSVM 单模型', E2_iforest: 'IsolationForest 单模型', E3_union: '规则 OR 模型', E4_weighted: 'w1·c_rule + (1−w1)·s_model' };

  function expFmt(v, d) { return (v == null || isNaN(Number(v))) ? '—' : Number(v).toFixed(d == null ? 3 : d); }

  function loadExp() {
    fetch('assets/live-exp-result.json', { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (j) { state.exp = j; renderExp(); })
      .catch(function (err) { var s = $('#expSub'); if (s) s.textContent = '实验对比结果未加载：' + ((err && err.message) || err); });
  }

  function drawExpChart() {
    var E = state.exp; if (!E || !window.LDChart) return;
    var el = $('#expChart'); if (!el) return;
    var m = state.expMetric || 'f1';
    var t = (E.results && E.results.test) || {};
    var labels = EXP_ORDER.map(function (k) { return EXP_NAME[k] || k; });
    var data = EXP_ORDER.map(function (k) { var mm = t[k] || {}; return mm[m] == null ? 0 : Number(mm[m]); });
    var p = pal();
    var color = m === 'alerts' ? p.red : (m === 'f1' ? p.green : p.cyan);
    var nameMap = { f1: 'F1', precision: '精确率', recall: '召回率', alerts: '告警量' };
    window.LDChart.grouped(el, { groups: labels, series: [{ name: nameMap[m] || m, data: data, color: color }], height: 245, showValue: true });
    var ds = E.dataset || {};
    var sub = $('#expChartSub');
    if (sub) sub.textContent = 'test · ' + ds.split_counts.test + ' 窗口 / ' + ds.positives_by_split.test + ' 正样本 · ' + (nameMap[m] || m);
  }

  function renderExp() {
    var E = state.exp; if (!E) return;
    var ds = E.dataset || {}, t = (E.results && E.results.test) || {};
    var e4 = t.E4_weighted || {}, e0 = t.E0_rule || {}, arr = E.arr || {}, win = E.fusion || {};
    var best = E.best_single_by_validation_f1 || '', bn = t[best] || {};
    var sub = $('#expSub');
    if (sub) sub.innerHTML = '数据：本轮 lake events <b>' + num(ds.events) + '</b> 条（access ' + num(ds.access) + ' / login ' + num(ds.login) + '）→ <b>' + num(ds.windows) + '</b> 个 1 分钟窗口、<b>' + num(ds.positive_windows) + '</b> 个正样本；时间切分 train <b>' + ds.split_counts.train + '</b> / val <b>' + ds.split_counts.val + '</b> / test <b>' + ds.split_counts.test + '</b>。<br>' + esc(E.note || '') + ' 小样本复算，不能当作论文最终结论。';
    if ($('#expBadgeValue')) $('#expBadgeValue').textContent = expFmt(e4.f1, 3);
    if ($('#expBest')) $('#expBest').textContent = EXP_NAME[best] || best || '—';
    if ($('#expBestD')) $('#expBestD').textContent = 'test F1 ' + expFmt(bn.f1, 3) + ' · 告警 ' + num(bn.alerts);
    if ($('#expF1')) $('#expF1').textContent = expFmt(e4.f1, 3);
    if ($('#expF1D')) $('#expF1D').textContent = 'P ' + expFmt(e4.precision, 3) + ' · R ' + expFmt(e4.recall, 3);
    if ($('#expAlerts')) $('#expAlerts').textContent = num(arr.n_fused) + ' / ' + num(arr.n_best);
    if ($('#expAlertsD')) $('#expAlertsD').textContent = 'E0 规则 ' + num(e0.alerts) + ' → E4 ' + num(e4.alerts) + ' 条';
    var arrPct = ((Number(arr.arr || 0)) * 100).toFixed(1) + '%';
    if ($('#expArr')) $('#expArr').textContent = arrPct;
    if ($('#expArrD')) $('#expArrD').textContent = arr.arr_ge_40pct ? '达到 ≥40% 目标' : '未达 40% · 小样本';

    var th = E.thresholds || {};
    var params = [
      ['数据', 'lake events <b>' + num(ds.events) + '</b>（access ' + num(ds.access) + ' / login ' + num(ds.login) + '）· <b>' + num(ds.windows) + '</b> 窗口 / 正 ' + num(ds.positive_windows)],
      ['切分', 'train <b>' + ds.split_counts.train + '</b> / val <b>' + ds.split_counts.val + '</b> / test <b>' + ds.split_counts.test + '</b> · 正 ' + ds.positives_by_split.train + '/' + ds.positives_by_split.val + '/' + ds.positives_by_split.test],
      ['阈值', 'ocsvm <b>' + expFmt(th.ocsvm, 2) + '</b> · iforest <b>' + expFmt(th.iforest, 2) + '</b> · union <b>' + expFmt(th.union_model, 2) + '</b> · fused <b>' + expFmt(th.fused_tau, 2) + '</b>'],
      ['融合', 'w1 <b>' + win.w1 + '</b> · w2 <b>' + win.w2 + '</b> · tau <b>' + win.tau + '</b> · c_rule <b>' + win.c_rule + '</b>'],
      ['最佳单引擎', '<b>' + esc(EXP_NAME[best] || best) + '</b> · test F1 <b>' + expFmt(bn.f1, 3) + '</b> · 告警 <b>' + num(bn.alerts) + '</b>']
    ];
    if ($('#expParams')) $('#expParams').innerHTML = params.map(function (x) { return kvRow(x[0], x[1]); }).join('');

    if ($('#expBody')) {
      $('#expBody').innerHTML = EXP_ORDER.map(function (k) {
        var m = t[k] || {};
        return '<tr class="' + (k === 'E4_weighted' ? 'lv-exp-row-best' : '') + '">' +
          '<td class="mono">' + esc(EXP_NAME[k] || k) + '</td>' +
          '<td>' + esc(EXP_DESC[k] || '') + '</td>' +
          '<td class="lv-exp-table-num">' + num(m.alerts) + '</td>' +
          '<td class="lv-exp-table-num">' + num(m.tp) + '</td>' +
          '<td class="lv-exp-table-num">' + num(m.fp) + '</td>' +
          '<td class="lv-exp-table-num">' + num(m.fn) + '</td>' +
          '<td class="lv-exp-table-num">' + expFmt(m.precision, 3) + '</td>' +
          '<td class="lv-exp-table-num">' + expFmt(m.recall, 3) + '</td>' +
          '<td class="lv-exp-table-num">' + expFmt(m.f1, 3) + '</td>' +
          '<td class="lv-exp-table-num">' + expFmt(m.auc, 3) + '</td></tr>';
      }).join('');
    }

    var notes = [
      ['结果说明', esc(E.note || '')],
      ['样本量', '<b>' + num(ds.windows) + '</b> 个窗口；test 仅 <b>' + ds.split_counts.test + '</b> 个（正 ' + ds.positives_by_split.test + '）→ 指标方差大，只作演示。'],
      ['在线引擎', 'MySQL alert 目前只有规则引擎；E1–E4 是离线复算，未写回 alert 表。'],
      ['ARR', 'E4 ' + num(arr.n_fused) + ' 条 vs 最佳单引擎 ' + num(arr.n_best) + ' 条 → ARR <b>' + arrPct + '</b>；arr_ge_40pct=<b>' + arr.arr_ge_40pct + '</b>。'],
      ['复现', '<code>experiments/live_20261225/</code> → <code>40_offline_experiment.py</code> → <code>offline_result.json</code> → <code>web/assets/live-exp-result.json</code>']
    ];
    if ($('#expNotes')) $('#expNotes').innerHTML = notes.map(function (x) { return kvRow(x[0], x[1]); }).join('') +
      '<div class="lv-note">该结果把 truth 只按攻击 stage 匹配到 1 分钟窗口；normal truth 不当作正样本。分时间切分避免同窗口泄漏。</div>';
    drawExpChart();
  }


  // ---------------------------------------------------------------- 数据流水线（旧版六节点 + 粒子动画）
  var PIPE_NODE_DEFAULT = 'site';

  function pipeNodeInfo(d) {
    d = d || state.data || {};
    var k = d.kafka || {}, a = d.alerts || {}, c = d.chains || {}, g = d.groundtruth || {};
    var eng = a.by_engine || {}, sc = c.stage_counts || {};
    var stageRows = 0; STAGES.forEach(function (s) { stageRows += (sc[s] || 0); });
    var ds = (state.exp && state.exp.dataset) || {};
    var winTxt = ds.windows ? (num(ds.windows) + ' 个 · 正 ' + num(ds.positive_windows)) : '—';
    var info = {
      site: { title: '业务站点（nginx + Flask）', sub: '产生 nginx access 日志与 JSONL 登录日志', kv: [
        ['入口', '127.0.0.1:8080 → Flask :8000'], ['日志', 'access.log / login.jsonl'],
        ['靶点', '/login · /api/user/{id} · /admin'], ['当前流量', num(k.total) + ' 条（Kafka 累计）']] },
      collect: { title: '日志采集（tail_to_kafka.py）', sub: '跟随文件、按 log_type 路由到两条主题', kv: [
        ['采集器', 'tail_to_kafka.py × 2（access / login）'], ['路由', 'access → web-access ; login → web-login'],
        ['当前 offset', num(k.access) + ' / ' + num(k.login) + ' 条'], ['模式', '从文件尾跟随（默认）']] },
      kafka: { title: '消息队列（Kafka）', sub: '两条主题 · 3 partitions each', kv: [
        ['web-access', num(k.access) + ' 条'], ['web-login', num(k.login) + ' 条'],
        ['总流量', num(k.total) + ' 条（end offset 合计）'], ['消费', 'Spark Structured Streaming']] },
      spark: { title: '流式处理（Spark Structured Streaming）', sub: '事件时间窗口 + watermark + 状态恢复', kv: [
        ['入湖', '10_to_lake.py → HDFS lake/events'], ['窗口', '1min tumbling · access wm 2min / login wm 5min'],
        ['检测', '20_detect_rules.py → lake/alerts + alert-events'], ['窗口快照', winTxt]] },
      engine: { title: '双引擎判定', sub: '规则引擎与无监督模型并行（当前 rule 在线）', kv: [
        ['当前告警', num(a.total) + ' 条'], ['规则引擎', num(eng.rule || 0) + ' 条 · 6 条规则 + 登录阶段规则'],
        ['模型 / 融合', num((eng.model || 0) + (eng.fused || 0)) + ' 条'],
        ['模型版本', (d.models && d.models.length) ? (d.models.length + ' 个') : '0（21/22 模型待训练）']] },
      store: { title: '融合 · 存储（MySQL）', sub: '告警 / 攻击链 / 真值 三张核心表', kv: [
        ['alert', num(a.total) + ' 条'], ['attack_chain / chain_stage', num(c.total) + ' 条 / ' + num(stageRows) + ' 阶段'],
        ['groundtruth_event', num(g.total) + ' 条'], ['更新', 'live_chain_updater 每 15 秒']] }
    };
    return info[state.pipeNode] || info.site;
  }

  function renderNodeDetail(d) {
    var info = pipeNodeInfo(d);
    var t = $('#nodeTitle'), s = $('#nodeSubtitle'), box = $('#nodeKv');
    if (t) t.textContent = info.title;
    if (s) s.textContent = info.sub;
    if (box) box.innerHTML = info.kv.map(function (p) { return '<dt>' + esc(p[0]) + '</dt><dd>' + esc(p[1]) + '</dd>'; }).join('');
  }

  function renderPipeLog(d) {
    var box = $('#pipeLog'); if (!box) return;
    var rows = (d.recent_alerts || []).slice(0, 3);
    if (!rows.length) { box.innerHTML = '等待告警数据…'; return; }
    box.innerHTML = rows.map(function (a) {
      var sev = Number(a.severity || 2);
      var cls = sev <= 1 ? 'r' : (sev === 2 ? 'y' : 'g');
      var ev = evBrief(a.evidence); if (ev.length > 54) ev = ev.slice(0, 54) + '…';
      return '<div class="logline">' + esc(timeOnly(a.ts)) + ' ' + esc(a.src_ip) + ' <span class="hl">' + esc(a.rule_id || a.category || '') +
        '</span> <span class="' + cls + '">P' + (sev - 1) + '</span> <span class="y">' + esc(a.engine || '') + '</span> ' + esc(ev) + '</div>';
    }).join('');
  }

  function renderPipeline(d) {
    d = d || state.data || {};
    var k = d.kafka || {}, a = d.alerts || {}, c = d.chains || {}, sc = c.stage_counts || {};
    var rateRaw = null;
    if (k.rate_per_sec != null) rateRaw = Number(k.rate_per_sec);
    else if (state.trafficDelta != null) rateRaw = Number(state.trafficDelta);
    var rate = rateRaw == null ? null : Math.max(0, Math.round(rateRaw));
    var ds = (state.exp && state.exp.dataset) || {};
    var stageRows = 0; STAGES.forEach(function (s) { stageRows += (sc[s] || 0); });
    var set = function (id, n, unit) { var el = $(id); if (el) el.innerHTML = n + '<small>' + unit + '</small>'; };
    set('#nSite', rate == null ? '—' : rate, 'req/s');
    set('#nCollect', rate == null ? '—' : rate, 'line/s');
    set('#nKafka', num(k.total), '条');
    set('#nSpark', ds.windows ? num(ds.windows) : '—', '窗口');
    set('#nEngine', num(a.total), 'alert');
    set('#nStore', num(a.open), '待复核');
    if ($('#pKpiTraffic')) $('#pKpiTraffic').innerHTML = num(k.total) + '<small>条</small>';
    if ($('#pKpiTrafficD')) $('#pKpiTrafficD').textContent = 'access ' + num(k.access) + ' · login ' + num(k.login);
    if ($('#pKpiWindows')) $('#pKpiWindows').innerHTML = (ds.windows ? num(ds.windows) : '—') + '<small>窗口</small>';
    if ($('#pKpiWindowsD')) $('#pKpiWindowsD').textContent = ds.windows ? ('events ' + num(ds.events) + ' · 正 ' + num(ds.positive_windows)) : '等待实验快照';
    if ($('#pKpiAlerts')) $('#pKpiAlerts').innerHTML = num(a.total) + '<small>告警</small>';
    if ($('#pKpiAlertsD')) $('#pKpiAlertsD').textContent = num(c.total) + ' 条链 · ' + num(stageRows) + ' 阶段节点';
    renderNodeDetail(d);
    renderPipeLog(d);
    if (Flow && Flow.setRate) Flow.setRate(rate == null ? 0 : rate);
  }

  // 旧版 Flow 的实时化移植：空间布局只依赖节点矩形，数据计数来自上面的实时状态。
  var Flow = (function () {
    var svg, box, edges = [], pool = [], timer = null, enabled = true;
    var last = 0, spawnAcc = 0, rate = 4, burstUntil = 0;
    var POOL = 56;
    var COLORS = { access: '#22d3ee', login: '#a78bfa', alert: '#f87171' };

    function init() {
      box = $('.pipe-wrap'); svg = $('#pipeSvg');
      if (!box || !svg) return;
      if (window.ResizeObserver) {
        try { new ResizeObserver(function () { layout(); }).observe(box); } catch (e) {}
      }
      window.addEventListener('load', layout);
      setTimeout(layout, 60); setTimeout(layout, 600);
      start();
    }

    function layout() {
      if (!box || !svg) return;
      var nodes = $$('.pipe .node'); if (!nodes.length) return;
      var br = box.getBoundingClientRect();
      var w = br.width, h = br.height;
      if (w < 240 || h < 120) { setTimeout(layout, 220); return; }
      svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
      svg.setAttribute('width', w); svg.setAttribute('height', h);
      var boxes = nodes.map(function (n) { var r = n.getBoundingClientRect(); return { l: r.left - br.left, t: r.top - br.top, w: r.width, h: r.height }; });
      edges = [];
      for (var i = 0; i < boxes.length - 1; i++) {
        var a = boxes[i], b = boxes[i + 1];
        var x1 = a.l + a.w / 2, x2 = b.l + b.w / 2;
        var y = Math.min(a.t, b.t);
        var lift = Math.min(52, Math.max(26, Math.abs(x2 - x1) * 0.16));
        edges.push({ d: 'M' + x1 + ',' + y + ' C' + x1 + ',' + (y - lift) + ' ' + x2 + ',' + (y - lift) + ' ' + x2 + ',' + y, node: i + 1 });
      }
      var pathHtml = edges.map(function (e) {
        return '<path d="' + e.d + '" fill="none" stroke="rgba(148,163,184,.30)" stroke-width="1.6" stroke-dasharray="5 6" class="edge"/>' +
          '<path d="' + e.d + '" fill="none" stroke="rgba(34,211,238,.16)" stroke-width="7"/>';
      }).join('');
      var poolHtml = new Array(POOL).fill(0).map(function () {
        return '<circle class="flow-dot" cx="-40" cy="-40" r="3" fill="#22d3ee" opacity="0"/>';
      }).join('');
      svg.innerHTML = pathHtml + poolHtml;
      var allPaths = svg.querySelectorAll('path');
      edges.forEach(function (e, i) { e.el = allPaths[i * 2]; e.len = e.el.getTotalLength(); });
      var trailHtml = edges.map(function (e) {
        var s = '';
        for (var k = 1; k <= 5; k++) {
          var p = e.el.getPointAtLength(e.len * (k / 6));
          s += '<circle cx="' + p.x.toFixed(1) + '" cy="' + p.y.toFixed(1) + '" r="1.9" fill="#22d3ee" opacity="0.30"/>';
        }
        return s;
      }).join('');
      svg.innerHTML = pathHtml + trailHtml + poolHtml;
      allPaths = svg.querySelectorAll('path');
      edges.forEach(function (e, i) { e.el = allPaths[i * 2]; e.len = e.el.getTotalLength(); });
      pool = Array.prototype.map.call(svg.querySelectorAll('.flow-dot'), function (el) {
        return { el: el, busy: false, edge: 0, pos: 0, speed: 0, kind: 'access' };
      });
    }

    function spawn(edgeIdx, kind) {
      var e = edges[edgeIdx]; if (!e) return;
      var slot = null;
      for (var i = 0; i < pool.length; i++) { if (!pool[i].busy) { slot = pool[i]; break; } }
      if (!slot) return;
      slot.busy = true; slot.edge = edgeIdx; slot.pos = 0; slot.kind = kind;
      slot.speed = 120 + Math.random() * 90;
      slot.el.setAttribute('fill', COLORS[kind] || COLORS.access);
      slot.el.setAttribute('r', kind === 'alert' ? 4.2 : 3);
      slot.el.setAttribute('opacity', '1');
      var p0 = e.el.getPointAtLength(0);
      slot.el.setAttribute('cx', p0.x.toFixed(1)); slot.el.setAttribute('cy', p0.y.toFixed(1));
    }

    function frame() {
      var ts = performance.now();
      if (!last) last = ts;
      var dt = Math.min(80, ts - last) / 1000;
      last = ts;
      if (enabled) {
        var boosting = ts < burstUntil;
        var gap = boosting ? 55 : Math.max(130, 640 - rate * 40);
        spawnAcc += dt * 1000;
        if (spawnAcc > gap) {
          spawnAcc = 0;
          spawn(0, Math.random() < 0.12 ? 'alert' : (Math.random() < 0.22 ? 'login' : 'access'));
          if (boosting) spawn(0, Math.random() < 0.3 ? 'alert' : 'access');
        }
      }
      for (var i = 0; i < pool.length; i++) {
        var d = pool[i]; if (!d.busy) continue;
        var e = edges[d.edge]; if (!e) { d.busy = false; d.el.setAttribute('opacity', '0'); continue; }
        d.pos += d.speed * dt;
        if (d.pos >= e.len) {
          d.busy = false; d.el.setAttribute('opacity', '0');
          pulseNode(e.node, d.kind);
          (function (edge, kind) { if (edge + 1 < edges.length) setTimeout(function () { spawn(edge + 1, kind); }, 60); })(d.edge, d.kind);
          continue;
        }
        var p = e.el.getPointAtLength(d.pos);
        d.el.setAttribute('cx', p.x.toFixed(1)); d.el.setAttribute('cy', p.y.toFixed(1));
      }
    }

    function pulseNode(idx, kind) {
      var nodes = $$('.pipe .node'); var n = nodes[idx]; if (!n) return;
      var cls = kind === 'alert' ? 'alert-pulse' : 'pulse';
      n.classList.remove('pulse', 'alert-pulse'); void n.offsetWidth; n.classList.add(cls);
      setTimeout(function () { n.classList.remove(cls); }, 800);
    }

    function start() { if (!timer) timer = setInterval(frame, 33); }
    function stop() { if (timer) { clearInterval(timer); timer = null; } }

    return {
      init: init, layout: layout, start: start, stop: stop,
      setEnabled: function (v) { enabled = v; if (v) start(); },
      setRate: function (r) { rate = Math.max(0, Math.min(20, r)); },
      burst: function (sec) { burstUntil = performance.now() + (sec || 1) * 1000; }
    };
  })();

  // ---------------------------------------------------------------- 实验对比
  var EXP_ORDER = ['E0_rule', 'E1_ocsvm', 'E2_iforest', 'E3_union', 'E4_weighted'];
  var EXP_NAME = { E0_rule: 'E0 规则', E1_ocsvm: 'E1 OCSVM', E2_iforest: 'E2 IForest', E3_union: 'E3 并集', E4_weighted: 'E4 加权' };
  var EXP_DESC = { E0_rule: '规则阈值（当前在线引擎）', E1_ocsvm: 'OCSVM 单模型', E2_iforest: 'IsolationForest 单模型', E3_union: '规则 OR 模型', E4_weighted: 'w1·c_rule + (1−w1)·s_model' };

  function expFmt(v, d) { return (v == null || isNaN(Number(v))) ? '—' : Number(v).toFixed(d == null ? 3 : d); }

  function loadExp() {
    fetch('assets/live-exp-result.json', { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (j) { state.exp = j; renderExp(); if (state.data) renderPipeline(state.data); })
      .catch(function (err) { var s = $('#expSub'); if (s) s.textContent = '实验对比结果未加载：' + ((err && err.message) || err); });
  }

  function drawExpChart() {
    var E = state.exp; if (!E || !window.LDChart) return;
    var el = $('#expChart'); if (!el) return;
    var m = state.expMetric || 'f1';
    var t = (E.results && E.results.test) || {};
    var labels = EXP_ORDER.map(function (k) { return EXP_NAME[k] || k; });
    var data = EXP_ORDER.map(function (k) { var mm = t[k] || {}; return mm[m] == null ? 0 : Number(mm[m]); });
    var p = pal();
    var color = m === 'alerts' ? p.red : (m === 'f1' ? p.green : p.cyan);
    var nameMap = { f1: 'F1', precision: '精确率', recall: '召回率', alerts: '告警量' };
    window.LDChart.grouped(el, { groups: labels, series: [{ name: nameMap[m] || m, data: data, color: color }], height: 245, showValue: true });
    var ds = E.dataset || {};
    var sub = $('#expChartSub');
    if (sub) sub.textContent = 'test · ' + ds.split_counts.test + ' 窗口 / ' + ds.positives_by_split.test + ' 正样本 · ' + (nameMap[m] || m);
  }

  function renderExp() {
    var E = state.exp; if (!E) return;
    var ds = E.dataset || {}, t = (E.results && E.results.test) || {};
    var e4 = t.E4_weighted || {}, e0 = t.E0_rule || {}, arr = E.arr || {}, win = E.fusion || {};
    var best = E.best_single_by_validation_f1 || '', bn = t[best] || {};
    var sub = $('#expSub');
    if (sub) sub.innerHTML = '数据：本轮 lake events <b>' + num(ds.events) + '</b> 条（access ' + num(ds.access) + ' / login ' + num(ds.login) + '）→ <b>' + num(ds.windows) + '</b> 个 1 分钟窗口、<b>' + num(ds.positive_windows) + '</b> 个正样本；时间切分 train <b>' + ds.split_counts.train + '</b> / val <b>' + ds.split_counts.val + '</b> / test <b>' + ds.split_counts.test + '</b>。<br>' + esc(E.note || '') + ' 小样本复算，不能当作论文最终结论。';
    if ($('#expBadgeValue')) $('#expBadgeValue').textContent = expFmt(e4.f1, 3);
    if ($('#expBest')) $('#expBest').textContent = EXP_NAME[best] || best || '—';
    if ($('#expBestD')) $('#expBestD').textContent = 'test F1 ' + expFmt(bn.f1, 3) + ' · 告警 ' + num(bn.alerts);
    if ($('#expF1')) $('#expF1').textContent = expFmt(e4.f1, 3);
    if ($('#expF1D')) $('#expF1D').textContent = 'P ' + expFmt(e4.precision, 3) + ' · R ' + expFmt(e4.recall, 3);
    if ($('#expAlerts')) $('#expAlerts').textContent = num(arr.n_fused) + ' / ' + num(arr.n_best);
    if ($('#expAlertsD')) $('#expAlertsD').textContent = 'E0 规则 ' + num(e0.alerts) + ' → E4 ' + num(e4.alerts) + ' 条';
    var arrPct = ((Number(arr.arr || 0)) * 100).toFixed(1) + '%';
    if ($('#expArr')) $('#expArr').textContent = arrPct;
    if ($('#expArrD')) $('#expArrD').textContent = arr.arr_ge_40pct ? '达到 ≥40% 目标' : '未达 40% · 小样本';

    var th = E.thresholds || {};
    var params = [
      ['数据', 'lake events <b>' + num(ds.events) + '</b>（access ' + num(ds.access) + ' / login ' + num(ds.login) + '）· <b>' + num(ds.windows) + '</b> 窗口 / 正 ' + num(ds.positive_windows)],
      ['切分', 'train <b>' + ds.split_counts.train + '</b> / val <b>' + ds.split_counts.val + '</b> / test <b>' + ds.split_counts.test + '</b> · 正 ' + ds.positives_by_split.train + '/' + ds.positives_by_split.val + '/' + ds.positives_by_split.test],
      ['阈值', 'ocsvm <b>' + expFmt(th.ocsvm, 2) + '</b> · iforest <b>' + expFmt(th.iforest, 2) + '</b> · union <b>' + expFmt(th.union_model, 2) + '</b> · fused <b>' + expFmt(th.fused_tau, 2) + '</b>'],
      ['融合', 'w1 <b>' + win.w1 + '</b> · w2 <b>' + win.w2 + '</b> · tau <b>' + win.tau + '</b> · c_rule <b>' + win.c_rule + '</b>'],
      ['最佳单引擎', '<b>' + esc(EXP_NAME[best] || best) + '</b> · test F1 <b>' + expFmt(bn.f1, 3) + '</b> · 告警 <b>' + num(bn.alerts) + '</b>']
    ];
    if ($('#expParams')) $('#expParams').innerHTML = params.map(function (x) { return kvRow(x[0], x[1]); }).join('');

    if ($('#expBody')) {
      $('#expBody').innerHTML = EXP_ORDER.map(function (k) {
        var m = t[k] || {};
        return '<tr class="' + (k === 'E4_weighted' ? 'lv-exp-row-best' : '') + '">' +
          '<td class="mono">' + esc(EXP_NAME[k] || k) + '</td>' +
          '<td>' + esc(EXP_DESC[k] || '') + '</td>' +
          '<td class="lv-exp-table-num">' + num(m.alerts) + '</td>' +
          '<td class="lv-exp-table-num">' + num(m.tp) + '</td>' +
          '<td class="lv-exp-table-num">' + num(m.fp) + '</td>' +
          '<td class="lv-exp-table-num">' + num(m.fn) + '</td>' +
          '<td class="lv-exp-table-num">' + expFmt(m.precision, 3) + '</td>' +
          '<td class="lv-exp-table-num">' + expFmt(m.recall, 3) + '</td>' +
          '<td class="lv-exp-table-num">' + expFmt(m.f1, 3) + '</td>' +
          '<td class="lv-exp-table-num">' + expFmt(m.auc, 3) + '</td></tr>';
      }).join('');
    }

    var notes = [
      ['结果说明', esc(E.note || '')],
      ['样本量', '<b>' + num(ds.windows) + '</b> 个窗口；test 仅 <b>' + ds.split_counts.test + '</b> 个（正 ' + ds.positives_by_split.test + '）→ 指标方差大，只作演示。'],
      ['在线引擎', 'MySQL alert 目前只有规则引擎；E1–E4 是离线复算，未写回 alert 表。'],
      ['ARR', 'E4 ' + num(arr.n_fused) + ' 条 vs 最佳单引擎 ' + num(arr.n_best) + ' 条 → ARR <b>' + arrPct + '</b>；arr_ge_40pct=<b>' + arr.arr_ge_40pct + '</b>。'],
      ['复现', '<code>experiments/live_20261225/</code> → <code>40_offline_experiment.py</code> → <code>offline_result.json</code> → <code>web/assets/live-exp-result.json</code>']
    ];
    if ($('#expNotes')) $('#expNotes').innerHTML = notes.map(function (x) { return kvRow(x[0], x[1]); }).join('') +
      '<div class="lv-note">该结果把 truth 只按攻击 stage 匹配到 1 分钟窗口；normal truth 不当作正样本。分时间切分避免同窗口泄漏。</div>';
    drawExpChart();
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
    renderExp();
    $('#pageSub').textContent = VIEW_SUB[state.view];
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
        document.documentElement.removeAttribute('data-live-error');
        setLive(true);
        renderAll(d);
      })
      .catch(function (err) {
        clearTimeout(timer); state.loading = false; state.lastError = String(err && err.message || err);
        document.documentElement.setAttribute('data-live-error', state.lastError);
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
    $('#pageSub').textContent = VIEW_SUB[name];
    if (state.data) setTimeout(function () { drawCharts(state.data); }, 40);
    if (name === 'geo') setTimeout(function () { applyGeoView(); updateGeoScale(); }, 60);
    if (name === 'exp') setTimeout(drawExpChart, 60);
    if (name === 'pipeline') setTimeout(function () { Flow.layout(); }, 80);
    var curView = document.querySelector('.view.active'); if (curView) curView.scrollTop = 0;
    document.title = 'LogDet · ' + VIEW_TITLE[name];
    try { history.replaceState(null, '', location.pathname + location.search + '#' + name); } catch (e) {}
  }

  // ---------------------------------------------------------------- 脉冲 1 秒（真实本机攻击流量）
  function _burstNote(html, cls) {
    var el = $('#burstNote'); if (!el) return;
    el.innerHTML = html;
    el.className = 'lv-burst-note' + (cls ? ' ' + cls : '');
  }
  function _pollBurst(id) {
    var tries = 0;
    return new Promise(function (resolve, reject) {
      function tick() {
        tries++;
        fetch('/api/live/burst/status?id=' + encodeURIComponent(id), { cache: 'no-store' })
          .then(function (r) { return r.json(); })
          .then(function (d) {
            var j = d && d.job;
            if (!j) { reject(new Error('脉冲状态不存在')); return; }
            if (j.state === 'done') { resolve(j); return; }
            if (j.state === 'error') { reject(new Error(j.error || '脉冲失败')); return; }
            if (tries > 30) { reject(new Error('脉冲超时')); return; }
            setTimeout(tick, 250);
          }).catch(reject);
      }
      tick();
    });
  }
  function startBurst(btn) {
    if (state.bursting) return;
    state.bursting = true;
    document.documentElement.setAttribute('data-burst-state', 'running');
    Flow.burst(1.5);
    var b = btn || $('#btnBurst');
    if (b) { b.disabled = true; b.textContent = '脉冲中…'; }
    _burstNote('正在向本机靶站（127.0.0.1:8080）发送约 1 秒混合攻击脉冲…', 'running');
    var burstPromise = fetch('/api/live/burst', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ seconds: 1.0 }) })
      .then(function (r) { return r.json().then(function (j) { return { code: r.status, j: j }; }); })
      .then(function (res) {
        if (!res.j || !res.j.ok) {
          if (res.code === 409 && res.j && res.j.job && res.j.job.id) return _pollBurst(res.j.job.id);
          throw new Error((res.j && res.j.error) || ('HTTP ' + res.code));
        }
        return _pollBurst(res.j.job.id);
      })
      .then(function (job) {
        state.bursting = false;
        document.documentElement.setAttribute('data-burst-state', 'done');
        document.documentElement.setAttribute('data-burst-sent', String(job.sent || 0));
        _burstNote('脉冲完成：发出 <b>' + num(job.sent) + '</b> 个混合攻击请求（' + num(job.source_count) + ' 个演练源 · ' + fixed((job.elapsed_ms || 0) / 1000, 2) + 's · 错误 ' + num(job.errors) + '）→ 经 nginx/Flask 日志写入 Kafka。总流量与 req/s 会在 1–2 秒内冲高后回落，告警约 2–5 分钟后出现。', 'done');
        setTimeout(load, 250); setTimeout(load, 1000); setTimeout(load, 2100);
      })
      .catch(function (err) {
        state.bursting = false;
        document.documentElement.setAttribute('data-burst-state', 'error');
        _burstNote('脉冲未触发：' + esc(String((err && err.message) || err)) + '。请确认 8765 由新版 live_web_server.py 启动（旧 python -m http.server 没有脉冲接口）。', 'error');
      })
      .then(function () {
        if (b) { b.disabled = false; b.textContent = '脉冲 1 秒'; }
      });
    state.burstPromise = burstPromise;
    return burstPromise;
  }

  function bind() {
    var sideFoot = document.querySelector('.side-foot');
    if (sideFoot) {
      ['overview', 'pipeline', 'alerts', 'chains', 'geo', 'dataset', 'exp'].forEach(function (k) {
        var n = document.querySelector('.nav-item[data-view="' + k + '"]');
        if (n) sideFoot.parentNode.insertBefore(n, sideFoot);
      });
    }
    $$('.nav-item[data-view]').forEach(function (n) {
      n.addEventListener('click', function () { switchView(n.getAttribute('data-view')); });
    });
    $('#btnRefresh').addEventListener('click', load);
    $$('.pipe .node').forEach(function (n) {
      n.addEventListener('click', function () {
        state.pipeNode = n.getAttribute('data-node');
        $$('.pipe .node').forEach(function (x) { x.classList.toggle('sel', x === n); });
        renderNodeDetail(state.data);
      });
    });
    var selPipeNode = document.querySelector('.pipe .node[data-node="site"]'); if (selPipeNode) selPipeNode.classList.add('sel');
    if ($('#swFlow')) $('#swFlow').addEventListener('click', function () {
      state.flowOn = !state.flowOn;
      $('#swFlow').classList.toggle('on', state.flowOn);
      Flow.setEnabled(state.flowOn);
    });
    if ($('#btnBurst')) $('#btnBurst').addEventListener('click', function () { startBurst(this); });
    if ($('#btnAuto')) $('#btnAuto').addEventListener('click', function () {
      state.auto = !state.auto;
      $('#btnAuto').textContent = state.auto ? '自动刷新' : '已暂停';
      $('#btnAuto').style.color = state.auto ? '' : 'var(--amber)';
    });
    $$('[data-exp-metric]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.expMetric = btn.getAttribute('data-exp-metric');
        $$('[data-exp-metric]').forEach(function (b) { b.classList.toggle('on', b === btn); });
        drawExpChart();
      });
    });
    $('#btnFull').addEventListener('click', function () {
      if (!document.fullscreenElement) {
        if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen();
      } else if (document.exitFullscreen) document.exitFullscreen();
    });
    document.addEventListener('fullscreenchange', function () { $('#btnFull').textContent = document.fullscreenElement ? '退出全屏' : '全屏'; });
    document.addEventListener('ldtheme', function () { if (state.data) drawCharts(state.data); });
    if ($('#alertSearch')) $('#alertSearch').addEventListener('input', function () { if (state.data) renderAlerts(state.data); });
    if ($('#sevFilter')) $('#sevFilter').addEventListener('change', function () { if (state.data) renderAlerts(state.data); });
    if ($('#catFilter')) $('#catFilter').addEventListener('change', function () { state.alertCat = this.value === 'all' ? null : this.value; if (state.data) renderAlerts(state.data); });
    if ($('#btnAlertClear')) $('#btnAlertClear').addEventListener('click', function () {
      state.alertRule = null; state.alertCat = null;
      if ($('#alertSearch')) $('#alertSearch').value = '';
      if ($('#sevFilter')) $('#sevFilter').value = 'all';
      if ($('#catFilter')) $('#catFilter').value = 'all';
      if (state.data) renderAlerts(state.data);
    });
    if ($('#view-alerts')) {
      $('#view-alerts').addEventListener('click', function (e) {
        var el = e.target && e.target.closest ? e.target.closest('[data-alert-rule],[data-alert-cat],[data-alert-src]') : null;
        if (!el || !state.data) return;
        var r = el.getAttribute('data-alert-rule'), c = el.getAttribute('data-alert-cat'), s = el.getAttribute('data-alert-src');
        if (r != null) {
          state.alertRule = state.alertRule === r ? null : r;
          state.alertCat = null;
          if ($('#alertSearch')) $('#alertSearch').value = '';
          if ($('#sevFilter')) $('#sevFilter').value = 'all';
        } else if (c != null) {
          state.alertCat = state.alertCat === c ? null : c;
          state.alertRule = null;
          if ($('#alertSearch')) $('#alertSearch').value = '';
          if ($('#sevFilter')) $('#sevFilter').value = 'all';
        } else if (s != null) {
          state.alertRule = null; state.alertCat = null;
          if ($('#alertSearch')) $('#alertSearch').value = s;
          if ($('#sevFilter')) $('#sevFilter').value = 'all';
        }
        if ($('#catFilter')) $('#catFilter').value = state.alertCat || 'all';
        renderAlerts(state.data);
      });
      $('#view-alerts').addEventListener('keydown', function (e) {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        var el = e.target && e.target.closest ? e.target.closest('[data-alert-rule],[data-alert-cat],[data-alert-src]') : null;
        if (el) { e.preventDefault(); el.click(); }
      });
    }
    document.addEventListener('visibilitychange', function () { if (!document.hidden) load(); });
    window.addEventListener('hashchange', function () { var n = location.hash.replace('#', ''); if (n && VIEW_TITLE[n]) switchView(n); });
    document.addEventListener('keydown', function (e) {
      if (e.target && /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
      var navs = $$('.nav-item[data-view]');
      var idx = parseInt(e.key, 10) - 1;
      if (idx >= 0 && idx < navs.length) { switchView(navs[idx].getAttribute('data-view')); return; }
      if (e.key === 'r' || e.key === 'R') load();
      if (e.key === 'f' || e.key === 'F') $('#btnFull').click();
    });
    var start = location.hash.replace('#', '');
    if (start && VIEW_TITLE[start]) switchView(start);
    setInterval(function () {
      var d = new Date();
      var pad = function (x) { return String(x).padStart(2, '0'); };
      $('#clock').textContent = pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
    }, 1000);
    setInterval(function () { if (!document.hidden && state.auto) load(); }, 1000);
    window.addEventListener('resize', function () {
      if (state.data) setTimeout(function () { drawCharts(state.data); }, 160);
      if (state.view === 'pipeline') setTimeout(function () { Flow.layout(); }, 160);
    });
    function _pickGeo(e) {
      var el = e.target && e.target.closest ? e.target.closest('[data-geo-ip]') : null;
      if (!el) return;
      state.geoSelected = el.getAttribute('data-geo-ip');
      _clearGeoHover();
      if (state.data) {
        applyGeoSelection(); renderGeoDetail(state.data);
        var dc = document.querySelector('#geoDetailCard');
        if (dc && dc.scrollIntoView) dc.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }
    if ($('#geoMap')) $('#geoMap').addEventListener('click', _pickGeo);
    if ($('#geoSources')) { $('#geoSources').addEventListener('click', _pickGeo); $('#geoSources').addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') _pickGeo(e); }); }
    if ($('#geoDetail')) $('#geoDetail').addEventListener('click', function (e) {
      var b = e.target && e.target.closest ? e.target.closest('[data-geo-action]') : null;
      if (!b || !state.data) return;
      if (b.getAttribute('data-geo-action') === 'back') { var vg = $('#view-geo'); if (vg) vg.scrollTop = 0; return; }
      if ($('#alertSearch')) $('#alertSearch').value = state.geoSelected || '';
      if ($('#sevFilter')) $('#sevFilter').value = 'all';
      renderAlerts(state.data);
      switchView('alerts');
    });
    if ($('#chainList')) $('#chainList').addEventListener('click', function (e) {
      var el = e.target && e.target.closest ? e.target.closest('.chain-item') : null;
      if (!el || !state.data) return;
      state.selChain = el.getAttribute('data-id');
      renderChainList(state.data);
      var c = _chainByUid(state.data, state.selChain);
      if (c) renderChainTimeline(c, true);
    });
    if ($('#btnReplay')) $('#btnReplay').addEventListener('click', function () {
      if (!state.data) return;
      var c = _chainByUid(state.data, state.selChain);
      if (c) renderChainTimeline(c, true);
    });
    if ($('#chainGeo')) $('#chainGeo').addEventListener('click', function (e) {
      var b = e.target && e.target.closest ? e.target.closest('#btnGeoLink') : null;
      if (!b || !state.data) return;
      var c = _chainByUid(state.data, state.selChain); if (!c) return;
      var g = _chainGeoItem(c.src_ip); if (!g) return;
      state.geoSelected = c.src_ip;
      renderGeo(state.data);
      switchView('geo');
    });
    bindGeoControls();
    Flow.init();
    load();
    loadExp();
    if (PARAMS.get('selftest')) runLiveSelfTest();
  }

  function _selftestWait(ms) { return new Promise(function (res) { setTimeout(res, ms); }); }

  async function runLiveSelfTest() {
    var out = [];
    function chk(name, ok, detail) { out.push((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' :: ' + detail : '')); }
    for (var w = 0; w < 40 && !(state.data && state.exp); w++) await _selftestWait(200);
    chk('KPI 数据加载', !!(state.data && state.data.alerts && state.data.kafka), state.data ? ('alerts=' + state.data.alerts.total + ' kafka=' + state.data.kafka.total) : 'no data');
    chk('总流量显示', $('#tTotal') && $('#tTotal').textContent.indexOf('—') < 0, $('#tTotal') ? $('#tTotal').textContent : '');
    chk('副标题无更新时间', $('#pageSub') && $('#pageSub').textContent.indexOf('更新') < 0, $('#pageSub') ? $('#pageSub').textContent : '');
    var tieA = _sortCats([{ key: 'auth', n: 5 }, { key: 'brute', n: 5 }]).map(function (x) { return x.key; }).join(',');
    var tieB = _sortCats([{ key: 'brute', n: 5 }, { key: 'auth', n: 5 }]).map(function (x) { return x.key; }).join(',');
    chk('饼图并列顺序稳定', tieA === tieB && tieA === 'brute,auth', tieA + ' / ' + tieB);
    chk('实验对比数据', !!state.exp && $('#expBody') && $('#expBody').querySelectorAll('tr').length === 5, $('#expBody') ? $('#expBody').querySelectorAll('tr').length + ' rows' : '');
    var navOrder = Array.prototype.map.call(document.querySelectorAll('.nav-item[data-view]'), function (x) { return x.getAttribute('data-view'); }).join(',');
    chk('侧栏顺序', navOrder === 'overview,pipeline,alerts,chains,geo,dataset,exp', navOrder);
    var bodyText = document.body.innerText || '';
    var forbiddenA = String.fromCharCode(0x771f, 0x5b9e, 0x6570, 0x636e);
    var forbiddenB = String.fromCharCode(0x975e, 0x6a21, 0x62df);
    chk('无禁用字样', bodyText.indexOf(forbiddenA) < 0 && bodyText.indexOf(forbiddenB) < 0);

    var geoNav = document.querySelector('.nav-item[data-view="geo"]');
    if (geoNav) geoNav.click();
    await _selftestWait(300);
    var svg = document.querySelector('#geoMap svg');
    var vb0 = svg ? svg.getAttribute('viewBox') : '';
    var z0 = $('#geoZoomVal') ? $('#geoZoomVal').textContent : '';
    if ($('#geoZoomIn')) $('#geoZoomIn').click();
    await _selftestWait(120);
    var z1 = $('#geoZoomVal') ? $('#geoZoomVal').textContent : '';
    chk('缩放按钮', !!svg && z1 !== z0 && svg.getAttribute('viewBox') !== vb0, z0 + ' -> ' + z1);
    if (svg) svg.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, clientX: 600, clientY: 350, bubbles: true, cancelable: true }));
    await _selftestWait(120);
    var z2 = $('#geoZoomVal') ? $('#geoZoomVal').textContent : '';
    chk('滚轮缩放', z2 !== z1, z1 + ' -> ' + z2);
    var vb2 = svg ? svg.getAttribute('viewBox') : '';
    if (svg) {
      svg.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 11, button: 0, clientX: 600, clientY: 350, bubbles: true, cancelable: true }));
      svg.dispatchEvent(new PointerEvent('pointermove', { pointerId: 11, clientX: 630, clientY: 380, bubbles: true, cancelable: true }));
      svg.dispatchEvent(new PointerEvent('pointerup', { pointerId: 11, button: 0, clientX: 630, clientY: 380, bubbles: true, cancelable: true }));
    }
    await _selftestWait(120);
    chk('拖拽平移', !!svg && svg.getAttribute('viewBox') !== vb2, svg ? svg.getAttribute('viewBox') : '');
    if ($('#geoReset')) $('#geoReset').click();
    await _selftestWait(80);
    chk('重置 1×', $('#geoZoomVal') && $('#geoZoomVal').textContent === '1.0×', $('#geoZoomVal') ? $('#geoZoomVal').textContent : '');
    if ($('#geoLocate')) $('#geoLocate').click();
    await _selftestWait(120);
    chk('定位本机 IP', $('#geoZoomVal') && parseFloat($('#geoZoomVal').textContent) > 1, $('#geoZoomVal') ? $('#geoZoomVal').textContent : '');
    chk('比例尺文本', $('#geoScaleTxt') && $('#geoScaleTxt').textContent.indexOf('km') >= 0, $('#geoScaleTxt') ? $('#geoScaleTxt').textContent : '');

    var Wg = window.LDWorldMap; var oob = 0;
    ((state.data && state.data.geo && state.data.geo.items) || []).forEach(function (it) {
      var pp = Wg.project(it.lon, it.lat);
      if (pp[0] < 0 || pp[0] > Wg.width || pp[1] < 0 || pp[1] > Wg.height) oob++;
    });
    chk('全图覆盖无出界', oob === 0, 'oob=' + oob);
    chk('默认路线详情', $('#geoDetail') && $('#geoDetail').textContent.indexOf('GeoIP 归属') >= 0, $('#geoDetailSub') ? $('#geoDetailSub').textContent : '');
    var zsel = null; ((state.data && state.data.geo && state.data.geo.items) || []).forEach(function (x) { if (x.ip === state.geoSelected) zsel = x; });
    var zc = zsel ? (GEO_COUNTRY_ZH[zsel.country] || '') : '', zcity = zsel ? (GEO_CITY_ZH[zsel.city] || '') : '';
    chk('路线详情中文地名', !!zsel && !!zc && $('#geoDetail').textContent.indexOf(zc) >= 0 && (!zcity || $('#geoDetail').textContent.indexOf(zcity) >= 0), zsel ? (zsel.country + ' ' + zc + ' / ' + zsel.city + ' ' + zcity) : '');
    var hpath = document.querySelector('#geoPaths .lv-geo-hit');
    if (hpath) {
      var hlen = hpath.getTotalLength(), hpt = hpath.getPointAtLength(hlen * 0.5), hm = hpath.getScreenCTM();
      var hx = hpt.x * hm.a + hpt.y * hm.c + hm.e, hy = hpt.x * hm.b + hpt.y * hm.d + hm.f;
      hpath.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: hx, clientY: hy }));
      await _selftestWait(120);
      var htip = $('#geoTip');
      chk('路线悬停提示', !!htip && htip.style.display !== 'none' && htip.textContent.indexOf(hpath.getAttribute('data-geo-ip')) >= 0 && htip.textContent.indexOf('点击查看') >= 0, htip ? htip.textContent.replace(/\s+/g, ' ').slice(0, 80) : '');
      chk('路线悬停高亮', document.querySelectorAll('#geoMap .lv-geo-arc.hover').length === 1, 'hover=' + document.querySelectorAll('#geoMap .lv-geo-arc.hover').length);
      document.querySelector('#geoMap').dispatchEvent(new MouseEvent('mouseleave', { bubbles: false }));
      await _selftestWait(80);
      chk('悬停离开隐藏', !$('#geoTip') || $('#geoTip').style.display === 'none', $('#geoTip') ? $('#geoTip').style.display : '');
    }
    var srcs = document.querySelectorAll('#geoSources [data-geo-ip]'); var other = null;
    for (var si = 0; si < srcs.length; si++) if (srcs[si].getAttribute('data-geo-ip') !== state.geoSelected) { other = srcs[si]; break; }
    if (other) other.click();
    await _selftestWait(200);
    chk('点击切换路线', !!other && state.geoSelected === other.getAttribute('data-geo-ip') && $('#geoDetail').textContent.indexOf(state.geoSelected) >= 0, state.geoSelected);
    chk('选中路线高亮', document.querySelectorAll('#geoMap .lv-geo-arc.sel').length === 1, 'sel=' + document.querySelectorAll('#geoMap .lv-geo-arc.sel').length);
    var fbtn = $('#geoDetail [data-geo-action="filter"]');
    if (fbtn) fbtn.click();
    await _selftestWait(150);
    chk('详情可跳告警筛选', document.querySelector('#view-alerts.active') && $('#alertSearch').value === state.geoSelected, $('#alertSearch') ? $('#alertSearch').value : '');

    var kAll = parseInt(String(($('#alertKAll') || {}).textContent || '').replace(/,/g, ''), 10) || 0;
    chk('告警计数卡', kAll > 0 && kAll === Number(state.data.alerts.total) && $('#alertKShown') && $('#alertKShown').textContent.indexOf('—') < 0, 'total=' + kAll + ' shown=' + ($('#alertKShown') ? $('#alertKShown').textContent : ''));
    chk('规则次数列表', document.querySelectorAll('#alertRuleCounts .lv-ac-row').length >= 2 && document.querySelectorAll('#alertCatCounts .lv-ac-row').length >= 1 && document.querySelectorAll('#alertSourceCounts .lv-ac-row').length >= 1, 'rules=' + document.querySelectorAll('#alertRuleCounts .lv-ac-row').length + ' cats=' + document.querySelectorAll('#alertCatCounts .lv-ac-row').length + ' srcs=' + document.querySelectorAll('#alertSourceCounts .lv-ac-row').length);
    if ($('#btnAlertClear')) $('#btnAlertClear').click();
    await _selftestWait(120);
    var rowAll = document.querySelectorAll('#alertsBody tr').length;
    chk('清除筛选 / 列表全量', rowAll === (state.data.recent_alerts || []).length && String($('#alertKShown').textContent).replace(/,/g, '') === String(rowAll), 'rows=' + rowAll + ' kshown=' + ($('#alertKShown') ? $('#alertKShown').textContent : ''));
    var firstRule = document.querySelector('#alertRuleCounts [data-alert-rule]');
    if (firstRule) firstRule.click();
    await _selftestWait(120);
    var rr = $('#alertRuleCounts .lv-ac-row.on');
    chk('规则点击筛选', !!firstRule && !!state.alertRule && !!rr && document.querySelectorAll('#alertsBody tr').length <= rowAll && $('#alertActiveFilters').textContent.indexOf(state.alertRule) >= 0, state.alertRule || '');
    if ($('#btnAlertClear')) $('#btnAlertClear').click();
    await _selftestWait(120);

    var pipeNav = document.querySelector('.nav-item[data-view="pipeline"]');
    if (pipeNav) pipeNav.click();
    await _selftestWait(500);
    var pa = document.querySelectorAll('#pipeSvg path');
    chk('流水线弧线', pa.length >= 8, 'paths=' + pa.length);
    chk('流水线粒子池', document.querySelectorAll('#pipeSvg .flow-dot').length >= 56, 'dots=' + document.querySelectorAll('#pipeSvg .flow-dot').length);
    chk('流水线节点指标', $('#nKafka') && parseInt($('#nKafka').textContent.replace(/,/g, ''), 10) > 0, $('#nKafka') ? $('#nKafka').textContent : '');
    var knode = document.querySelector('.pipe .node[data-node="kafka"]');
    if (knode) knode.click();
    await _selftestWait(100);
    chk('节点点击详情', $('#nodeTitle') && $('#nodeTitle').textContent.indexOf('消息队列') >= 0 && $('#nodeKv').textContent.indexOf('web-access') >= 0, $('#nodeTitle') ? $('#nodeTitle').textContent : '');
    var swf = $('#swFlow'); var wasOn = swf && swf.classList.contains('on');
    if (swf) swf.click();
    chk('动画开关', swf && swf.classList.contains('on') !== wasOn);
    if (swf) swf.click();
    if ($('#btnBurst')) $('#btnBurst').click();
    chk('脉冲按钮', $('#btnBurst') && $('#btnBurst').textContent.indexOf('脉冲中') >= 0, $('#btnBurst') ? $('#btnBurst').textContent : '');
    if (state.burstPromise) { try { await state.burstPromise; } catch (e) {} }
    await _selftestWait(100);
    chk('脉冲接口（真实流量）', document.documentElement.getAttribute('data-burst-state') === 'done' && parseInt(document.documentElement.getAttribute('data-burst-sent') || '0', 10) > 0, 'state=' + document.documentElement.getAttribute('data-burst-state') + ' sent=' + document.documentElement.getAttribute('data-burst-sent'));

    var chainNav = document.querySelector('.nav-item[data-view="chains"]');
    if (chainNav) chainNav.click();
    await _selftestWait(250);
    chk('链列表', document.querySelectorAll('#chainList .chain-item').length > 0, 'items=' + document.querySelectorAll('#chainList .chain-item').length);
    chk('链时间线 4 阶段', document.querySelectorAll('#chainTimeline .stage').length === 4, 'stages=' + document.querySelectorAll('#chainTimeline .stage').length);
    var vcEl = $('#view-chains');
    var chSc = Array.prototype.filter.call(document.querySelectorAll('#view-chains *'), function (el) { var cc = getComputedStyle(el); return /(auto|scroll)/.test(cc.overflowY) && el.scrollHeight > el.clientHeight + 2; });
    var chWide = window.innerWidth >= 1100;
    chk('链视图单滚动', !!vcEl && getComputedStyle(vcEl).overflowY === 'hidden' && getComputedStyle($('#chainList')).overflowY === 'visible' && (!chWide || (vcEl.scrollHeight <= vcEl.clientHeight + 1 && chSc.length === 1)), 'scrollables=' + chSc.length + ' view=' + (vcEl ? vcEl.scrollHeight + '/' + vcEl.clientHeight : '?') + ' w=' + window.innerWidth);
    var c8 = null;
    document.querySelectorAll('#chainList .chain-item').forEach(function (el) { if (!c8 && el.textContent.indexOf('8.8.8.8') >= 0) c8 = el; });
    if (c8) c8.click();
    await _selftestWait(250);
    chk('点选链 + 地理条', !!c8 && $('#chainTitle').textContent.indexOf('8.8.8.8') >= 0 && $('#chainGeo').textContent.indexOf('km') >= 0 && !!document.querySelector('#btnGeoLink'), $('#chainTitle') ? $('#chainTitle').textContent : '');
    if ($('#btnReplay')) $('#btnReplay').click();
    await _selftestWait(120);
    chk('回放按钮', typeof $('#btnReplay') === 'object' && document.querySelectorAll('#chainTimeline .stage').length === 4);
    var glb = $('#btnGeoLink');
    if (glb) glb.click();
    await _selftestWait(200);
    chk('链地理条可跳地图', document.querySelector('#view-geo.active') && state.geoSelected === '8.8.8.8', state.geoSelected || '');
    if (chainNav) chainNav.click();
    await _selftestWait(200);
    var mci = null;
    document.querySelectorAll('#chainList .chain-item').forEach(function (el) { if (!mci && el.textContent.indexOf('5.9.0.1') >= 0) mci = el; });
    if (mci) mci.click();
    await _selftestWait(250);
    chk('缺失阶段占位', document.querySelectorAll('#chainTimeline .stage.miss').length >= 2, 'miss=' + document.querySelectorAll('#chainTimeline .stage.miss').length);

    var expNav = document.querySelector('.nav-item[data-view="exp"]');
    if (expNav) expNav.click();
    await _selftestWait(200);
    var sub0 = $('#expChartSub') ? $('#expChartSub').textContent : '';
    var chip = document.querySelector('[data-exp-metric="alerts"]');
    if (chip) chip.click();
    await _selftestWait(120);
    chk('实验指标切换', !!chip && chip.classList.contains('on') && $('#expChartSub') && $('#expChartSub').textContent !== sub0, $('#expChartSub') ? $('#expChartSub').textContent : '');
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '3', bubbles: true }));
    await _selftestWait(150);
    chk('数字快捷键切视图', !!document.querySelector('#view-alerts.active'));
    if ($('#btnAuto')) $('#btnAuto').click();
    chk('自动刷新开关', $('#btnAuto') && $('#btnAuto').textContent === '已暂停', $('#btnAuto') ? $('#btnAuto').textContent : '');
    if ($('#btnAuto')) $('#btnAuto').click();

    var pre = document.createElement('pre');
    pre.id = 'selftest-out'; pre.style.display = 'none'; pre.textContent = out.join('\n');
    document.body.appendChild(pre);
    var fails = out.filter(function (x) { return x.indexOf('FAIL') === 0; }).length;
    document.documentElement.setAttribute('data-selftest', fails ? 'FAIL' : 'PASS');
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { renderDataset(); bind(); });
  else { renderDataset(); bind(); }
})();
