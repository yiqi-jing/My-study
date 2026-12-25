/* LogDet 演示台 —— 交互层
 * 依赖：sim.js（数据与检测引擎）、charts.js（SVG 图表）
 * 结构：state -> render* -> 交互绑定 -> 定时器（实时流 / 聚合刷新）
 */
(function () {
  'use strict';

  const S = window.LDSim;
  const C = window.LDChart;
  const $ = s => document.querySelector(s);
  const $$ = s => Array.prototype.slice.call(document.querySelectorAll(s));
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const pad = n => String(n).padStart(2, '0');
  const hhmmss = ts => { const d = new Date(ts); return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()); };
  const hhmm = ts => { const d = new Date(ts); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
  const ymd = ts => { const d = new Date(ts); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  const nf = C.nf;

  /* ------------------------------------------------------------ 状态 */
  const state = {
    view: 'overview',
    sim: null,
    derived: [],
    chains: [],
    stats: null,
    now: 0,
    playing: true,
    speed: 1,
    toggles: { dedup: true, suppress: true },
    filters: { sev: new Set([1, 2, 3]), cat: new Set(['scan', 'brute', 'auth', 'inject', 'unauth']), q: '' },
    selAlert: null,
    selChain: null,
    geoScope: 'chains',
    geoSel: null,
    geoModel: null,
    geoView: { k: 1, x: 0, y: 0 },
    cicMode: 'group',
    selNode: 'site',
    reviews: new Map(),
    flowOn: true,
    recentTs: [],
    alertTimestamps: [],
    rt: { lag: [], batch: [], state: [] },
    tickCount: 0
  };

  // 主题调色板：每次渲染现取，切换主题后重绘即生效
  const T = () => (window.LDTheme && window.LDTheme.palette()) || {
    cyan: '#22d3ee', violet: '#a78bfa', amber: '#fbbf24', red: '#f87171',
    green: '#34d399', blue: '#60a5fa', orange: '#fb923c'
  };
  const CAT_COLOR = {
    get scan() { return T().cyan; },
    get brute() { return T().amber; },
    get auth() { return T().red; },
    get inject() { return T().violet; },
    get unauth() { return T().orange; }
  };
  const SEV_LABEL = { 1: 'P0', 2: 'P1', 3: 'P2', 4: 'P3' };
  const SEV_CLASS = { 1: 'p0', 2: 'p1', 3: 'p2', 4: 'p3' };
  const VIEW_TITLE = {
    overview: ['态势总览', '规则 + 模型双引擎 · 会话级攻击链重建'],
    pipeline: ['数据流水线', '采集 → Kafka → Spark 流处理 → 双引擎 → 存储'],
    alerts: ['告警中心', '去重 · 分级 · 抑制，直达可复核量级'],
    chain: ['攻击链溯源', '把离散告警串成可读的攻击过程'],
    geo: ['溯源地图', '攻击来源 → 防护目标 · 离线世界地图'],
    cic: ['CIC 数据基准', 'CICIDS2017 · 全量 2,830,743 行'],
    exp: ['实验对比', '五组配置 · 收敛率与召回约束']
  };

  /* ------------------------------------------------------------ 启动 */
  function boot() {
    const now = Date.now();
    state.sim = S.buildDay(now);
    state.now = now;
    state.derived = S.derive(state.sim.engine.raw, state.toggles);
    state.chains = S.chainsFromAlerts(state.derived);
    state.stats = S.statsOf(state.derived);

    bindNav();
    bindTop();
    bindAlerts();
    bindChains();
    bindGeo();
    bindCic();
    bindPipeline();
    bindExp();
    bindDrawer();

    renderOverview();
    renderPipelineStatic();
    renderExp();
    switchView('overview', true);

    // 支持 #alerts / #chain 等深链接（截图与答辩演示时直接跳转）
    const hashView = (location.hash || '').replace('#', '');
    if (VIEW_TITLE[hashView]) switchView(hashView, true);
    window.addEventListener('hashchange', () => {
      const v = (location.hash || '').replace('#', '');
      if (VIEW_TITLE[v]) switchView(v);
    });

    setInterval(tick, 650);
    setInterval(refreshAgg, 3000);
    setInterval(updateClock, 1000);
    updateClock();

    Flow.init();
    toast('ok', '演示数据已就绪', '已回放 ' + nf(state.sim.events.length) + ' 条事件，' + state.stats.raw + ' 条原始告警');
    document.body.dataset.ready = '1';

    // 主题切换后按当前视图重绘（图表颜色是渲染时现取的）
    document.addEventListener('ldtheme', () => {
      if (state.view === 'overview') renderOverview();
      else if (state.view === 'alerts') renderAlerts();
      else if (state.view === 'chain') { renderChainList(); const c = state.chains.find(x => x.id === state.selChain); if (c) renderTimeline(c, false); }
      else if (state.view === 'geo') renderGeoView();
      else if (state.view === 'cic') renderCicView();
      else if (state.view === 'exp') renderExp();
      else if (state.view === 'pipeline') renderPipelineRuntime();
    });

    if (/[?&]selftest=1/.test(location.search)) setTimeout(selfTest, 500);
  }

  /* ------------------------------------------------------------ 顶层 */
  function bindNav() {
    $$('.nav-item').forEach(el => {
      el.addEventListener('click', () => switchView(el.dataset.view));
    });
  }

  function switchView(v, silent) {
    if (!VIEW_TITLE[v]) return;
    state.view = v;
    $$('.nav-item').forEach(el => el.classList.toggle('active', el.dataset.view === v));
    $$('.view').forEach(el => el.classList.toggle('active', el.id === 'view-' + v));
    $('#pageTitle').textContent = VIEW_TITLE[v][0];
    $('#pageSub').textContent = VIEW_TITLE[v][1];
    const originPill = $('#dataOriginPill');
    if (originPill) {
      const originTxt = $('#dataOriginTxt');
      const dot = originPill.querySelector('i');
      if (v === 'cic') {
        originTxt.textContent = '真实数据';
        dot.className = 'dot';
        originPill.title = '当前视图读取 03_数据/CICIDS2017 的 8 个官方 CSV 全量聚合快照（assets/cicids-data.js），不是模拟数据';
      } else {
        originTxt.textContent = 'DEMO · 模拟数据';
        dot.className = 'dot warn';
        originPill.title = '本页为交互原型：数据由前端引擎按同一套规则与字段模拟，未连接真实 Spark 集群';
      }
    }
    if (v === 'overview') renderOverview();
    if (v === 'alerts') renderAlerts();
    if (v === 'chain') renderChains();
    if (v === 'geo') renderGeoView();
    if (v === 'cic') renderCicView();
    if (v === 'exp') renderExp();
    if (v === 'pipeline') { Flow.layout(); renderNodeDetail(); }
    if (!silent) closeDrawer();
  }

  function bindTop() {
    $('#btnPlay').addEventListener('click', () => {
      state.playing = !state.playing;
      $('#btnPlayTxt').textContent = state.playing ? '暂停' : '继续';
      toast(state.playing ? 'ok' : 'warn', state.playing ? '实时流已恢复' : '实时流已暂停',
        state.playing ? '开始接收新事件' : '当前告警与图表冻结');
    });
    $('#btnAttack').addEventListener('click', injectAttack);
    document.addEventListener('keydown', e => {
      if (e.target.tagName === 'INPUT') return;
      if (e.key >= '1' && e.key <= '7') switchView(['overview', 'pipeline', 'alerts', 'chain', 'geo', 'cic', 'exp'][+e.key - 1]);
      if (e.code === 'Space') { e.preventDefault(); $('#btnPlay').click(); }
      if (e.key === 'Escape') closeDrawer();
    });
  }

  /* ------------------------------------------------------ 实时 tick */
  function tick() {
    if (!state.playing) return;
    state.tickCount++;

    // 每 tick 推进 1s（乘速度），生成 1~3 条正常事件
    state.now += 1000 * state.speed;
    const n = 1 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) {
      const ev = liveNormalEvent(state.now + Math.floor(Math.random() * 900));
      state.sim.events.push(ev);
      state.sim.engine.feed(ev);
      state.recentTs.push(Date.now());
    }
    // 2% 概率出现一次小型扫描（真实环境里这类噪声源源不断）
    if (Math.random() < 0.02) {
      const ip = '10.0.66.' + (30 + Math.floor(Math.random() * 50));
      const t0 = state.now;
      for (let i = 0; i < 6; i++) {
        const p = S.SCAN_PATHS[Math.floor(Math.random() * S.SCAN_PATHS.length)];
        const ev = S.makeEvent({
          ts: t0 + i * 900, ip, ua: S.UA_BAD.scan, path: p,
          template: S.normalizePath(p), status: 404, bytes: 180
        });
        state.sim.events.push(ev);
        state.sim.engine.feed(ev);
      }
    }

    const cut = Date.now() - 6000;
    if (state.recentTs.length > 400) state.recentTs = state.recentTs.filter(t => t > cut);
    if (state.alertTimestamps.length > 800) state.alertTimestamps = state.alertTimestamps.filter(t => t > cut);

    renderFeed();
    updateClock();
    updateTopBadges();
    updateNodeMetrics();
    if (state.view === 'pipeline') renderPipeLog();
    Flow.setRate(currentRate());
  }

  function liveNormalEvent(ts) {
    const r = Math.random;
    const ip = '10.0.12.' + (11 + Math.floor(r() * 50));
    const roll = r();
    let path = '/product/' + (1 + Math.floor(r() * 50)), status = 200;
    if (roll < 0.3) path = '/search?q=' + ['shoes', 'book', 'case', 'sale'][Math.floor(r() * 4)];
    else if (roll < 0.5) { path = '/static/app.js'; status = 304; }
    else if (roll < 0.62) path = '/';
    else if (roll < 0.74) path = '/api/user/' + (1 + Math.floor(r() * 3));
    else if (roll < 0.9) { path = '/favicon.ico'; status = 304; }
    else { path = '/nope/' + (1 + Math.floor(r() * 9)); status = 404; }
    return S.makeEvent({
      ts: ts, ip: ip, ua: S.UA_NORMAL[Math.floor(r() * S.UA_NORMAL.length)],
      path: path, template: S.normalizePath(path), status: status,
      bytes: status === 304 ? 0 : 300 + Math.floor(r() * 2900),
      rt: +(0.005 + r() * 0.08).toFixed(3)
    });
  }

  function currentRate() {
    const cut = Date.now() - 5000;
    return state.recentTs.filter(t => t > cut).length / 5;
  }

  /* ------------------------------------------------------ 聚合刷新 */
  function refreshAgg() {
    const before = state.stats ? state.stats.final : 0;
    state.derived = S.derive(state.sim.engine.raw, state.toggles);
    state.stats = S.statsOf(state.derived);
    state.chains = S.chainsFromAlerts(state.derived);
    state.sim.hourly = S.hourlyOf(state.sim.events, state.derived, state.sim.t0, state.now);
    updateTopBadges();

    // 运行时指标采样（演示用：数值围绕真实吞吐浮动）
    const rt = state.rt;
    rt.lag.push(Math.max(0, Math.round(currentRate() / 8) + (Math.random() < 0.3 ? 1 : 0)));
    rt.batch.push(900 + Math.round(Math.random() * 520));
    rt.state.push(42 + Math.round(Math.random() * 9));
    ['lag', 'batch', 'state'].forEach(k => { if (rt[k].length > 40) rt[k].shift(); });

    if (state.view === 'overview') {
      renderKpis();
      renderTrend();
      renderDonut();
      renderStageBars();
      renderTopIp();
    }
    if (state.view === 'alerts') {
      renderAlertRows(true);
      renderFunnel();
    }
    if (state.view === 'chain') {
      renderChainList();
      if (state.selChain) {
        const c = state.chains.find(x => x.id === state.selChain);
        if (c) renderTimeline(c, false); else renderTimelineEmpty();
      }
    }
    if (state.view === 'geo') renderGeoView();
    if (state.view === 'pipeline') {
      updateNodeMetrics();
      renderPipeLog();
      renderPipelineRuntime();
    }
    if (state.stats.final > before) {
      state.alertTimestamps.push(Date.now());
    }
  }

  function updateTopBadges() {
    $('#navAlertCount').textContent = state.stats.final;
    $('#navChainCount').textContent = state.chains.length;
    const geoBadge = $('#navGeoCount');
    if (geoBadge && window.LDGeo) {
      const cs = new Set(state.chains.map(c => window.LDGeo.originOf(c.ip).country));
      geoBadge.textContent = cs.size;
    }
    $('#stKafka').textContent = currentRate().toFixed(1);
    const lag = 0.2 + Math.random() * 0.6;
    $('#stLag').textContent = lag.toFixed(1) + 's';
  }

  function updateClock() {
    const d = new Date(state.now);
    $('#clock').textContent = pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  }

  /* ============================================================ 概览 */
  function renderOverview() {
    renderKpis();
    renderTrend();
    renderDonut();
    renderFeed();
    renderStageBars();
    renderTopIp();
  }

  function renderKpis() {
    const st = state.stats;
    const events = state.sim.events.length;
    $('#kpiEvents').innerHTML = nf(events) + '<small>条</small>';
    $('#kpiRaw').innerHTML = nf(st.raw) + '<small>条</small>';
    $('#kpiFinal').innerHTML = nf(st.final) + '<small>条</small>';
    $('#kpiArr').innerHTML = (st.arr * 100).toFixed(1) + '<small>%</small>';
    $('#kpiEventsD').textContent = '较昨日 +' + (3 + Math.floor(Math.random() * 4)) + '%';
    $('#kpiRawD').textContent = Math.round(st.raw * 0.62) + ' 条来自模型引擎';
    $('#kpiFinalD').textContent = '已合并 ' + st.merged + ' · 抑制 ' + st.suppressed;
    $('#kpiArrD').textContent = '召回下降 ≤ 2pp';

    const h = state.sim.hourly;
    C.spark($('#spkEvents'), { data: h.map(x => x.events), color: T().cyan });
    C.spark($('#spkRaw'), { data: h.map(x => x.raw), color: T().red });
    C.spark($('#spkFinal'), { data: h.map(x => x.fin), color: T().green });
    C.spark($('#spkArr'), {
      data: h.map(x => x.raw ? 1 - x.fin / x.raw : 0), color: T().violet
    });
  }

  function renderTrend() {
    const h = state.sim.hourly;
    C.line($('#chartTrend'), {
      labels: h.map(x => x.label + ':00'),
      series: [
        { name: '原始告警', color: T().red, data: h.map(x => x.raw) },
        { name: '收敛后', color: T().green, data: h.map(x => x.fin) }
      ],
      height: 236
    });
  }

  function renderDonut() {
    const st = state.stats;
    const cats = ['scan', 'brute', 'auth', 'inject', 'unauth'];
    const items = cats.map(c => ({ label: S.CAT[c], value: st.byCat[c] || 0, color: CAT_COLOR[c] }))
      .filter(x => x.value > 0);
    if (!items.length) items.push({ label: '暂无', value: 1, color: T().slate });
    const total = items.reduce((a, b) => a + b.value, 0);
    C.donut($('#chartCat'), { items: items, size: 172, center: { value: String(st.final), label: '待复核' } });
    $('#catLegend').innerHTML = items.map(it => `
      <div class="row-flex" style="justify-content:space-between;padding:5px 0;border-bottom:1px dashed rgba(148,163,184,.1)">
        <span style="font-size:11.5px;color:#cbd5e1"><i style="display:inline-block;width:7px;height:7px;border-radius:2px;background:${it.color};margin-right:6px"></i>${esc(it.label)}</span>
        <span class="mono" style="font-size:11px;color:#8b9bb4">${it.value}<span class="dim"> / ${Math.round(it.value / total * 100)}%</span></span>
      </div>`).join('');
  }

  function renderFeed() {
    const evs = state.sim.events;
    const last = evs.slice(-14).reverse();
    $('#feedOv').innerHTML = last.map((e, i) => {
      const st = e.status >= 500 ? 'bad' : e.status >= 400 ? 'warn' : 'ok';
      return `<div class="feed-row ${i === 0 ? 'new' : ''}">
        <span class="t">${hhmmss(e.ts)}</span>
        <span class="ip">${esc(e.ip)}</span>
        <span class="path">${esc(e.path)}</span>
        <span class="st ${st}">${e.status}</span>
        <span class="tp ${e.chainId ? 'attack' : ''}">${e.type === 'login' ? 'LOGIN' : (e.chainId ? 'ATK' : 'HTTP')}</span>
      </div>`;
    }).join('');
    $('#feedRate').textContent = currentRate().toFixed(1) + ' evt/s';
    // 每次都回到顶部：事件流要保持"最新在最上面"，重绘后浏览器会保留旧的滚动位置
    const fbox = $('#feedOv').parentElement;
    if (fbox) fbox.scrollTop = 0;
  }

  function renderStageBars() {
    const counts = { RECON: 0, BRUTE: 0, AUTH: 0, EXPLOIT: 0 };
    state.chains.forEach(c => c.stages.forEach(s => { if (counts[s.stage] != null) counts[s.stage]++; }));
    C.hbars($('#hbStage'), {
      items: [
        { label: '侦察扫描', value: counts.RECON, color: T().cyan },
        { label: '口令爆破', value: counts.BRUTE, color: T().amber },
        { label: '账户失陷', value: counts.AUTH, color: T().red },
        { label: '漏洞利用', value: counts.EXPLOIT, color: T().violet }
      ],
      max: Math.max(1, counts.RECON, counts.BRUTE, counts.AUTH, counts.EXPLOIT)
    });
  }

  function renderTopIp() {
    const m = new Map();
    state.derived.forEach(a => {
      if (a.status === 'suppressed') return;
      m.set(a.ip, (m.get(a.ip) || 0) + 1);
    });
    const arr = Array.from(m.entries()).sort((a, b) => b[1] - a[1]).slice(0, 6);
    const max = arr.length ? arr[0][1] : 1;
    C.hbars($('#hbIp'), {
      items: arr.map(([ip, v], i) => ({
        label: ip,
        value: v,
        color: T().sequence[i % T().sequence.length]
      })), max: max
    });
  }

  /* ========================================================== 流水线 */
  const NODE_INFO = {
    site: {
      title: '业务站点（nginx + Flask）',
      sub: '产生 nginx combined 访问日志与 JSONL 登录日志',
      kv: [
        ['入口', '127.0.0.1:8080 → :8000'],
        ['日志格式', 'combined + rt='],
        ['会话', 'cookie sid，TTL 30min'],
        ['靶点', '/login · /admin · /api/user/{id}']
      ]
    },
    collect: {
      title: '日志采集（Filebeat / tailer）',
      sub: '跟随文件、按 log_type 路由到两条主题',
      kv: [
        ['采集器', 'filebeat 8.15 / tail_to_kafka.py'],
        ['输出', 'JSON 信封 + gzip'],
        ['路由', 'access → web-access'],
        ['', 'login → web-login']
      ]
    },
    kafka: {
      title: '消息队列（Kafka 3.9 · KRaft）',
      sub: '双 listener，容器内外都能连',
      kv: [
        ['web-access', '3 partitions · 72h'],
        ['web-login', '3 partitions · 72h'],
        ['消费组', 'spark-logdet'],
        ['语义', 'at-least-once + 幂等 upsert']
      ]
    },
    spark: {
      title: '流式处理（Spark Structured Streaming）',
      sub: '事件时间窗口 + watermark + 状态恢复',
      kv: [
        ['窗口', '1 min 滑动聚合'],
        ['Watermark', '2 min（容忍乱序）'],
        ['触发', 'processingTime = 10s'],
        ['Checkpoint', 'data/checkpoint/detect']
      ]
    },
    engine: {
      title: '双引擎判定',
      sub: '规则引擎与无监督模型并行打分，再按置信度融合',
      kv: [
        ['规则', '7 条（扫描/爆破/注入/越权）'],
        ['模型', 'iforest-v3（τ=0.72）'],
        ['融合', '加权 + 分级降级'],
        ['输出', 'alert（含证据 JSON）']
      ]
    },
    store: {
      title: '融合 · 抑制 · 存储',
      sub: '去重、父子折叠、重复衰减后落库',
      kv: [
        ['表', 'alert / attack_chain / kpi_daily'],
        ['去重', '同源同规则 10 min'],
        ['抑制', '白名单 · 折叠 · 衰减'],
        ['视图', '时间线 / 会话 / IP 画像']
      ]
    }
  };

  function renderPipelineStatic() {
    renderNodeDetail();
    renderPipeLog();
    renderPipelineRuntime();
  }

  function renderPipelineRuntime() {
    const rt = state.rt;
    const lastOf = a => (a.length ? a[a.length - 1] : 0);
    const lag = lastOf(rt.lag), batch = lastOf(rt.batch), sz = lastOf(rt.state);
    $('#' + 'rtLag').innerHTML = lag + '<small>条</small>';
    $('#' + 'rtBatch').innerHTML = batch + '<small>ms</small>';
    $('#' + 'rtState').innerHTML = sz + '<small>MB</small>';
    $('#' + 'rtLagD').textContent = lag === 0 ? '消费追平' : '滞后 ' + lag + ' 条';
    $('#' + 'rtBatchD').textContent = '预算 10s · 用时 ' + (batch / 1000).toFixed(2) + 's';
    $('#' + 'rtStateD').textContent = '1min 窗口 × 1.2 万 IP';
    C.spark($('#' + 'spkLag'), { data: rt.lag.length > 1 ? rt.lag : [0, 0], color: T().cyan });
    C.spark($('#' + 'spkBatch'), { data: rt.batch.length > 1 ? rt.batch : [0, 0], color: T().violet });
    C.spark($('#' + 'spkState'), { data: rt.state.length > 1 ? rt.state : [0, 0], color: T().green });
  }

  function bindPipeline() {
    $$('.node').forEach(n => n.addEventListener('click', () => {
      state.selNode = n.dataset.node;
      $$('.node').forEach(x => x.classList.toggle('sel', x === n));
      renderNodeDetail();
    }));
    $('#swFlow').addEventListener('click', () => {
      state.flowOn = !state.flowOn;
      $('#swFlow').classList.toggle('on', state.flowOn);
      Flow.setEnabled(state.flowOn);
    });
    $('#btnBurst').addEventListener('click', () => {
      Flow.burst(30);
      toast('info', '已加压 1 秒', '模拟瞬时流量突增，观察节点计数与队列压力');
    });
    window.addEventListener('resize', () => { if (state.view === 'pipeline') Flow.layout(); });
  }

  function renderNodeDetail() {
    const info = NODE_INFO[state.selNode] || NODE_INFO.site;
    $('#nodeTitle').textContent = info.title;
    $('#nodeSubtitle').textContent = info.sub;
    $('#nodeKv').innerHTML = info.kv.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('');
    updateNodeMetrics();
  }

  function updateNodeMetrics() {
    const rate = currentRate();
    const st = state.stats;
    const set = (id, v, u) => { const el = $(id); if (el) el.innerHTML = v + (u ? '<small>' + u + '</small>' : ''); };
    set('#nSite', rate.toFixed(0), 'req/s');
    set('#nCollect', rate.toFixed(0), 'line/s');
    set('#nKafka', (state.derived.length % 3), 'lag');
    set('#nSpark', rate.toFixed(0), 'evt/s');
    set('#nEngine', st.raw, 'alert');
    set('#nStore', st.final, '待复核');
  }

  function renderPipeLog() {
    const evs = state.sim.events.slice(-3).reverse();
    const html = evs.map(e => {
      const d = new Date(e.ts);
      const stamp = pad(d.getMonth() + 1) + '/' + pad(d.getDate()) + ' ' + hhmmss(e.ts);
      if (e.type === 'login') {
        const st = e.status === 200 ? 'g' : 'r';
        return `<div class="logline">${stamp} {"ip":"${esc(e.ip)}","event":"${esc(e.eventType)}","user":"${esc(e.user)}","status":<span class="${st}">${e.status}</span>}</div>`;
      }
      const st = e.status >= 400 ? 'r' : 'g';
      return `<div class="logline">${stamp} ${esc(e.ip)} "GET ${esc(e.path)}" <span class="${st}">${e.status}</span> rt=${e.rt}</div>`;
    }).join('');
    $('#pipeLog').innerHTML = html || '等待数据…';
  }

  /* ========================================================= 告警中心 */
  function bindAlerts() {
    $$('#view-alerts .chip[data-sev]').forEach(ch => ch.addEventListener('click', () => {
      const v = +ch.dataset.sev;
      if (state.filters.sev.has(v)) { state.filters.sev.delete(v); ch.classList.remove('on'); }
      else { state.filters.sev.add(v); ch.classList.add('on'); }
      renderAlertRows();
    }));
    $$('#view-alerts .chip[data-cat]').forEach(ch => ch.addEventListener('click', () => {
      const v = ch.dataset.cat;
      if (state.filters.cat.has(v)) { state.filters.cat.delete(v); ch.classList.remove('on'); }
      else { state.filters.cat.add(v); ch.classList.add('on'); }
      renderAlertRows();
    }));
    $('#swDedup').addEventListener('click', () => {
      state.toggles.dedup = !state.toggles.dedup;
      $('#swDedup').classList.toggle('on', state.toggles.dedup);
      refreshAgg(); renderAlertRows(); renderFunnel();
      toast('info', state.toggles.dedup ? '已开启窗口去重' : '已关闭窗口去重',
        state.toggles.dedup ? '同源同规则 10 分钟内合并为一条' : '每条命中都单独呈现');
    });
    $('#swSupp').addEventListener('click', () => {
      state.toggles.suppress = !state.toggles.suppress;
      $('#swSupp').classList.toggle('on', state.toggles.suppress);
      refreshAgg(); renderAlertRows(); renderFunnel();
      toast('info', state.toggles.suppress ? '已开启分级抑制' : '已关闭分级抑制',
        state.toggles.suppress ? '白名单 / 父子折叠 / 重复衰减生效' : '抑制项全部放开（观察告警洪水）');
    });
    let t = null;
    $('#searchIp').addEventListener('input', e => {
      clearTimeout(t);
      t = setTimeout(() => { state.filters.q = e.target.value.trim().toLowerCase(); renderAlertRows(); }, 160);
    });
  }

  function filteredAlerts() {
    const f = state.filters;
    return state.derived.filter(a => {
      if (a.status === 'merged' && !state.toggles.dedup) return true;
      if (!f.sev.has(a.severity)) return false;
      if (!f.cat.has(a.category)) return false;
      if (f.q && !(a.ip + ' ' + a.ruleId + ' ' + a.ruleName + ' ' + a.path).toLowerCase().includes(f.q)) return false;
      return true;
    }).sort((a, b) => b.ts - a.ts);
  }

  function renderAlerts() {
    renderAlertRows();
    renderFunnel();
  }

  function renderAlertRows(keepScroll) {
    const box = $('.alert-list');
    const top = keepScroll && box ? box.scrollTop : 0;
    const rows = filteredAlerts();
    const cap = rows.slice(0, 300);
    const tbody = $('#alertRows');
    tbody.innerHTML = cap.map(a => {
      const sev = SEV_CLASS[a.severity];
      let statusTxt = a.status === 'open' ? '待复核'
        : a.status === 'merged' ? '已合并' : '已抑制';
      const rv = state.reviews.get(a.id);
      if (rv) statusTxt = rv === 'confirmed' ? '已确认' : '误报';
      const statusCls = a.status === 'open' || rv ? (rv === 'false_positive' ? 'st-supp' : '') : a.status === 'merged' ? 'st-merged' : 'st-supp';
      return `<tr data-id="${a.id}" class="${state.selAlert === a.id ? 'sel' : ''}">
        <td class="c-time">${hhmmss(a.ts)}</td>
        <td><span class="badge ${sev}">${SEV_LABEL[a.severity]}</span></td>
        <td class="c-ip">${esc(a.ip)}</td>
        <td><span style="color:${CAT_COLOR[a.category]}">${esc(S.CAT[a.category] || a.category)}</span></td>
        <td class="c-hit"><span class="badge ${a.engine}">${a.engine === 'rule' ? '规则' : '模型'}</span>
            <span class="mono-s" style="color:#8b9bb4;margin-left:4px">${esc(a.ruleId)}</span></td>
        <td class="c-path" title="${esc(a.path)}">${esc(evidenceSummary(a))}</td>
        <td class="c-num">${a.count > 1 ? '×' + a.count : '—'}</td>
        <td class="${statusCls}" style="font-size:11px">${statusTxt}</td>
      </tr>`;
    }).join('');
    $('#alertEmpty').classList.toggle('hide', cap.length > 0);
    if (rows.length > 300) {
      $('#fHint').textContent = '共 ' + rows.length + ' 条，仅显示最近 300 条';
    } else {
      $('#fHint').textContent = '点击任意行查看证据链';
    }
    $$('#alertRows tr').forEach(tr => tr.addEventListener('click', () => {
      const a = state.derived.find(x => x.id === tr.dataset.id);
      if (a) openAlert(a);
    }));
    if (keepScroll && box) box.scrollTop = top;
  }

  function evidenceSummary(a) {
    const e = a.evidence || {};
    if (a.engine === 'model') return 'score ' + (e.score || 0).toFixed(2) + ' · ' + (e.reasons || []).join('/');
    if (e.n404) return '60s 内 404 × ' + e.n404;
    if (e.uniq) return '路径熵 ' + e.entropy + ' · ' + e.uniq + ' 模板';
    if (e.fails) return '登录失败 × ' + e.fails;
    if (e.sample) return String(e.sample).slice(0, 44);
    if (e.requested) return '越权 ' + e.requested;
    return a.path;
  }

  function renderFunnel() {
    const st = state.stats;
    $('#fRaw').textContent = st.raw;
    $('#fDedup').textContent = st.raw - st.merged;
    $('#fFinal').textContent = st.final;
    $('#fArr').textContent = '收敛 ' + (st.arr * 100).toFixed(1) + '%';
  }

  /* =========================================================== 抽屉 */
  function bindDrawer() {
    $('#drawerClose').addEventListener('click', closeDrawer);
    $('#btnConfirm').addEventListener('click', () => markAlert('confirmed'));
    $('#btnFp').addEventListener('click', () => markAlert('false_positive'));
    $('#btnFocus').addEventListener('click', () => {
      if (!state.selAlert) return;
      const a = state.derived.find(x => x.id === state.selAlert);
      const c = a && a.chainId && state.chains.find(x => x.id === a.chainId);
      if (c) { state.selChain = c.id; switchView('chain'); renderTimeline(c, true); }
      else toast('warn', '该告警未关联攻击链', '可能属于孤立噪声，或链尚未闭合');
    });
  }

  function openAlert(a) {
    state.selAlert = a.id;
    $$('#alertRows tr').forEach(tr => tr.classList.toggle('sel', tr.dataset.id === a.id));
    const e = a.evidence || {};
    $('#drawerTitle').textContent = (S.CAT[a.category] || a.category) + ' · ' + a.ruleName;
    $('#drawerSub').textContent = a.ruleId + ' · ' + a.ip + ' · ' + hhmmss(a.ts) + ' · ' + (a.status === 'open' ? '待复核' : a.status === 'merged' ? '已合并' : '已抑制');

    const kv = [
      ['告警 ID', a.id], ['源 IP', a.ip], ['级别', SEV_LABEL[a.severity]], ['引擎', a.engine === 'rule' ? '规则引擎' : '模型（iforest-v3）'],
      ['阶段', a.stage ? S.STAGE_NAME[a.stage] : '—'], ['路径', a.path], ['置信度', a.confidence != null ? a.confidence : (0.6 + (a.severity === 1 ? 0.3 : 0.1)).toFixed(2)],
      ['去重键', a.dedupKey], ['合并条数', a.count], ['链 ID', a.chainId || '—']
    ];
    const evKeys = Object.keys(e);
    const bars = evKeys.filter(k => typeof e[k] === 'number').map(k => {
      const v = e[k];
      const max = k === 'entropy' ? 6 : Math.max(v, 10);
      return `<div class="hb-row"><span class="hb-label">${esc(k)}</span>
        <span class="hb-track"><span class="hb-fill" style="width:${Math.min(100, v / max * 100)}%;background:"></span></span>
        <span class="hb-val">${v}</span></div>`;
    }).join('');

    const logLines = buildEvidenceLog(a);

    $('#drawerBody').innerHTML = `
      <div class="sect">
        <h4>基本信息</h4>
        <dl class="kv">${kv.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
      </div>
      ${bars ? `<div class="sect"><h4>窗口指标（触发时刻）</h4>${bars}</div>` : ''}
      <div class="sect">
        <h4>证据日志</h4>
        <div class="logbox">${logLines}</div>
      </div>
      <div class="sect">
        <h4>抑制判定</h4>
        <div class="note">${a.status === 'open'
          ? '未被去重或抑制命中，进入人工复核队列。'
          : a.status === 'merged'
            ? '与同源同规则告警在 10 分钟窗口内重复，已折叠进父告警，仍保留原始记录。'
            : '命中「' + esc(a.suppressReason || '抑制策略') + '」，不进入复核队列，但可回溯。'}</div>
      </div>`;
    $('#drawer').classList.add('open');
  }

  function buildEvidenceLog(a) {
    const d = new Date(a.ts);
    const stamp = pad(d.getDate()) + '/' + ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()] + '/' + d.getFullYear() + ':' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()) + ' +0800';
    const lines = [];
    lines.push(`<span class="hl"># 触发告警 ${esc(a.ruleId)} 的窗口内样本</span>`);
    lines.push(`${esc(a.ip)} - - [${stamp}] "GET ${esc(a.path)} HTTP/1.1" <span class="r">${a.status || 404}</span> 153 "-" "${esc(String(a.ua || 'dirsearch/0.4.3').slice(0, 46))}" rt=0.012`);
    if (a.engine === 'model') {
      lines.push(`<span class="y"># model iforest-v3 score=${(a.evidence && a.evidence.score || 0).toFixed(3)} threshold=0.720</span>`);
      lines.push(`<span class="y"># reasons: ${esc((a.evidence && a.evidence.reasons || []).join(', '))}</span>`);
    }
    if (a.category === 'brute' || a.category === 'auth') {
      lines.push(`${esc(a.ip)} - - [${stamp}] "POST /login HTTP/1.1" <span class="r">401</span> 58 "-" "Mozilla/4.0 (compatible; MSIE 6.0)" rt=0.021`);
      lines.push(`<span class="hl"># login.jsonl: {"event":"login_failed","user":"admin","ip":"${esc(a.ip)}"}</span>`);
    }
    if (a.category === 'unauth') {
      lines.push(`${esc(a.ip)} - - [${stamp}] "GET /api/user/3 HTTP/1.1" <span class="g">200</span> 210 "-" "Chrome/126" rt=0.018`);
      lines.push(`<span class="hl"># login.jsonl: {"event":"idor_attempt","user":"alice","requested_uid":3}</span>`);
    }
    lines.push(`<span class="hl"># 去重键 ${esc(a.dedupKey)} · 窗口内合并 ${a.count} 条</span>`);
    return lines.join('\n');
  }

  function markAlert(verdict) {
    if (!state.selAlert) return;
    const a = state.derived.find(x => x.id === state.selAlert);
    if (!a) return;
    state.reviews.set(a.id, verdict);
    const t = verdict === 'confirmed' ? ['ok', '已标记确认', '该告警进入处置流程'] : ['warn', '已标记误报', '样本将用于阈值与模型迭代'];
    toast(t[0], t[1], t[2]);
    closeDrawer();
    renderAlertRows();
  }

  function closeDrawer() { $('#drawer').classList.remove('open'); }

  /* ========================================================== 攻击链 */
  function bindChains() {
    $('#btnReplay').addEventListener('click', () => {
      const c = state.chains.find(x => x.id === state.selChain);
      if (!c) { toast('warn', '先选择一条攻击链', '左侧列表里点击任意一条'); return; }
      renderTimeline(c, true);
    });
    $('#chainGeo').addEventListener('click', e => {
      if (!e.target.closest || !e.target.closest('#btnGeoLink')) return;
      const c = state.chains.find(x => x.id === state.selChain);
      if (!c) return;
      state.geoScope = 'chains';
      state.geoSel = c.ip;
      switchView('geo');
    });
  }

  function renderChains() {
    renderChainList();
    const c = state.chains.find(x => x.id === state.selChain) || state.chains[0];
    if (c) { state.selChain = c.id; renderTimeline(c, false); } else renderTimelineEmpty();
    const broken = state.chains.filter(x => x.broken).length;
    $('#chainBroken').textContent = broken;
    $('#chainTotal').textContent = state.chains.length;
    $('#chainRate').textContent = state.chains.length ? Math.round(broken / state.chains.length * 100) + '% 断链' : '0%';
    $('#chainStat').textContent = state.chains.length + ' 条 · 断链 ' + broken;
  }

  function renderChainList() {
    const box = $('#chainList');
    const scroll = box.scrollTop;
    $('#chainList').innerHTML = state.chains.map(c => {
      const bars = ['RECON', 'BRUTE', 'AUTH', 'EXPLOIT'].map(st => {
        const has = c.stages.some(s => s.stage === st);
        const isGap = c.missing.indexOf(st) >= 0;
        return `<i class="${has ? 'on' : (isGap ? 'gap' : '')}"></i>`;
      }).join('');
      return `<div class="chain-item ${state.selChain === c.id ? 'on' : ''}" data-id="${c.id}">
        <div class="row1">
          <span class="ip">${esc(c.ip)}</span>
          ${c.broken ? '<span class="badge red" style="margin-left:auto">断链</span>' : '<span class="badge fused" style="margin-left:auto">完整</span>'}
        </div>
        <div class="row2">
          <span>${hhmm(c.ts)}</span>
          <span>·</span>
          <span>${c.stages.length} 阶段</span>
          <span>·</span>
          <span>置信 ${c.confidence.toFixed(2)}</span>
        </div>
        <div class="stage-bars">${bars}</div>
      </div>`;
    }).join('');
    if (!state.chains.length) $('#chainList').innerHTML = '<div class="empty">暂无攻击链</div>';
    $$('.chain-item').forEach(el => el.addEventListener('click', () => {
      state.selChain = el.dataset.id;
      const c = state.chains.find(x => x.id === state.selChain);
      renderChainList();
      if (c) renderTimeline(c, true);
    }));
    $('#chainList').scrollTop = scroll;
  }

  function renderTimelineEmpty() {
    $('#chainTitle').textContent = '选择左侧一条链';
    $('#chainBadge').textContent = '—';
    $('#chainTimeline').innerHTML = '<div class="empty">从左侧选择一条攻击链，查看阶段时间线与证据</div>';
    const cg = $('#chainGeo');
    if (cg) cg.innerHTML = '<span class="cg-hint">选择一条攻击链后，这里显示 来源 → 目标；点「溯源地图」查看世界地图</span>';
  }

  function renderTimeline(c, animate) {
    $('#chainTitle').textContent = '攻击链 · ' + c.ip;
    $('#chainBadge').className = 'badge ' + (c.broken ? 'red' : 'fused');
    $('#chainBadge').textContent = c.broken ? '断链 · 置信 ' + c.confidence.toFixed(2) : '完整 · 置信 ' + c.confidence.toFixed(2);
    renderChainGeo(c);

    const pad2 = n => String(n).padStart(2, '0');
    const t = ts => { const d = new Date(ts); return pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + hhmmss(ts); };

    const stages = ['RECON', 'BRUTE', 'AUTH', 'EXPLOIT'];
    const html = stages.map(st => {
      const obs = c.stages.find(s => s.stage === st);
      const isMissing = !obs;
      const sevCls = obs && obs.alerts[0] ? SEV_CLASS[obs.alerts[0].severity] : 'p3';
      const mark = { RECON: '侦', BRUTE: '爆', AUTH: '陷', EXPLOIT: '用' }[st];
      if (isMissing) {
        const why = c.missing.indexOf(st) >= 0 ? '未观测到该阶段（可能漏检或未采集）'
          : '阶段间未见关联证据，链条在此断裂';
        return `<div class="stage miss">
          <div class="mark">?</div>
          <div class="st-card">
            <div class="st-title">${S.STAGE_NAME[st]}<span class="st-time">缺失</span></div>
            <div class="st-sum">${why}</div>
          </div>
        </div>`;
      }
      const tagCount = {};
      obs.alerts.forEach(a => {
        const k = a.engine === 'rule' ? a.ruleId : 'iforest ' + (a.modelScore || 0).toFixed(2);
        tagCount[k] = (tagCount[k] || 0) + 1;
      });
      const tags = Object.keys(tagCount).map(k =>
        `<span class="badge ${k.indexOf('iforest') === 0 ? 'model' : 'rule'}">${esc(k)}${tagCount[k] > 1 ? ' ×' + tagCount[k] : ''}</span>`
      ).join('');
      return `<div class="stage">
        <div class="mark">${mark}</div>
        <div class="st-card">
          <div class="st-title">
            ${S.STAGE_NAME[st]}
            <span class="badge ${sevCls}">${SEV_LABEL[obs.alerts[0].severity]}</span>
            <span class="st-time">${t(obs.ts)}</span>
          </div>
          <div class="st-sum">${esc(obs.summary)}</div>
          <div class="st-tags">${tags}</div>
        </div>
      </div>`;
    }).join('');

    const gapNote = c.broken
      ? `<div class="note mt8">断链原因：${c.missing.length ? '缺少前序阶段 ' + c.missing.map(s => S.STAGE_NAME[s]).join('、') : '阶段间时间跨度过大'}。这类链需要人工结合原始日志补齐，也提示登录成功事件必须单独采集。</div>`
      : `<div class="note mt8">四个阶段均可由告警重建，说明该链的证据闭合。重建时延 ${Math.round((c.end - c.ts) / 1000)} 秒。</div>`;

    $('#chainTimeline').innerHTML = html + gapNote;
    if (animate) {
      // 逐条揭示用 JS 控制：CSS 动画在部分环境不推进，
      // 若把可见性交给 animation-fill-mode，卡片会一直停在透明状态
      $$('#chainTimeline .stage').forEach((el, i) => {
        el.style.opacity = '0';
        el.style.transform = 'translateX(-12px)';
        el.style.transition = 'none';
        setTimeout(() => {
          el.style.transition = 'opacity .32s ease, transform .32s ease';
          el.style.opacity = '1';
          el.style.transform = 'translateX(0)';
        }, 80 + i * 230);
      });
    }
  }


  /* ========================================================== 溯源地图 */
  const GEO_ASSET_LABEL = {
    scan: '站点敏感路径', brute: '登录入口 /login', auth: '登录入口 /login',
    inject: '搜索接口 /search', unauth: '用户接口 /api/user/{id}'
  };

  function geoPlace(g) {
    if (!g) return '—';
    const c = g.countryZh || g.country || '';
    if (!g.city || g.city === c) return c;
    return c + ' · ' + g.city;
  }

  function geoCoord(g) {
    return Math.abs(g.lat).toFixed(2) + '°' + (g.lat >= 0 ? 'N' : 'S') + ' ' +
      Math.abs(g.lon).toFixed(2) + '°' + (g.lon >= 0 ? 'E' : 'W');
  }

  // 投影到以 110°E 为中央经线的地图坐标；传进来的经度先折算到 [-180,180] 的相对窗口
  function geoProject(lon, lat) {
    const W = window.LDWorldMap;
    let l = lon;
    while (l - W.centerLon > 180) l -= 360;
    while (l - W.centerLon < -180) l += 360;
    return W.project(l, lat);
  }


  // 逆投影（Natural Earth I，中央经线不变）：地图 viewBox 坐标 → 经纬度。
  // 用于当前视图中心、比例尺与（后续）坐标读数。
  function geoInvert(sx, sy) {
    const W = window.LDWorldMap, e = W.extent, rad = Math.PI / 180;
    const px = e.xmin + (sx - e.pad) / e.scale;
    const py = e.ymax - (sy - e.pad) / e.scale;
    const fy = phi => {
      const p2 = phi * phi, p4 = p2 * p2;
      return phi * (1.007226 + p2 * (0.015085 + p4 * (-0.044475 + 0.028874 * p2 - 0.005916 * p4)));
    };
    let lo = -1.52, hi = 1.52;
    for (let i = 0; i < 48; i++) {
      const mid = (lo + hi) / 2;
      if (fy(mid) < py) lo = mid; else hi = mid;
    }
    const phi = (lo + hi) / 2;
    const p2 = phi * phi, p4 = p2 * p2;
    const fx = 0.8707 - 0.131979 * p2 + p4 * (-0.013791 + p4 * (0.003971 * p2 - 0.001529 * p4));
    let lon = (fx ? px / fx : 0) / rad + W.centerLon;
    while (lon > 180) lon -= 360;
    while (lon < -180) lon += 360;
    return { lat: phi / rad, lon: lon };
  }

  function geoViewCenter() {
    const W = window.LDWorldMap, v = state.geoView;
    return geoInvert(v.x + W.width / v.k / 2, v.y + W.height / v.k / 2);
  }

  // 动态图形比例尺：按当前视图中心所在纬线估算公里数，缩放/平移后实时更新。
  function updateGeoScale() {
    const W = window.LDWorldMap, svg = $('#geoMap svg'), bar = $('#geoScaleBar');
    if (!W || !svg || !bar) return;
    const v = state.geoView;
    const rect = svg.getBoundingClientRect();
    if (!rect.width) return;
    const c = geoViewCenter();
    const lat = Math.max(-70, Math.min(80, c.lat));
    const p1 = geoProject(c.lon - 0.5, lat), p2 = geoProject(c.lon + 0.5, lat);
    const dx = p2[0] - p1[0];
    if (!(dx > 0.01)) return;
    const km = window.LDGeo.distanceKm({ lat: lat, lon: c.lon - 0.5 }, { lat: lat, lon: c.lon + 0.5 });
    const kmPerPx = (km / dx) * (W.width / v.k) / rect.width;
    if (!(kmPerPx > 0)) return;
    const nice = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000];
    let best = nice[0];
    nice.forEach(d => { if (d / kmPerPx <= 130) best = d; });
    const px = Math.max(18, best / kmPerPx);
    bar.parentElement.style.width = px.toFixed(1) + 'px';
    $('#geoScaleTxt').textContent = best.toLocaleString('en-US') + ' km';
    const kmPerCm = kmPerPx * 96 / 2.54;
    $('#geoScaleCm').textContent = '1 cm ≈ ' + Math.round(kmPerCm).toLocaleString('en-US') + ' km';
    const latTxt = Math.abs(c.lat).toFixed(1) + '°' + (c.lat >= 0 ? 'N' : 'S');
    const lonTxt = Math.abs(c.lon).toFixed(1) + '°' + (c.lon >= 0 ? 'E' : 'W');
    const sc = $('#geoScale');
    if (sc) sc.title = '图形比例尺：按当前视图中心 ' + latTxt + ' ' + lonTxt + ' 的纬线估算，随缩放实时变化';
  }

  // 应用 viewBox：x/y 是 viewBox 左上角（地图单位），k 是放大倍数(1–12)。
  function applyGeoView() {
    const W = window.LDWorldMap, svg = $('#geoMap svg');
    if (!W || !svg) return;
    const v = state.geoView;
    v.k = Math.max(1, Math.min(12, +v.k || 1));
    const vw = W.width / v.k, vh = W.height / v.k;
    v.x = Math.min(Math.max(0, +v.x || 0), W.width - vw);
    v.y = Math.min(Math.max(0, +v.y || 0), W.height - vh);
    svg.setAttribute('viewBox', v.x.toFixed(2) + ' ' + v.y.toFixed(2) + ' ' + vw.toFixed(2) + ' ' + vh.toFixed(2));
    const z = $('#geoZoomVal');
    if (z) z.textContent = v.k.toFixed(1) + '×';
    const box = $('#geoMap');
    if (box) box.classList.toggle('is-zoomed', v.k > 1.001);
    // 文字保持屏幕可读尺寸（不让放大后的标签变成大字报），再让比例尺同步更新
    const fs = 12 / v.k, sw = 3.5 / v.k;
    $$('#geoMap .geo-city-label').forEach(el => { el.style.fontSize = fs + 'px'; el.style.strokeWidth = sw + 'px'; });
    $$('#geoMap .geo-target-label').forEach(el => { el.style.fontSize = (12.5 / v.k) + 'px'; el.style.strokeWidth = sw + 'px'; });
    $$('#geoMap .geo-target-sub').forEach(el => { el.style.fontSize = (10 / v.k) + 'px'; el.style.strokeWidth = (2.5 / v.k) + 'px'; });
    updateGeoScale();
  }

  // 以 anchor（viewBox 坐标）为不动点缩放；缺省用当前视图中心。
  function geoZoomBy(factor, anchor) {
    const W = window.LDWorldMap, v = state.geoView;
    const nk = Math.max(1, Math.min(12, v.k * factor));
    if (Math.abs(nk - v.k) < 1e-6) return;
    const ax = anchor ? anchor[0] : v.x + W.width / v.k / 2;
    const ay = anchor ? anchor[1] : v.y + W.height / v.k / 2;
    v.x = ax - (ax - v.x) * (v.k / nk);
    v.y = ay - (ay - v.y) * (v.k / nk);
    v.k = nk;
    applyGeoView();
  }

  function geoClientPoint(clientX, clientY) {
    const svg = $('#geoMap svg');
    if (!svg || !svg.createSVGPoint || !svg.getScreenCTM) return null;
    const pt = svg.createSVGPoint();
    pt.x = clientX; pt.y = clientY;
    const m = svg.getScreenCTM();
    if (!m) return null;
    const p = pt.matrixTransform(m.inverse());
    return [p.x, p.y];
  }

  function geoFocusSelected() {
    const m = state.geoModel, s = m && m.sel;
    if (!s) return;
    const W = window.LDWorldMap, p = geoProject(s.geo.lon, s.geo.lat), v = state.geoView;
    const k = Math.max(v.k, 3.6);
    v.k = k;
    v.x = p[0] - W.width / k / 2;
    v.y = p[1] - W.height / k / 2;
    applyGeoView();
  }

  function geoResetView() {
    state.geoView.k = 1;
    state.geoView.x = 0;
    state.geoView.y = 0;
    applyGeoView();
  }

  let geoMapBuilt = false;

  // 经纬网（经线每 30°，纬线每 30°），纯装饰，帮助读出“世界地图”的地理感
  function geoGraticule() {
    const W = window.LDWorldMap, c0 = W.centerLon;
    let out = '';
    [-60, -30, 0, 30, 60].forEach(lat => {
      let d = '';
      for (let dl = -180; dl <= 180; dl += 6) {
        const p = W.project(c0 + dl, lat);
        d += (d ? 'L' : 'M') + p[0].toFixed(1) + ',' + p[1].toFixed(1);
      }
      out += '<path d="' + d + '"/>';
    });
    for (let dl = -150; dl <= 150; dl += 30) {
      let d = '';
      for (let lat = -80; lat <= 82; lat += 5) {
        const p = W.project(c0 + dl, lat);
        d += (d ? 'L' : 'M') + p[0].toFixed(1) + ',' + p[1].toFixed(1);
      }
      out += '<path d="' + d + '"/>';
    }
    return out;
  }

  function buildGeoMapBase() {
    const W = window.LDWorldMap;
    const parts = Object.keys(W.countries).map(name =>
      '<path class="geo-country" data-country="' + esc(name) + '" d="' + W.countries[name] + '"/>');
    $('#geoMap').innerHTML =
      '<svg class="geo-svg" viewBox="0 0 ' + W.width + ' ' + W.height + '" role="img" aria-label="攻击来源与防护目标的世界地图">' +
      '<g class="geo-grat">' + geoGraticule() + '</g>' +
      '<g class="geo-countries">' + parts.join('') + '</g>' +
      '<g id="geoArcs"></g></svg>';
    geoMapBuilt = true;
  }

  // 用球面插值（slerp）画大圆航线，比屏幕坐标里的二次贝塞尔更自然；
  // 在目标圆环前 14px 截断，再补一个朝向目标的箭头。
  function geoArcPath(from, to) {
    const rad = Math.PI / 180;
    const vec = p => {
      const la = p.lat * rad, lo = p.lon * rad;
      return [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)];
    };
    const a = vec(from), b = vec(to);
    const dot = Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
    const om = Math.acos(dot);
    const pts = [];
    if (om < 1e-6) {
      pts.push(geoProject(from.lon, from.lat), geoProject(to.lon, to.lat));
    } else {
      const N = 36;
      for (let i = 0; i <= N; i++) {
        const t = i / N;
        const w1 = Math.sin((1 - t) * om) / Math.sin(om);
        const w2 = Math.sin(t * om) / Math.sin(om);
        const x = a[0] * w1 + b[0] * w2;
        const y = a[1] * w1 + b[1] * w2;
        const z = a[2] * w1 + b[2] * w2;
        const lat = Math.asin(Math.max(-1, Math.min(1, z))) / rad;
        const lon = Math.atan2(y, x) / rad;
        pts.push(geoProject(lon, lat));
      }
    }
    let total = 0;
    for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (total < 10) return null;
    const limit = total - Math.min(16, total * 0.25);
    const out = [pts[0]];
    let acc = 0;
    for (let i = 1; i < pts.length; i++) {
      const d = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      if (acc + d <= limit) { out.push(pts[i]); acc += d; }
      else {
        const t = d > 0 ? (limit - acc) / d : 0;
        out.push([pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t]);
        break;
      }
    }
    if (out.length < 2) return null;
    const last = out[out.length - 1], prev = out[out.length - 2];
    const ang = Math.atan2(last[1] - prev[1], last[0] - prev[0]);
    const sz = 5.4, a1 = ang + 0.48, a2 = ang - 0.48;
    const p1 = [last[0] - Math.cos(a1) * sz, last[1] - Math.sin(a1) * sz];
    const p2 = [last[0] - Math.cos(a2) * sz, last[1] - Math.sin(a2) * sz];
    return {
      d: out.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' '),
      arrow: last[0].toFixed(1) + ',' + last[1].toFixed(1) + ' ' +
        p1[0].toFixed(1) + ',' + p1[1].toFixed(1) + ' ' + p2[0].toFixed(1) + ',' + p2[1].toFixed(1)
    };
  }

  function renderGeoMap(m) {
    const W = window.LDWorldMap, TG = window.LDGeo.TARGET;
    if (!W) return;
    if (!geoMapBuilt) buildGeoMapBase();

    // 按国家的告警量给地图上色：中国=目标色，来源国=告警色，字号=告警量
    const counts = new Map();
    m.sources.forEach(s => counts.set(s.geo.country, (counts.get(s.geo.country) || 0) + s.alerts));
    let maxC = 1; counts.forEach(v => { if (v > maxC) maxC = v; });
    $$('#geoMap .geo-country').forEach(p => {
      const name = p.getAttribute('data-country');
      const n = counts.get(name) || 0;
      p.classList.toggle('is-target', name === 'China');
      p.classList.toggle('is-origin', n > 0 && name !== 'China');
      p.style.fillOpacity = name === 'China' ? '.22' : (n ? (.12 + .32 * Math.sqrt(n / maxC)).toFixed(2) : '');
    });

    const tp = geoProject(TG.lon, TG.lat);
    const ord = m.sources.filter(s => s.ip !== state.geoSel).concat(m.sel ? [m.sel] : []);
    let arcs = '';
    ord.forEach(s => {
      const geo = geoArcPath(s.geo, TG);
      if (!geo) return;
      const on = s.ip === state.geoSel;
      const col = s.geo.internal ? T().amber : T().red;
      arcs += '<path class="geo-arc' + (on ? ' on' : '') + '" d="' + geo.d + '" style="stroke:' + col + '"/>' +
        '<polygon class="geo-arrow' + (on ? ' on' : '') + '" points="' + geo.arrow + '" style="fill:' + col + '"/>';
    });

    // 标签避让：按 选中 → 告警量 依次尝试 右 / 左 / 上 / 下，放不下就只留 tooltip
    const placed = [[tp[0] + 12, tp[1] - 15, tp[0] + 128, tp[1] + 20]];
    const fits = b => b[0] > 2 && b[1] > 2 && b[2] < W.width - 2 && b[3] < W.height - 2 &&
      !placed.some(o => !(b[2] < o[0] || b[0] > o[2] || b[3] < o[1] || b[1] > o[3]));
    const labelPos = {};
    const labelOrder = (m.sel ? [m.sel] : []).concat(m.sources.filter(s => s !== m.sel));
    // 全部告警来源时点非常密：只给前 6 个（选中 + 告警量靠前）放标签，其余靠 hover
    const labelTargets = labelOrder.slice(0, m.scope === 'chains' ? labelOrder.length : 6);
    labelTargets.forEach(s => {
      const p = geoProject(s.geo.lon, s.geo.lat);
      const txt = s.geo.city || s.geo.countryZh;
      const w = txt.length * 12 + 10;
      const cands = [
        { x: p[0] + 9, y: p[1] + 4, anchor: 'start', b: [p[0] + 9, p[1] - 11, p[0] + 9 + w, p[1] + 6] },
        { x: p[0] - 9, y: p[1] + 4, anchor: 'end', b: [p[0] - 9 - w, p[1] - 11, p[0] - 9, p[1] + 6] },
        { x: p[0], y: p[1] - 11, anchor: 'middle', b: [p[0] - w / 2, p[1] - 26, p[0] + w / 2, p[1] - 8] },
        { x: p[0], y: p[1] + 20, anchor: 'middle', b: [p[0] - w / 2, p[1] + 7, p[0] + w / 2, p[1] + 24] }
      ];
      const c = cands.find(c => fits(c.b));
      if (c) { labelPos[s.ip] = c; placed.push(c.b); }
    });

    let markers = '';
    labelOrder.forEach(s => {
      const p = geoProject(s.geo.lon, s.geo.lat);
      const on = s.ip === state.geoSel;
      const internal = !!s.geo.internal;
      const title = geoPlace(s.geo) + ' · ' + s.ip + ' · ' + s.alerts + ' 条告警';
      const dot = 'cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '"';
      const lp = labelPos[s.ip];
      markers += '<g class="geo-src' + (on ? ' on' : '') + (internal ? ' internal' : '') + '" data-ip="' + esc(s.ip) + '" tabindex="0" role="button" aria-label="' + esc(title) + '">' +
        '<title>' + esc(title) + '</title>' +
        '<circle class="geo-src-hit" ' + dot + ' r="16"/>' +
        '<circle class="geo-src-halo" ' + dot + ' r="' + (on ? 15 : 8.5) + '"/>' +
        (on ? '<circle class="geo-src-ring" ' + dot + ' r="12"/>' : '') +
        '<circle class="geo-src-dot" ' + dot + ' r="' + (on ? 4.6 : 3.2) + '"/>' +
        (lp ? '<text class="geo-city-label" x="' + lp.x.toFixed(1) + '" y="' + lp.y.toFixed(1) + '" text-anchor="' + lp.anchor + '">' + esc(s.geo.city || s.geo.countryZh) + '</text>' : '') +
        '</g>';
    });

    const tx = (tp[0] + 14).toFixed(1), ty = tp[1].toFixed(1);
    const cross = 'M' + (tp[0] - 24).toFixed(1) + ',' + ty + 'h10M' + (tp[0] + 14).toFixed(1) + ',' + ty + 'h10M' + tx + ',' + (tp[1] - 24).toFixed(1) + 'v10M' + tx + ',' + (tp[1] + 14).toFixed(1) + 'v10';
    const targetHtml = '<g class="geo-target" aria-label="防护目标">' +
      '<circle class="geo-target-halo" cx="' + tx + '" cy="' + ty + '" r="24"/>' +
      '<circle class="geo-target-ring2" cx="' + tx + '" cy="' + ty + '" r="20"/>' +
      '<circle class="geo-target-ring" cx="' + tx + '" cy="' + ty + '" r="11"/>' +
      '<path class="geo-target-cross" d="' + cross + '"/>' +
      '<circle class="geo-target-dot" cx="' + tx + '" cy="' + ty + '" r="4.4"/>' +
      '<text class="geo-target-label" x="' + (tp[0] + 14).toFixed(1) + '" y="' + (tp[1] - 1).toFixed(1) + '">' + esc(TG.name + ' · ' + TG.city) + '</text>' +
      '<text class="geo-target-sub" x="' + (tp[0] + 14).toFixed(1) + '" y="' + (tp[1] + 15).toFixed(1) + '">防护目标 · ' + esc(TG.countryZh) + '</text>' +
      '</g>';

    $('#geoArcs').innerHTML = arcs + markers + targetHtml;
  }

  function buildGeoModel() {
    const scope = state.geoScope || 'chains';
    const all = state.derived;
    const inScope = scope === 'chains' ? all.filter(a => a.chainId) : all;
    const map = new Map();
    inScope.forEach(a => {
      let s = map.get(a.ip);
      if (!s) {
        s = { ip: a.ip, alerts: 0, open: 0, cats: {}, first: a.ts, last: a.ts, chainIds: new Set() };
        map.set(a.ip, s);
      }
      s.alerts++;
      if (a.status === 'open') s.open++;
      s.cats[a.category] = (s.cats[a.category] || 0) + 1;
      if (a.ts < s.first) s.first = a.ts;
      if (a.ts > s.last) s.last = a.ts;
      if (a.chainId) s.chainIds.add(a.chainId);
    });
    const chainsByIp = new Map();
    state.chains.forEach(c => {
      const arr = chainsByIp.get(c.ip) || [];
      arr.push(c);
      chainsByIp.set(c.ip, arr);
    });
    const sources = Array.from(map.values()).map(s => {
      s.geo = window.LDGeo.originOf(s.ip);
      s.chains = chainsByIp.get(s.ip) || [];
      s.chainIds = Array.from(s.chainIds);
      return s;
    });
    sources.sort((a, b) => (b.alerts - a.alerts) || (b.open - a.open) || (b.last - a.last) || a.ip.localeCompare(b.ip));
    const sel = sources.find(s => s.ip === state.geoSel) || sources[0] || null;
    state.geoSel = sel ? sel.ip : null;
    return { scope: scope, sources: sources, sel: sel, alerts: inScope };
  }

  function renderGeoKpis(m) {
    const sc = m.scope === 'chains';
    $('#geoSrcCount').innerHTML = m.sources.length + '<small>个</small>';
    $('#geoSrcFoot').textContent = sc ? '来自 ' + state.chains.length + ' 条重建链' : '当前全部告警的源 IP';
    const cs = new Set(m.sources.map(s => s.geo.country));
    $('#geoCountryCount').innerHTML = cs.size + '<small>个</small>';
    const conts = Array.from(new Set(m.sources.map(s => s.geo.continent).filter(Boolean)));
    $('#geoCountryFoot').textContent = '跨 ' + conts.length + ' 个大洲 · ' + conts.join(' / ');
    const chainSet = new Set();
    m.sources.forEach(s => s.chains.forEach(c => chainSet.add(c.id)));
    const cl = state.chains.filter(c => chainSet.has(c.id));
    const broken = cl.filter(c => c.broken).length;
    $('#geoChainCount').innerHTML = cl.length + '<small>条</small>';
    $('#geoChainFoot').textContent = '完整 ' + (cl.length - broken) + ' · 断链 ' + broken;
    const avg = m.sources.length ? m.sources.reduce((a, s) => a + s.geo.confidence, 0) / m.sources.length : 0;
    $('#geoConf').innerHTML = Math.round(avg * 100) + '<small>%</small>';
    $('#geoConfFoot').textContent = '演示归属库 · ' + m.sources.length + ' 个来源均值';
  }

  function renderGeoDetail(m) {
    const box = $('#geoDetail');
    const s = m.sel;
    if (!s) {
      $('#geoDetailSub').textContent = '—';
      box.innerHTML = '<div class="empty">当前口径下没有可溯源的来源</div>';
      return;
    }
    $('#geoDetailSub').textContent = m.scope === 'chains' ? '攻击链来源' : '全部告警来源';
    const g = s.geo, T = window.LDGeo.TARGET;
    const chain = s.chains[0] || null;
    const place = geoPlace(g);
    const badge = chain
      ? (chain.broken ? '<span class="badge red geo-sd-badge">断链 · ' + chain.stages.length + ' 阶段</span>'
        : '<span class="badge fused geo-sd-badge">完整链 · ' + chain.stages.length + ' 阶段</span>')
      : '<span class="badge gray geo-sd-badge">孤立告警</span>';
    const stageStr = chain && chain.stages.length ? chain.stages.map(x => x.name).join(' → ') : '—';
    const catStr = Object.entries(s.cats).sort((a, b) => b[1] - a[1]).map(([c, n]) => (S.CAT[c] || c) + ' ' + n).join(' · ') || '—';
    const assetStr = Array.from(new Set(Object.keys(s.cats).map(c => GEO_ASSET_LABEL[c]).filter(Boolean))).join(' · ') || '—';
    const distance = window.LDGeo.distanceKm(g, T);
    box.innerHTML =
      '<div class="geo-sd-head"><div><div class="geo-sd-country">' + esc(place) + '</div>' +
      '<div class="geo-sd-ip">' + esc(s.ip) + ' · ' + esc(g.role || '来源') + '</div></div>' + badge + '</div>' +
      '<div class="geo-sd-tags">' +
      '<span class="badge gray">' + esc((g.asn || '—') + ' · ' + (g.org || '')) + '</span>' +
      (g.internal ? '<span class="badge p2">内网 · 待核实</span>' : '') +
      '<span class="badge gray">归属置信 ' + g.confidence.toFixed(2) + '</span>' +
      '</div>' +
      '<div class="geo-route">' +
      '<div class="geo-route-row"><span class="geo-route-k src">来源</span><span class="geo-route-v"><b>' + esc(place) + '</b><small>' + esc(geoCoord(g)) + '</small></span></div>' +
      '<div class="geo-route-mid"><i></i><span>约 ' + distance.toLocaleString('en-US') + ' km</span><em>↓</em></div>' +
      '<div class="geo-route-row"><span class="geo-route-k tgt">目标</span><span class="geo-route-v"><b>' + esc(T.name + ' · ' + T.countryZh + ' ' + T.city) + '</b><small>' + esc(T.host + ' · ' + T.path) + '</small></span></div>' +
      '</div>' +
      '<dl class="geo-kv">' +
      '<dt>关联攻击链</dt><dd>' + (chain ? esc(chain.id) + ' · ' + (chain.broken ? '断链' : '完整') + ' · 置信 ' + chain.confidence.toFixed(2) : '未关联（孤立告警）') + '</dd>' +
      '<dt>告警条目</dt><dd>' + s.alerts + ' 条 · 其中待复核 ' + s.open + '</dd>' +
      '<dt>命中阶段</dt><dd>' + esc(stageStr) + '</dd>' +
      '<dt>主要类别</dt><dd>' + esc(catStr) + '</dd>' +
      '<dt>目标资产</dt><dd>' + esc(assetStr) + '</dd>' +
      '<dt>时间范围</dt><dd>' + hhmmss(s.first) + ' – ' + hhmmss(s.last) + '</dd>' +
      '</dl>' +
      '<div class="geo-sd-actions">' +
      (chain ? '<button class="btn primary" type="button" data-geoaction="chain">查看该攻击链 →</button>' : '') +
      '<button class="btn ghost" type="button" data-geoaction="alerts">该源告警</button>' +
      '</div>';
  }

  function renderGeoRank(m) {
    const by = new Map();
    m.sources.forEach(s => {
      let x = by.get(s.geo.country);
      if (!x) {
        x = { country: s.geo.country, countryZh: s.geo.countryZh, alerts: 0, open: 0, cities: [], topIp: s.ip, topKey: s.ip };
        by.set(s.geo.country, x);
      }
      x.alerts += s.alerts; x.open += s.open;
      if (x.cities.indexOf(s.geo.city) < 0) x.cities.push(s.geo.city);
    });
    const rows = Array.from(by.values()).sort((a, b) => (b.alerts - a.alerts) || (b.open - a.open));
    const max = rows.length ? rows[0].alerts : 1;
    const selCountry = m.sel ? m.sel.geo.country : '';
    $('#geoRank').innerHTML = rows.slice(0, 6).map((r, i) => {
      const city = (r.cities.length === 1 && r.cities[0] !== r.countryZh) ? ' <em>' + esc(r.cities[0]) + '</em>' : '';
      return '<div class="geo-rank-row' + (r.country === selCountry ? ' on' : '') + '" data-ip="' + esc(r.topIp) + '" title="点击定位：' + esc(r.topIp) + '">' +
        '<span class="geo-rank-country">' + esc(r.countryZh) + city + '</span>' +
        '<span class="geo-rank-track"><i style="width:' + Math.max(2, r.alerts / max * 100).toFixed(1) + '%;background:' + T().sequence[i % T().sequence.length] + '"></i></span>' +
        '<span class="geo-rank-val">' + r.alerts + '</span>' +
        '</div>';
    }).join('') + (rows.length > 6 ? '<div class="geo-rank-more">其余 ' + (rows.length - 6) + ' 个地区 …</div>' : '');
    if (!rows.length) $('#geoRank').innerHTML = '<div class="empty">暂无来源</div>';
  }

  function renderGeoTargets(m) {
    const cats = { scan: 0, brute: 0, auth: 0, inject: 0, unauth: 0 };
    m.alerts.forEach(a => { cats[a.category] = (cats[a.category] || 0) + 1; });
    const assets = [
      { name: '登录入口', path: '/login', n: (cats.brute || 0) + (cats.auth || 0), color: T().red },
      { name: '搜索接口', path: '/search', n: cats.inject || 0, color: T().violet },
      { name: '用户接口', path: '/api/user/{id}', n: cats.unauth || 0, color: T().orange },
      { name: '站点敏感路径', path: '', n: cats.scan || 0, color: T().cyan }
    ].sort((a, b) => b.n - a.n);
    const max = Math.max(1, ...assets.map(a => a.n));
    $('#geoTargetSub').textContent = '当前口径 · 命中 ' + m.alerts.length + ' 条告警';
    $('#geoTargets').innerHTML = assets.map(a =>
      '<div class="geo-tgt-row">' +
      '<span class="geo-tgt-name">' + esc(a.name) + (a.path ? ' <code>' + esc(a.path) + '</code>' : '') + '</span>' +
      '<span class="geo-tgt-track"><i style="width:' + (a.n ? Math.max(2, a.n / max * 100).toFixed(1) : 0) + '%;background:' + a.color + '"></i></span>' +
      '<span class="geo-tgt-val">' + a.n + '</span>' +
      '</div>').join('');
  }

  function renderGeoView() {
    if (!window.LDWorldMap || !window.LDGeo) return;
    const m = buildGeoModel();
    state.geoModel = m;
    $$('#view-geo [data-geoscope]').forEach(ch => ch.classList.toggle('on', ch.dataset.geoscope === m.scope));
    renderGeoKpis(m);
    renderGeoMap(m);
    renderGeoDetail(m);
    renderGeoRank(m);
    renderGeoTargets(m);
    applyGeoView();
  }

  function selectGeoSource(ip) {
    if (!ip || state.geoSel === ip) return;
    state.geoSel = ip;
    renderGeoView();
  }

  function renderChainGeo(c) {
    const box = $('#chainGeo');
    if (!box || !window.LDGeo) return;
    const g = window.LDGeo.originOf(c.ip);
    const T = window.LDGeo.TARGET;
    const dist = window.LDGeo.distanceKm(g, T);
    box.innerHTML = '<div class="cg-main">' +
      '<span class="cg-item"><i class="cg-dot src"></i><span class="cg-k">来源</span><b>' + esc(geoPlace(g)) + '</b><span class="cg-ip">' + esc(c.ip) + '</span></span>' +
      '<span class="cg-arrow">→</span>' +
      '<span class="cg-item"><i class="cg-dot tgt"></i><span class="cg-k">目标</span><b>' + esc(T.name + ' · ' + T.countryZh + ' ' + T.city) + '</b></span>' +
      '<span class="cg-dist">约 ' + dist.toLocaleString('en-US') + ' km</span>' +
      '</div>' +
      '<button class="btn ghost" id="btnGeoLink" type="button">溯源地图 →</button>';
  }

  function bindGeo() {
    $$('#view-geo [data-geoscope]').forEach(ch => ch.addEventListener('click', () => {
      const sc = ch.dataset.geoscope;
      if (state.geoScope === sc) return;
      state.geoScope = sc;
      state.geoSel = null;
      renderGeoView();
    }));

    $('#geoDetail').addEventListener('click', e => {
      const btn = e.target.closest ? e.target.closest('[data-geoaction]') : null;
      if (!btn) return;
      const s = state.geoModel && state.geoModel.sel;
      if (!s) return;
      if (btn.dataset.geoaction === 'chain') {
        const c = s.chains[0];
        if (c) { state.selChain = c.id; switchView('chain'); }
        else toast('warn', '该来源没有关联攻击链', '仅有孤立告警，先在告警中心复核');
      } else if (btn.dataset.geoaction === 'alerts') {
        state.filters.sev = new Set([1, 2, 3]);
        state.filters.cat = new Set(['scan', 'brute', 'auth', 'inject', 'unauth']);
        $$('#view-alerts .chip[data-sev], #view-alerts .chip[data-cat]').forEach(ch => ch.classList.add('on'));
        $('#searchIp').value = s.ip;
        state.filters.q = s.ip.toLowerCase();
        switchView('alerts');
      }
    });

    $('#geoRank').addEventListener('click', e => {
      const row = e.target.closest ? e.target.closest('.geo-rank-row') : null;
      if (row) selectGeoSource(row.dataset.ip);
    });

    const zoomBox = $('#geoZoom');
    if (zoomBox) zoomBox.addEventListener('click', e => {
      const b = e.target.closest ? e.target.closest('button[data-geozoom]') : null;
      if (!b) return;
      if (b.dataset.geozoom === 'in') geoZoomBy(1.25);
      else if (b.dataset.geozoom === 'out') geoZoomBy(1 / 1.25);
      else if (b.dataset.geozoom === 'reset') geoResetView();
      else if (b.dataset.geozoom === 'focus') geoFocusSelected();
    });

    const map = $('#geoMap');
    let geoDrag = null, geoDragged = false;
    map.addEventListener('click', e => {
      if (geoDragged) { geoDragged = false; return; }
      const g = e.target.closest ? e.target.closest('.geo-src') : null;
      if (g) selectGeoSource(g.dataset.ip);
    });
    map.addEventListener('keydown', e => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const g = e.target.closest ? e.target.closest('.geo-src') : null;
      if (g) { e.preventDefault(); selectGeoSource(g.dataset.ip); }
    });
    map.addEventListener('mousemove', e => {
      const tip = $('#geoTip');
      const el = e.target.closest ? e.target.closest('.geo-src') : null;
      const s = el && state.geoModel ? state.geoModel.sources.find(x => x.ip === el.dataset.ip) : null;
      if (!s) { tip.style.display = 'none'; return; }
      tip.innerHTML = '<em>' + esc(geoPlace(s.geo)) + '</em><i style="background:' + (s.geo.internal ? T().amber : T().red) + '"></i>' +
        esc(s.ip) + ' <b>' + s.alerts + ' 条告警</b><br>待复核 ' + s.open + ' · ' +
        (s.chains.length ? s.chains.length + ' 条链' : '未成链') + ' · 置信 ' + s.geo.confidence.toFixed(2);
      tip.style.display = '';
      const wr = map.parentElement.getBoundingClientRect();
      const tw = tip.offsetWidth || 200, th = tip.offsetHeight || 44;
      let x = e.clientX - wr.left + 14;
      let y = e.clientY - wr.top + 14;
      if (x + tw > wr.width - 4) x = e.clientX - wr.left - tw - 12;
      if (y + th > wr.height - 4) y = e.clientY - wr.top - th - 12;
      tip.style.left = Math.max(4, x) + 'px';
      tip.style.top = Math.max(4, y) + 'px';
    });
    map.addEventListener('mouseleave', () => { $('#geoTip').style.display = 'none'; });

    map.addEventListener('wheel', e => {
      if (state.view !== 'geo') return;
      e.preventDefault();
      const anchor = geoClientPoint(e.clientX, e.clientY);
      geoZoomBy(e.deltaY < 0 ? 1.22 : 1 / 1.22, anchor);
    }, { passive: false });

    map.addEventListener('dblclick', e => {
      if (e.target.closest && e.target.closest('.geo-src')) return;
      const anchor = geoClientPoint(e.clientX, e.clientY);
      if (anchor) geoZoomBy(1.6, anchor);
    });

    map.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      geoDragged = false;
      if (e.target.closest && e.target.closest('.geo-src')) return;
      const svg = $('#geoMap svg');
      if (!svg) return;
      geoDrag = { id: e.pointerId, x: e.clientX, y: e.clientY, vx: state.geoView.x, vy: state.geoView.y };
      map.classList.add('panning');
      try { map.setPointerCapture(e.pointerId); } catch (err) {}
      e.preventDefault();
    });

    map.addEventListener('pointermove', e => {
      if (!geoDrag || e.pointerId !== geoDrag.id) return;
      const W = window.LDWorldMap, svg = $('#geoMap svg');
      if (!W || !svg) return;
      const r = svg.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const dx = (e.clientX - geoDrag.x) * (W.width / state.geoView.k) / r.width;
      const dy = (e.clientY - geoDrag.y) * (W.height / state.geoView.k) / r.height;
      if (Math.abs(e.clientX - geoDrag.x) + Math.abs(e.clientY - geoDrag.y) > 4) geoDragged = true;
      state.geoView.x = geoDrag.vx - dx;
      state.geoView.y = geoDrag.vy - dy;
      applyGeoView();
    });

    const endGeoDrag = e => {
      if (!geoDrag) return;
      geoDrag = null;
      map.classList.remove('panning');
      try { map.releasePointerCapture(e.pointerId); } catch (err) {}
    };
    map.addEventListener('pointerup', endGeoDrag);
    map.addEventListener('pointercancel', endGeoDrag);
    map.addEventListener('lostpointercapture', () => { geoDrag = null; map.classList.remove('panning'); });

    window.addEventListener('resize', () => { if (state.view === 'geo') updateGeoScale(); });
  }


 /* ========================================================== 实验 */

  /* ==================================================== CICIDS2017 数据基准 */
  function cicInt(n) { return Math.round(Number(n) || 0).toLocaleString('en-US'); }

  function cicPct(ratio) {
    const p = ratio * 100;
    if (!isFinite(p) || p === 0) return '0%';
    if (p >= 1) return p.toFixed(1) + '%';
    if (p >= 0.01) return p.toFixed(2) + '%';
    return p.toFixed(3) + '%';
  }

  function cicVal(v) {
    if (v == null || !isFinite(v)) return '—';
    if (Math.abs(v) >= 1000) return Math.round(v).toLocaleString('en-US');
    if (Math.abs(v) >= 10) return String(Math.round(v * 10) / 10);
    return String(Math.round(v * 100) / 100);
  }

  function cicRatio(r) {
    if (!isFinite(r)) return '—';
    if (r >= 1) return r.toFixed(1) + '×';
    return r.toFixed(2) + '×';
  }

  function renderCicView() {
    const m = window.LDCICIDS;
    if (!m) return;
    $$('#cicMode .chip').forEach(ch => ch.classList.toggle('on', ch.dataset.cicmode === state.cicMode));
    const lchip = $('#cicMode [data-cicmode="label"]');
    if (lchip) lchip.textContent = m.meta.labelCount + ' 个标签';
    renderCicKpis(m);
    renderCicLabels();
    renderCicFiles(m);
    renderCicPorts(m);
    renderCicFeatures(m);
    renderCicQuality(m);
    renderCicSamples(m);
  }

  function renderCicKpis(m) {
    $('#cicTotal').innerHTML = cicInt(m.meta.rows) + '<small>条</small>';
    $('#cicTotalFoot').textContent = m.meta.fileCount + ' 个 CSV · ' + m.meta.columns + ' 列 · ' + (m.meta.bytes / 1e6).toFixed(1) + ' MB';
    $('#cicAttack').innerHTML = cicInt(m.meta.attack) + '<small>条</small>';
    $('#cicAttackFoot').textContent = '正常 ' + cicInt(m.meta.benign) + ' 条 · 攻击占 ' + (m.meta.attack / m.meta.rows * 100).toFixed(2) + '%';
    $('#cicLabelsN').innerHTML = m.meta.labelCount + '<small>类</small>';
    $('#cicLabelsFoot').textContent = '归为 ' + m.meta.groupCount + ' 个攻击大类 · 不含 BENIGN';
    $('#cicCols').innerHTML = m.meta.featureColumns + '<small>列</small>';
    $('#cicColsFoot').textContent = '8 个采集文件 · 78 特征 + Label = ' + m.meta.columns + ' 列';
  }

  function renderCicLabels() {
    const m = window.LDCICIDS;
    if (!m) return;
    const mode = state.cicMode || 'group';
    const list = mode === 'label' ? m.labels : m.groups;
    const total = m.meta.attack;
    const max = list.length ? list[0].count : 1;
    const colors = T().sequence;
    let html = list.map((it, i) => {
      const extra = mode === 'label' ? it.groupName : (it.labelCount + ' 子类');
      const title = mode === 'label' ? (it.label + ' · ' + it.groupName) : it.hint;
      return '<div class="cic-lab-row" title="' + esc(title) + '">' +
        '<span class="cic-lab-name">' + esc(it.name) + '<em>' + esc(extra) + '</em></span>' +
        '<span class="cic-lab-track"><i style="width:' + Math.max(1.5, it.count / max * 100).toFixed(1) + '%;background:' + colors[i % colors.length] + '"></i></span>' +
        '<span class="cic-lab-val">' + cicInt(it.count) + '</span>' +
        '<span class="cic-lab-pct">' + cicPct(it.count / total) + '</span>' +
        '</div>';
    }).join('');
    html += '<div class="cic-bars-foot">' + (mode === 'label' ? m.meta.labelCount + ' 个标签按流记录数排序；' : m.meta.groupCount + ' 个攻击大类；') +
      '百分比 = 占 ' + cicInt(total) + ' 条攻击流。BENIGN 不计入类别构成。</div>';
    $('#cicLabels').innerHTML = html;
  }

  function renderCicFiles(m) {
    const max = Math.max.apply(null, m.files.map(f => f.total).concat([1]));
    $('#cicFiles').innerHTML = m.files.map(f => {
      const rate = f.total ? f.attack / f.total : 0;
      const title = f.file + ' · 总 ' + f.total + ' · 攻击 ' + f.attack + (f.topLabel ? ' · 主标签 ' + f.topLabel : '');
      return '<div class="cic-file-row" title="' + esc(title) + '">' +
        '<span class="cic-file-h"><b>' + esc(f.short) + '</b><span>' + esc(f.note) + '</span></span>' +
        '<span class="cic-file-track"><i class="total" style="width:' + (f.total / max * 100).toFixed(1) + '%"></i>' +
          (f.attack ? '<i class="atk" style="width:' + (f.attack / max * 100).toFixed(1) + '%"></i>' : '') + '</span>' +
        '<span class="cic-file-v">' + cicInt(f.total) + '<em>' + cicPct(rate) + ' 攻击</em></span>' +
        '</div>';
    }).join('');
  }

  function renderCicPorts(m) {
    const items = m.topPorts.items;
    const max = items.length ? items[0].count : 1;
    const total = m.meta.attack;
    let html = items.map(it =>
      '<div class="cic-port-row">' +
      '<span class="cic-port-k">' + it.port + '<em>' + esc(it.service) + '</em></span>' +
      '<span class="cic-port-track"><i style="width:' + (it.count / max * 100).toFixed(1) + '%"></i></span>' +
      '<span class="cic-port-v">' + cicInt(it.count) + '<em>' + cicPct(it.count / total) + '</em></span>' +
      '</div>').join('');
    const other = total - m.topPorts.topSum;
    html += '<div class="cic-port-more">其余 ' + cicInt(m.topPorts.unique - items.length) + ' 个端口 · ' + cicInt(other) +
      ' 条（' + cicPct(other / total) + '）；唯一目的端口共 ' + cicInt(m.topPorts.unique) + ' 个。</div>';
    $('#cicPorts').innerHTML = html;
  }

  function renderCicFeatures(m) {
    let html = '<div class="cic-feat"><div class="cic-feat-head"><span>特征（中位数）</span><span>BENIGN</span><span>攻击</span><span>倍率</span></div>';
    m.features.forEach(f => {
      const ratio = f.benign ? f.attack / f.benign : NaN;
      html += '<div class="cic-feat-row">' +
        '<span class="cic-feat-name"><b>' + esc(f.zh) + '</b><em>' + esc(f.name + ' · ' + f.unit) + '</em></span>' +
        '<span class="cic-feat-num">' + cicVal(f.benign) + '</span>' +
        '<span class="cic-feat-num attack">' + cicVal(f.attack) + '</span>' +
        '<span class="cic-feat-ratio">' + cicRatio(ratio) + '</span>' +
        '</div>';
    });
    html += '<div class="cic-feat-foot">全量中位数，NaN/Inf 不计 · 倍率 = 攻击 ÷ BENIGN · 仅展示 5 个代表特征。</div></div>';
    $('#cicFeat').innerHTML = html;
  }

  function renderCicQuality(m) {
    const q = m.quality;
    $('#cicQuality').innerHTML = '<ul class="cic-quality">' +
      '<li><b>规模</b>：' + cicInt(m.meta.rows) + ' 行 × ' + m.meta.columns + ' 列（' + m.meta.featureColumns + ' 特征 + Label），' + m.meta.fileCount + ' 个 CSV，' + (m.meta.bytes / 1e6).toFixed(1) + ' MB。</li>' +
      '<li><b>异常值</b>：NaN ' + cicInt(q.naCells) + ' 格（Flow Bytes/s）、Inf ' + cicInt(q.infCells) + ' 格（Flow Bytes/s / Flow Packets/s）；涉及 ' + cicInt(q.affectedRows) + ' 行（' + (q.affectedRows / m.meta.rows * 100).toFixed(3) + '%），中位数统计时剔除。</li>' +
      '<li><b>清洗</b>：列名前导空格已去；原始表头 <code>Fwd Header Length</code> 出现 2 次；Web Attack 标签中的损坏分隔符 U+FFFD 归为 “-”。</li>' +
      '<li><b>口径</b>：CICFlowMeter 流级特征，<b>不含</b> IP / URL / UA / 状态码；只用于流量侧基线与泛化对照，不能算路径熵或做地理溯源。</li>' +
      '</ul>';
  }

  function renderCicSamples(m) {
    let html = '<thead><tr>' +
      '<th>标签</th><th>采集文件</th><th class="c-num">目的端口</th>' +
      '<th class="c-num">Flow Duration (µs)</th><th class="c-num">前向 / 后向包</th>' +
      '<th class="c-num">Flow Bytes/s</th><th class="c-num">包长均值 (B)</th>' +
      '</tr></thead><tbody>';
    m.samples.forEach(s => {
      html += '<tr>' +
        '<td class="cic-s-label">' + esc(s.label) + '</td>' +
        '<td class="cic-s-file">' + esc(s.fileShort) + '<small>' + esc(s.file) + '</small></td>' +
        '<td class="cic-s-num">' + s.port + '</td>' +
        '<td class="cic-s-num">' + cicInt(Math.round(s.durationUs)) + '</td>' +
        '<td class="cic-s-num">' + s.fwdPackets + ' / ' + s.bwdPackets + '</td>' +
        '<td class="cic-s-num">' + cicInt(Math.round(s.bytesPerSec)) + '</td>' +
        '<td class="cic-s-num">' + cicVal(s.packetLenMean) + '</td>' +
        '</tr>';
    });
    html += '</tbody>';
    $('#cicSamples').innerHTML = html;
  }

  function bindCic() {
    const tag = $('#navCicCount');
    if (tag && window.LDCICIDS) tag.textContent = C.nf(window.LDCICIDS.meta.rows);
    $$('#cicMode .chip').forEach(ch => ch.addEventListener('click', () => {
      if (state.cicMode === ch.dataset.cicmode) return;
      state.cicMode = ch.dataset.cicmode;
      $$('#cicMode .chip').forEach(x => x.classList.toggle('on', x === ch));
      renderCicLabels();
    }));
  }


  /* ========================================================== 实验 */
  const EXP = [
    { id: 'E1', name: '规则单引擎（Rule-only）', alerts: 1240, p: 0.61, r: 0.58, mttd: 8, key: 'red', note: '阈值固定，误报随业务波动' },
    { id: 'E2', name: '孤立森林（IForest）', alerts: 2100, p: 0.34, r: 0.71, mttd: 12, key: 'violet', note: '对未知行为敏感，噪声大' },
    { id: 'E3', name: '单类 SVM（OCSVM）', alerts: 1850, p: 0.38, r: 0.66, mttd: 15, key: 'indigo', note: '需 normal-only 训练集' },
    { id: 'E4', name: '简单并集（Union）', alerts: 3400, p: 0.28, r: 0.82, mttd: 6, key: 'slate', note: '召回高但告警爆炸，不收敛' },
    { id: 'E5', name: '加权融合（Fused，本文）', alerts: 380, p: 0.79, r: 0.80, mttd: 9, key: 'green', note: '收敛 69.4%，召回仅降 2pp' }
  ];
  let expMetric = 'alerts';

  function bindExp() {
    $$('#metricChips .chip').forEach(ch => ch.addEventListener('click', () => {
      $$('#metricChips .chip').forEach(x => x.classList.toggle('on', x === ch));
      expMetric = ch.dataset.metric;
      renderExp();
    }));
  }

  function renderExp() {
    const map = { alerts: '日均告警量', precision: '精确率', recall: '召回率', f1: 'F1' };
    $('#expMetricSub').textContent = map[expMetric];
    const val = e => expMetric === 'alerts' ? e.alerts
      : expMetric === 'precision' ? e.p
      : expMetric === 'recall' ? e.r
      : (2 * e.p * e.r) / (e.p + e.r);
    const isPct = expMetric !== 'alerts';

    const w = Math.max(420, $('#expChart').clientWidth || 620);
    const h = 268;
    const pad = { l: 52, r: 16, t: 22, b: 42 };
    const max = Math.max.apply(null, EXP.map(val)) * 1.15;
    const iw = w - pad.l - pad.r, ih = h - pad.t - pad.b;
    const gw = iw / EXP.length;
    let svg = '';
    for (let k = 0; k <= 3; k++) {
      const y = pad.t + (ih / 3) * k;
      const v = max - (max / 3) * k;
      svg += `<line x1="${pad.l}" y1="${y}" x2="${w - pad.r}" y2="${y}" class="c-grid"/>`;
      svg += `<text x="${pad.l - 8}" y="${y + 4}" class="c-axis" text-anchor="end">${isPct ? (v * 100).toFixed(0) + '%' : Math.round(v)}</text>`;
    }
    EXP.forEach((e, i) => {
      const v = val(e);
      const bh = Math.max(3, (v / max) * ih);
      const x = pad.l + i * gw + gw / 2 - 26;
      svg += `<rect x="${x}" y="${pad.t + ih - bh}" width="52" height="${bh}" rx="4" fill="${T()[e.key] || T().slate}" class="c-bar" style="animation-delay:${i * 70}ms"/>`;
      svg += `<text x="${x + 26}" y="${pad.t + ih - bh - 7}" class="c-axis" text-anchor="middle" style="fill:#cbd5e1">${isPct ? (v * 100).toFixed(1) + '%' : v}</text>`;
      svg += `<text x="${pad.l + i * gw + gw / 2}" y="${h - 22}" class="c-axis" text-anchor="middle" style="fill:#8b9bb4">${e.id}</text>`;
    });
    svg += `<line x1="${pad.l}" y1="${pad.t + ih}" x2="${w - pad.r}" y2="${pad.t + ih}" stroke="rgba(148,163,184,.25)"/>`;
    $('#expChart').innerHTML = `<svg width="${w}" height="${h}" class="c-svg">${svg}</svg>`;

    $('#expRows').innerHTML = EXP.map(e => {
      const f1 = (2 * e.p * e.r) / (e.p + e.r);
      const arr = e.id === 'E1' ? '—' : ((1 - e.alerts / 1240) * 100).toFixed(1) + '%';
      return `<tr>
        <td class="mono">${e.id}</td>
        <td>${esc(e.name)}</td>
        <td class="c-num">${e.alerts}</td>
        <td class="c-num">${e.p.toFixed(2)}</td>
        <td class="c-num">${e.r.toFixed(2)}</td>
        <td class="c-num">${f1.toFixed(2)}</td>
        <td class="c-num" style="color:${e.id === 'E5' ? '#34d399' : e.id === 'E4' ? '#f87171' : '#8b9bb4'}">${arr}</td>
        <td class="c-num">${e.mttd}s</td>
        <td style="font-size:11px;color:#8b9bb4">${esc(e.note)}</td>
      </tr>`;
    }).join('');
  }

  /* ========================================================== Toast */
  function toast(kind, title, msg) {
    const seq = { ok: '✓', warn: '!', bad: '✕', info: 'i' }[kind] || 'i';
    const el = document.createElement('div');
    el.className = 'toast ' + kind;
    el.innerHTML = `<div class="ic">${seq}</div><div><b>${esc(title)}</b><span>${esc(msg)}</span></div>`;
    $('#toasts').appendChild(el);
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 260); }, 3600);
  }

  /* ==================================================== 攻击注入 */
  function injectAttack() {
    const ip = '10.0.66.' + (210 + Math.floor(Math.random() * 30));
    const id = 'c-live-' + Date.now();
    const t0 = state.now;
    const evs = S.chainEvents('full', ip, t0, Math.random, id);
    evs.forEach(e => { state.sim.events.push(e); state.sim.engine.feed(e); });
    state.now = t0 + 120000;

    state.derived = S.derive(state.sim.engine.raw, state.toggles);
    state.stats = S.statsOf(state.derived);
    state.chains = S.chainsFromAlerts(state.derived);
    state.selChain = id;

    toast('bad', '注入完整攻击链', '源 ' + ip + '：侦察 → 爆破 → 失陷 → 越权');
    setTimeout(() => {
      switchView('chain');
      const c = state.chains.find(x => x.id === id);
      if (c) { renderChainList(); renderTimeline(c, true); }
    }, 700);
  }

  /* ==================================================== 流水线动画 */
  const Flow = (function () {
    let svg, box, edges = [], pool = [], timer = null, enabled = true;
    let last = 0, spawnAcc = 0, rate = 4, burstUntil = 0;

    const POOL = 44;                       // 圆点复用池：不在每帧创建/删除节点
    const COLORS = { access: '#22d3ee', login: '#a78bfa', alert: '#f87171' };

    function init() {
      box = $('.pipe-wrap');
      svg = $('#pipeSvg');
      if (!box || !svg) return;
      // 容器尺寸变化（从隐藏到可见、窗口缩放）时重算连线
      if (window.ResizeObserver) {
        try { new ResizeObserver(() => layout()).observe(box); } catch (e) { /* 忽略 */ }
      }
      window.addEventListener('load', layout);
      setTimeout(layout, 60);
      setTimeout(layout, 600);
      start();
    }

    function layout() {
      if (!box || !svg) return;
      const nodes = $$('.node');
      if (!nodes.length) return;
      const br = box.getBoundingClientRect();
      const w = br.width, h = br.height;
      // 视图隐藏时宽高为 0，此时算出来的坐标是错的，等它可见再算
      if (w < 240 || h < 120) { setTimeout(layout, 220); return; }

      svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
      svg.setAttribute('width', w);
      svg.setAttribute('height', h);

      // 存矩形的左上角（不是中心）。曾经把中心再补一次半宽，导致连线全部偏到左边。
      const boxes = nodes.map(n => {
        const r = n.getBoundingClientRect();
        return { l: r.left - br.left, t: r.top - br.top, w: r.width, h: r.height };
      });

      // 相邻节点之间画一条从上方绕过的弧线：
      // 卡片之间的水平间隙只有十几像素，直线看不清；上方弧线既长又能指示方向。
      edges = [];
      for (let i = 0; i < boxes.length - 1; i++) {
        const a = boxes[i], b = boxes[i + 1];
        const x1 = a.l + a.w / 2, x2 = b.l + b.w / 2;
        const y = Math.min(a.t, b.t);
        const lift = Math.min(52, Math.max(26, Math.abs(x2 - x1) * 0.16));
        edges.push({
          d: `M${x1},${y} C${x1},${y - lift} ${x2},${y - lift} ${x2},${y}`,
          node: i + 1
        });
      }

      const pathHtml = edges.map(e =>
        `<path d="${e.d}" fill="none" stroke="rgba(148,163,184,.30)" stroke-width="1.6" stroke-dasharray="5 6" class="edge"/>` +
        `<path d="${e.d}" fill="none" stroke="rgba(34,211,238,.16)" stroke-width="7"/>`
      ).join('');

      // 圆点一次性写进 SVG（而不是每帧 append），避免无头渲染/合成器丢帧时小圆点画不出来
      const poolHtml = new Array(POOL).fill(0).map(() =>
        '<circle class="flow-dot" cx="-40" cy="-40" r="3" fill="#22d3ee" opacity="0"/>'
      ).join('');

      svg.innerHTML = pathHtml + poolHtml;

      let allPaths = svg.querySelectorAll('path');
      edges.forEach((e, i) => { e.el = allPaths[i * 2]; e.len = e.el.getTotalLength(); });

      // 沿弧线埋一层静态粒子（低透明度）：静态内容一定参与首帧绘制，
      // 即使动画被浏览器暂停，也能看出"数据在链路上流动"。
      const trailHtml = edges.map(e => {
        let s = '';
        for (let k = 1; k <= 5; k++) {
          const p = e.el.getPointAtLength(e.len * (k / 6));
          s += `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="1.9" fill="#22d3ee" opacity="0.30"/>`;
        }
        return s;
      }).join('');

      svg.innerHTML = pathHtml + trailHtml + poolHtml;
      allPaths = svg.querySelectorAll('path');
      edges.forEach((e, i) => { e.el = allPaths[i * 2]; e.len = e.el.getTotalLength(); });
      pool = Array.prototype.map.call(svg.querySelectorAll('.flow-dot'), el => ({
        el: el, busy: false, edge: 0, pos: 0, speed: 0, kind: 'access'
      }));
    }

    function spawn(edgeIdx, kind) {
      const e = edges[edgeIdx];
      if (!e) return;
      let slot = null;
      for (let i = 0; i < pool.length; i++) { if (!pool[i].busy) { slot = pool[i]; break; } }
      if (!slot) return;
      slot.busy = true;
      slot.edge = edgeIdx;
      slot.pos = 0;
      slot.kind = kind;
      slot.speed = 120 + Math.random() * 90;
      slot.el.setAttribute('fill', COLORS[kind] || COLORS.access);
      slot.el.setAttribute('r', kind === 'alert' ? 4.2 : 3);
      slot.el.setAttribute('opacity', '1');
      const p0 = e.el.getPointAtLength(0);
      slot.el.setAttribute('cx', p0.x.toFixed(1));
      slot.el.setAttribute('cy', p0.y.toFixed(1));
    }

    // 用定时器而不是 requestAnimationFrame：标签页在后台、无头渲染时
    // rAF 会被暂停，数据流看起来"卡住"；33ms 定时器在这些场景下仍然推进。
    function frame() {
      const ts = performance.now();
      if (!last) last = ts;
      const dt = Math.min(80, ts - last) / 1000;
      last = ts;

      if (enabled) {
        const boosting = ts < burstUntil;
        const gap = boosting ? 55 : Math.max(130, 640 - rate * 40);
        spawnAcc += dt * 1000;
        if (spawnAcc > gap) {
          spawnAcc = 0;
          spawn(0, Math.random() < 0.12 ? 'alert' : (Math.random() < 0.22 ? 'login' : 'access'));
          if (boosting) spawn(0, Math.random() < 0.3 ? 'alert' : 'access');
        }
      }

      for (let i = 0; i < pool.length; i++) {
        const d = pool[i];
        if (!d.busy) continue;
        const e = edges[d.edge];
        if (!e) { d.busy = false; d.el.setAttribute('opacity', '0'); continue; }
        d.pos += d.speed * dt;
        if (d.pos >= e.len) {
          d.busy = false;
          d.el.setAttribute('opacity', '0');
          pulseNode(e.node, d.kind);
          (function (edge, kind) {
            if (edge + 1 < edges.length) setTimeout(function () { spawn(edge + 1, kind); }, 60);
          })(d.edge, d.kind);
          continue;
        }
        const p = e.el.getPointAtLength(d.pos);
        d.el.setAttribute('cx', p.x.toFixed(1));
        d.el.setAttribute('cy', p.y.toFixed(1));
      }
    }

    function pulseNode(idx, kind) {
      const nodes = $$('.node');
      const n = nodes[idx];
      if (!n) return;
      const cls = kind === 'alert' ? 'alert-pulse' : 'pulse';
      n.classList.remove('pulse', 'alert-pulse');
      void n.offsetWidth;
      n.classList.add(cls);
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

  /* ==================================================== 自检（?selftest=1） */
  async function selfTest() {
    const out = [];
    const eq = (name, cond, extra) => out.push((cond ? 'PASS' : 'FAIL') + ' | ' + name + (extra ? ' | ' + extra : ''));
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    try {
      switchView('alerts'); await sleep(180);
      const rows = $$('#alertRows tr').length;
      eq('告警表渲染', rows > 0, 'rows=' + rows);
      $('#alertRows tr').click(); await sleep(140);
      eq('抽屉打开', $('#drawer').classList.contains('open'));
      eq('抽屉含证据', $('#drawerBody').textContent.indexOf('证据日志') > -1);
      closeDrawer();

      const m1 = state.stats.merged;
      $('#swDedup').click(); await sleep(220);
      eq('关闭去重后合并数归零', m1 > 0 && state.stats.merged === 0, m1 + ' -> ' + state.stats.merged);
      $('#swDedup').click(); await sleep(220);
      eq('恢复去重后重新合并', state.stats.merged > 0, 'merged=' + state.stats.merged);

      const b2 = state.stats.final;
      $('#swSupp').click(); await sleep(220);
      eq('关闭抑制后告警激增', state.stats.final > b2 * 3, b2 + ' -> ' + state.stats.final);
      $('#swSupp').click(); await sleep(220);

      switchView('chain'); await sleep(180);
      const chains = $$('.chain-item').length;
      eq('攻击链列表', chains > 0, 'chains=' + chains);
      $('.chain-item').click(); await sleep(180);
      eq('时间线渲染', $$('#chainTimeline .stage').length >= 4, 'stages=' + $$('#chainTimeline .stage').length);
      eq('攻击链含来源→目标地理条', !!$('#chainGeo #btnGeoLink'));

      $('#btnGeoLink').click(); await sleep(240);
      eq('攻击链可跳转溯源地图', state.view === 'geo');
      const gs = $$('#geoMap .geo-src').length;
      eq('溯源地图来源标记', gs >= 6, 'srcs=' + gs);
      eq('溯源地图攻击弧线', $$('#geoMap .geo-arc').length >= 6, 'arcs=' + $$('#geoMap .geo-arc').length);
      eq('溯源地图含目标标记', !!$('#geoMap .geo-target'));
      const gip0 = state.geoSel;
      const alt = $$('#geoMap .geo-src').find(el => el.dataset.ip !== gip0);
      if (alt) alt.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await sleep(150);
      eq('点击来源后详情切换', !!alt && state.geoSel === alt.dataset.ip && $('#geoDetail').textContent.indexOf(alt.dataset.ip) > -1, state.geoSel);
      $('#view-geo [data-geoscope="all"]').click(); await sleep(220);
      const ga = $$('#geoMap .geo-src').length;
      eq('全部告警来源口径来源变多', ga > gs, gs + ' -> ' + ga);
      $('#view-geo [data-geoscope="chains"]').click(); await sleep(180);
      eq('切回攻击链来源口径', state.geoScope === 'chains' && $$('#geoMap .geo-src').length === gs);

      const gv0 = state.geoView.k;
      const gs0 = $('#geoScaleTxt').textContent;
      $('#geoZoom [data-geozoom="in"]').click(); await sleep(80);
      eq('地图放大按钮生效', state.geoView.k > gv0, gv0 + ' -> ' + state.geoView.k.toFixed(2));
      const vb1 = $('#geoMap svg').getAttribute('viewBox');
      eq('地图 viewBox 随缩放更新', vb1 !== '0 0 1000 438', vb1);
      eq('比例尺动态更新', $('#geoScaleTxt').textContent.indexOf('km') > -1 && $('#geoScaleTxt').textContent !== gs0, gs0 + ' -> ' + $('#geoScaleTxt').textContent);
      const zr = $('#geoMap svg').getBoundingClientRect();
      const wk = state.geoView.k;
      $('#geoMap').dispatchEvent(new WheelEvent('wheel', { deltaY: -120, clientX: zr.left + zr.width / 2, clientY: zr.top + zr.height / 2, bubbles: true, cancelable: true }));
      await sleep(60);
      eq('滚轮可缩放地图', state.geoView.k > wk, wk.toFixed(2) + ' -> ' + state.geoView.k.toFixed(2));
      const gpx0 = state.geoView.x;
      const pmr = $('#geoMap svg').getBoundingClientRect();
      const gmx = pmr.left + pmr.width / 2, gmy = pmr.top + pmr.height / 2;
      $('#geoMap').dispatchEvent(new PointerEvent('pointerdown', { pointerId: 71, button: 0, clientX: gmx, clientY: gmy, bubbles: true, cancelable: true }));
      $('#geoMap').dispatchEvent(new PointerEvent('pointermove', { pointerId: 71, clientX: gmx - 80, clientY: gmy - 30, bubbles: true }));
      $('#geoMap').dispatchEvent(new PointerEvent('pointerup', { pointerId: 71, clientX: gmx - 80, clientY: gmy - 30, bubbles: true }));
      await sleep(60);
      eq('拖拽可平移地图', Math.abs(state.geoView.x - gpx0) > 1, gpx0.toFixed(1) + ' -> ' + state.geoView.x.toFixed(1));
      $('#geoZoom [data-geozoom="reset"]').click(); await sleep(60);
      eq('重置缩放回 1×', Math.abs(state.geoView.k - 1) < 0.001 && $('#geoZoomVal').textContent === '1.0×', $('#geoZoomVal').textContent);
      const argArc = geoArcPath(window.LDGeo.originOf('10.0.66.214'), window.LDGeo.TARGET);
      const argYs = argArc ? (argArc.d.match(/-?\d+(?:\.\d+)?/g) || []).filter((_, i) => i % 2 === 1).map(Number) : [];
      eq('南半球大圆航线未被底边裁切', !!argArc && argYs.length > 0 && Math.max.apply(null, argYs) <= window.LDWorldMap.height, 'maxY=' + (argYs.length ? Math.max.apply(null, argYs) : 'none') + ' / H=' + window.LDWorldMap.height);

      const n0 = state.chains.length;
      injectAttack(); await sleep(1300);
      eq('注入后新增一条链', state.chains.length === n0 + 1, n0 + ' -> ' + state.chains.length);
      eq('注入后落在链视图', state.view === 'chain');

      switchView('exp'); await sleep(180);
      eq('实验柱状图', $$('#expChart rect').length >= 5, 'bars=' + $$('#expChart rect').length);
      eq('实验表五行', $$('#expRows tr').length === 5);

      switchView('pipeline'); await sleep(320);
      eq('流水线连线', $$('#pipeSvg path').length >= 4, 'paths=' + $$('#pipeSvg path').length);
      eq('流水线六节点', $$('.node').length === 6);

      switchView('cic'); await sleep(220);
      eq('CICIDS 数据已加载', !!window.LDCICIDS && window.LDCICIDS.meta.rows === 2830743, window.LDCICIDS ? window.LDCICIDS.meta.rows : 0);
      eq('CIC 视图标明真实数据', $('#dataOriginTxt').textContent.indexOf('真实') > -1);
      eq('CIC 总量与标注一致', window.LDCICIDS.meta.attack === 557646 && window.LDCICIDS.meta.labelCount === 14 && window.LDCICIDS.meta.groupCount === 8);
      eq('CIC 8 个采集文件', $$('#cicFiles .cic-file-row').length === 8);
      eq('CIC 默认 8 个攻击大类', $$('#cicLabels .cic-lab-row').length === 8);
      eq('CIC 攻击端口 Top5', $$('#cicPorts .cic-port-row').length === 5);
      eq('CIC 样本表 8 行', $$('#cicSamples tbody tr').length === 8);
      $('#cicMode [data-cicmode="label"]').click(); await sleep(100);
      eq('CIC 切换到 14 个明细标签', $$('#cicLabels .cic-lab-row').length === 14);
      $('#cicMode [data-cicmode="group"]').click(); await sleep(80);
      eq('CIC 质量口径提示', $('#cicQuality').textContent.indexOf('不含') > -1 && $('#cicQuality').textContent.indexOf('NaN') > -1);
      switchView('overview'); await sleep(160);
      eq('返回后数据来源徽标恢复为 DEMO', $('#dataOriginTxt').textContent.indexOf('DEMO') > -1);

      /* ---- 主题对比度断言（当前主题由 ?theme= 决定） ---- */
      if (window.LDTheme && window.LDTheme.audit) {
        window.LDTheme.audit().forEach(r => eq(r.name, r.ok, r.detail));
      }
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
  window.__ldSelfTest = selfTest;

  /* ------------------------------------------------------------ 错误兜底 */
  window.addEventListener('error', e => {
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;left:16px;bottom:16px;z-index:9999;max-width:70vw;background:#2a0f14;border:1px solid #7f1d1d;color:#fecaca;padding:12px 14px;border-radius:10px;font:12px/1.6 monospace;white-space:pre-wrap';
    box.textContent = '页面脚本错误：' + e.message + '\n' + (e.filename || '') + ':' + (e.lineno || '');
    document.body.appendChild(box);
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
