/*
 * LDSim —— 演示用数据与在线检测引擎
 * ---------------------------------------------------------------------------
 * 这个文件不含任何 DOM 代码，可以在 node 里直接跑：
 *   node -e "const S=require('./02_可执行代码/web/assets/sim.js'); const d=S.buildDay(Date.now()); console.log(d.stats)"
 *
 * 它刻意把论文里的四件事做成可运行对象：
 *   1) 访问日志 + 登录日志的事件模型（含 stage 真值标注）
 *   2) 流式窗口基线 + 规则引擎 + 模型打分（IForest/OCSVM 的替身）
 *   3) 去重 / 抑制 / 分级（可开关，开关会真实改变告警量与收敛率）
 *   4) 由告警重建攻击链（缺失阶段 = 断链，可统计断链率）
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LDSim = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ------------------------------------------------------------------ 基础 */
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const pick = (r, a) => a[Math.floor(r() * a.length)];
  const rint = (r, a, b) => a + Math.floor(r() * (b - a + 1));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  function gauss(r) {
    let u = 0, v = 0;
    while (u === 0) u = r();
    while (v === 0) v = r();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  /* ---------------------------------------------------------------- 常量 */
  const UA_NORMAL = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36 Edg/125.0.0.0',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
    'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36'
  ];
  const UA_BAD = {
    scan: 'dirsearch/0.4.3 (python 3.11)',
    nmap: 'Mozilla/5.0 (compatible; Nmap Scripting Engine; https://nmap.org/book/nse.html)',
    brute: 'Mozilla/4.0 (compatible; MSIE 6.0; Windows NT 5.1)',
    inject: 'sqlmap/1.7.2#stable (https://sqlmap.org)'
  };

  const SCAN_PATHS = [
    '/.git/config', '/.svn/entries', '/.env', '/.aws/credentials', '/wp-admin/',
    '/wp-login.php', '/wp-content/plugins/', '/xmlrpc.php', '/phpmyadmin/',
    '/pma/index.php', '/adminer.php', '/db.php', '/backup.zip', '/backup.tar.gz',
    '/www.zip', '/site.sql', '/config.php', '/config.php.bak', '/web.config',
    '/server-status', '/actuator/env', '/actuator/health', '/swagger-ui.html',
    '/v2/api-docs', '/console', '/jmx-console', '/manager/html', '/solr/admin',
    '/api/v1/users', '/admin/users', '/admin/login', '/robots.txt', '/sitemap.xml',
    '/crossdomain.xml', '/README.md', '/CHANGELOG.md', '/.DS_Store', '/backup/',
    '/test.php', '/info.php'
  ];
  const SENSITIVE = /(\.git|\.svn|\.env|\.aws|wp-admin|wp-login|xmlrpc|phpmyadmin|pma\/|adminer|backup|\.zip$|\.sql$|\.bak$|server-status|actuator|swagger|jmx-console|manager\/html|console)/i;
  const INJECT = /(union\s+select|or\s+1=1|sleep\(|benchmark\(|information_schema|<script|onerror=|\.\.\/\.\.\/|etc\/passwd|%27)/i;

  const SQLI = [
    "/search?q=' OR 1=1--", '/search?q=1%27%20AND%20SLEEP(5)--',
    "/search?q=' UNION SELECT NULL,NULL,NULL--", '/api/user/1%20OR%201=1',
    '/search?q=<script>alert(1)</script>', '/static/../../../../etc/passwd'
  ];

  const CAT = { scan: '扫描探测', brute: '登录爆破', auth: '账户失陷', inject: '注入攻击', unauth: '越权访问' };
  const STAGE_ORDER = ['RECON', 'BRUTE', 'AUTH', 'EXPLOIT', 'PIVOT'];
  const STAGE_NAME = { RECON: '侦察扫描', BRUTE: '口令爆破', AUTH: '账户失陷', EXPLOIT: '漏洞利用', PIVOT: '横向移动' };

  const RULES = [
    { id: 'R_SCAN_404', cat: 'scan', stage: 'RECON', sev: 2, name: '404 突增' },
    { id: 'R_SCAN_ENTROPY', cat: 'scan', stage: 'RECON', sev: 2, name: '路径熵异常' },
    { id: 'R_RECON_SENS', cat: 'scan', stage: 'RECON', sev: 2, name: '敏感路径探测' },
    { id: 'R_INJECT', cat: 'inject', stage: 'EXPLOIT', sev: 1, name: '注入载荷' },
    { id: 'R_BRUTE', cat: 'brute', stage: 'BRUTE', sev: 1, name: '登录爆破' },
    { id: 'R_BRUTE_SUCCESS', cat: 'auth', stage: 'AUTH', sev: 1, name: '爆破后登录成功' },
    { id: 'R_IDOR', cat: 'unauth', stage: 'EXPLOIT', sev: 2, name: '越权访问' },
    { id: 'M_IFOREST', cat: 'scan', stage: 'RECON', sev: 3, name: '孤立森林异常分' }
  ];
  const RULE_MAP = RULES.reduce((m, r) => (m[r.id] = r, m), {});

  /* ---------------------------------------------------------- 路径模板化 */
  function normalizePath(p) {
    if (!p) return '/';
    let s = String(p).split('?')[0].split('#')[0];
    const segs = s.split('/').map(seg => {
      if (!seg) return '';
      if (/^\d+$/.test(seg)) return '{id}';
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(seg)) return '{uuid}';
      if (/^[0-9a-zA-Z]{16,}$/.test(seg)) return '{hash}';
      return seg.slice(0, 40);
    });
    s = segs.join('/');
    return s.length > 120 ? s.slice(0, 120) : s;
  }

  function entropy(items) {
    if (!items || !items.length) return 0;
    const m = new Map();
    for (const x of items) m.set(x, (m.get(x) || 0) + 1);
    const n = items.length;
    let h = 0;
    for (const v of m.values()) { const p = v / n; h -= p * Math.log2(p); }
    return h;
  }

  /* --------------------------------------------------------------- 事件 */
  let SEQ = 0;
  function makeEvent(o) {
    SEQ += 1;
    return Object.assign({
      id: 'e' + SEQ,
      type: 'access',
      method: 'GET',
      status: 200,
      bytes: 1024,
      rt: 0.02,
      user: null,
      session: null,
      eventType: null,
      stage: null,
      chainId: null,
      ua: UA_NORMAL[0]
    }, o);
  }

  function isBadUA(ua) {
    return /dirsearch|nmap|sqlmap|nikto|hydra|masscan|zgrab|Mozilla\/4\.0/i.test(ua || '');
  }

  /* --------------------------------------------------------- 模型打分器 */
  // 用逻辑回归替身模拟 IForest/OCSVM 的异常分：特征可解释，便于讲"为什么高"
  function modelScore(ev, r) {
    let z = -2.6;
    const reasons = [];
    if (ev.status === 404) { z += 2.4; reasons.push('404'); }
    if (SENSITIVE.test(ev.path)) { z += 2.2; reasons.push('敏感路径'); }
    if (INJECT.test(ev.path)) { z += 3.6; reasons.push('注入载荷'); }
    if (isBadUA(ev.ua)) { z += 3.2; reasons.push('异常UA'); }
    if (ev.eventType === 'login_failed') { z += 2.0; reasons.push('登录失败'); }
    if (ev.eventType === 'idor_attempt') { z += 2.6; reasons.push('越权访问'); }
    z += 0.9 * gauss(r);
    const s = 1 / (1 + Math.exp(-z));
    return { score: clamp(s, 0.001, 0.999), reasons };
  }

  /* ----------------------------------------------------------- 规则引擎 */
  const TH = { n404: 8, uniq: 8, sens: 2, inj: 1, brute: 5, cooldown: 20e3, modelTau: 0.72, decayAfter: 3 };

  function Engine() {
    this.raw = [];
    this.seq = 0;
    this.win = new Map();      // ip -> 最近 60s 事件
    this.fails = new Map();    // ip -> 最近 300s 失败
    this.cool = new Map();     // rule|ip -> 上次触发
    this.modelCool = new Map();
  }

  Engine.prototype._push = function (alert) {
    alert.id = 'a' + (++this.seq);
    this.raw.push(alert);
    return alert;
  };

  Engine.prototype.feed = function (ev) {
    const out = [];
    const now = ev.ts;

    // --- 窗口维护
    let w = this.win.get(ev.ip);
    if (!w) { w = []; this.win.set(ev.ip, w); }
    w.push(ev);
    while (w.length && now - w[0].ts > 60e3) w.shift();

    let f = this.fails.get(ev.ip);
    if (!f) { f = []; this.fails.set(ev.ip, f); }
    if (ev.eventType === 'login_failed') f.push(ev);
    while (f.length && now - f[0].ts > 300e3) f.shift();

    const n404 = w.filter(e => e.status === 404).length;
    const uniq = new Set(w.map(e => e.template)).size;
    const h = entropy(w.map(e => e.template));
    const sens = w.filter(e => SENSITIVE.test(e.path)).length;
    const inj = w.filter(e => INJECT.test(e.path)).length;
    const fails = f.length;

    const fire = (ruleId, evidence, extra) => {
      const key = ruleId + '|' + ev.ip;
      const last = this.cool.get(key) || 0;
      if (now - last < TH.cooldown) return;
      this.cool.set(key, now);
      const rule = RULE_MAP[ruleId];
      const a = this._push(Object.assign({
        ts: now,
        ip: ev.ip,
        category: rule.cat,
        ruleId: rule.id,
        ruleName: rule.name,
        engine: 'rule',
        stage: rule.stage,
        severity: rule.sev,
        chainId: ev.chainId || null,
        template: ev.template,
        path: ev.path,
        evidence: evidence,
        modelScore: null,
        // 去重粒度取"源 IP + 规则"：路径模板在扫描场景里每条都不同，
        // 带模板会让去重永远失效——这是实际调参时踩过的坑
        dedupKey: ev.ip + '|' + rule.id,
        count: 1,
        status: 'open',
        mergedInto: null,
        ua: ev.ua
      }, extra || {}));
      out.push(a);
    };

    if (n404 >= TH.n404) fire('R_SCAN_404', { n404, req: w.length, window: '60s' });
    if (uniq >= TH.uniq) fire('R_SCAN_ENTROPY', { uniq, entropy: +h.toFixed(2), window: '60s' });
    if (sens >= TH.sens) fire('R_RECON_SENS', { sens, paths: w.filter(e => SENSITIVE.test(e.path)).map(e => e.template).slice(0, 4) });
    if (inj >= TH.inj) fire('R_INJECT', { inj, sample: ev.path.slice(0, 80) });
    if (fails >= TH.brute) fire('R_BRUTE', { fails, window: '300s', target: '/login' });
    if (fails >= TH.brute && ev.eventType === 'login_success') {
      fire('R_BRUTE_SUCCESS', { fails, user: ev.user, session: ev.session });
    }
    if (ev.eventType === 'idor_attempt') fire('R_IDOR', { requested: ev.path, self: '/api/user/2' });

    // --- 模型通道（与规则并行，独立冷却）
    const m = modelScore(ev, Math.random);
    ev.score = m.score;
    if (m.score >= TH.modelTau) {
      const last = this.modelCool.get(ev.ip) || 0;
      if (now - last >= 120e3) {
        this.modelCool.set(ev.ip, now);
        // 模型的阶段/类别跟随事件语义，不能一律标成 RECON——
        // 否则会把一条纯越权链误标出"侦察"阶段
        const st = ev.stage || (ev.eventType === 'login_failed' ? 'BRUTE'
          : ev.eventType === 'idor_attempt' ? 'EXPLOIT' : 'RECON');
        const cat = ev.eventType === 'login_failed' ? 'brute'
          : ev.eventType === 'idor_attempt' ? 'unauth'
          : ev.eventType === 'login_success' ? 'auth'
          : (INJECT.test(ev.path) ? 'inject' : 'scan');
        const rule = RULE_MAP.M_IFOREST;
        const a = this._push({
          ts: now,
          ip: ev.ip,
          category: cat,
          ruleId: rule.id,
          ruleName: rule.name,
          engine: 'model',
          stage: st,
          severity: rule.sev,
          chainId: ev.chainId || null,
          template: ev.template,
          path: ev.path,
          evidence: { score: +m.score.toFixed(3), reasons: m.reasons, model: 'iforest-v3' },
          modelScore: m.score,
          dedupKey: ev.ip + '|' + rule.id,
          count: 1,
          status: 'open',
          mergedInto: null,
          ua: ev.ua
        });
        out.push(a);
      }
    }
    return out;
  };

  /* ------------------------------------------- 去重 / 抑制 / 分级（可开关） */
  function derive(raw, opts) {
    const o = Object.assign({ dedup: true, suppress: true }, opts || {});
    const list = raw.slice().sort((a, b) => a.ts - b.ts);

    /* ---- 第 1 遍：窗口去重（同源同规则 10 分钟内合并为一条父告警） ---- */
    const parents = [];
    const merged = [];
    const lastKey = new Map();
    for (const a of list) {
      if (o.dedup) {
        const p = lastKey.get(a.dedupKey);
        if (p && a.ts - p.lastTs <= 600e3) {
          p.count += 1;
          p.lastTs = a.ts;
          const child = Object.assign({}, a, {
            status: 'merged', mergedInto: p.id, count: 1
          });
          merged.push(child);
          continue;
        }
      }
      const item = Object.assign({}, a, { status: 'open', mergedInto: null, count: 1, lastTs: a.ts });
      parents.push(item);
      if (o.dedup) lastKey.set(item.dedupKey, item);
    }

    /* ---- 第 2 遍：抑制（只作用于去重后的父告警） ---- */
    const ipCat = new Map();
    const ipScan = new Map();
    for (const item of parents) {
      if (!o.suppress) continue;

      if (/nessus|openvas|uptime-kuma/i.test(item.ua || '') || item.path === '/healthz') {
        item.status = 'suppressed'; item.suppressReason = '白名单'; continue;
      }
      const s = ipScan.get(item.ip);
      if (s && item.ts - s <= 1800e3 && item.severity >= 3) {
        item.status = 'suppressed'; item.suppressReason = '父告警折叠'; continue;
      }
      const k = item.ip + '|' + item.category;
      const arr = ipCat.get(k) || [];
      if (arr.length >= TH.decayAfter) {
        item.status = 'suppressed';
        item.suppressReason = '重复衰减（第 ' + (arr.length + 1) + ' 次）';
        continue;
      }
      if (!ipCat.has(k)) ipCat.set(k, []);
      ipCat.get(k).push(item);
      if (item.category === 'scan' && item.severity <= 2) ipScan.set(item.ip, item.ts);
    }

    return parents.concat(merged).sort((a, b) => a.ts - b.ts);
  }

  function statsOf(derived) {
    const s = { raw: 0, final: 0, merged: 0, suppressed: 0, byCat: {}, bySev: {} };
    for (const a of derived) {
      s.raw += 1;
      if (a.status === 'open') s.final += 1;
      else if (a.status === 'merged') s.merged += 1;
      else s.suppressed += 1;
      if (a.status === 'open') {
        s.byCat[a.category] = (s.byCat[a.category] || 0) + 1;
        s.bySev[a.severity] = (s.bySev[a.severity] || 0) + 1;
      }
    }
    s.arr = s.raw ? (1 - s.final / s.raw) : 0;
    return s;
  }

  /* ------------------------------------------------------------- 攻击链 */
  function chainsFromAlerts(derived) {
    const map = new Map();
    for (const a of derived) {
      if (!a.chainId) continue;
      if (!map.has(a.chainId)) {
        map.set(a.chainId, {
          id: a.chainId, ip: a.ip, alerts: [], stages: [], ts: a.ts,
          broken: false, missing: [], confidence: 0.9
        });
      }
      map.get(a.chainId).alerts.push(a);
    }
    const list = [];
    for (const c of map.values()) {
      c.alerts.sort((x, y) => x.ts - y.ts);
      c.ts = c.alerts[0].ts;
      c.end = c.alerts[c.alerts.length - 1].ts;
      const byStage = new Map();
      for (const a of c.alerts) {
        if (!a.stage) continue;
        if (!byStage.has(a.stage)) byStage.set(a.stage, []);
        byStage.get(a.stage).push(a);
      }
      c.stages = STAGE_ORDER.filter(s => byStage.has(s)).map(s => ({
        stage: s,
        name: STAGE_NAME[s],
        ts: byStage.get(s)[0].ts,
        alerts: byStage.get(s),
        summary: summarize(s, byStage.get(s))
      }));
      c.gaps = [];
      for (let i = 1; i < c.stages.length; i++) {
        if (c.stages[i].ts - c.stages[i - 1].ts > 30 * 60e3) c.gaps.push([c.stages[i - 1].stage, c.stages[i].stage]);
      }
      // 首个观测到的阶段之前缺的环节 = 前序缺失（典型成因：漏检或未采集）
      const firstIdx = c.stages.length ? STAGE_ORDER.indexOf(c.stages[0].stage) : 0;
      c.missing = STAGE_ORDER.slice(0, Math.max(0, firstIdx));
      c.broken = c.gaps.length > 0 || c.missing.length > 0;
      c.confidence = clamp(0.95 - 0.08 * c.missing.length - 0.1 * c.gaps.length, 0.3, 0.99);
      c.maxStage = c.stages.length ? c.stages[c.stages.length - 1].stage : 'RECON';
      list.push(c);
    }
    return list.sort((a, b) => b.ts - a.ts);
  }

  function summarize(stage, alerts) {
    const a = alerts[0];
    const e = a.evidence || {};
    switch (stage) {
      case 'RECON': {
        const parts = [];
        if (e.n404) parts.push(e.n404 + ' 次 404');
        if (e.uniq) parts.push(e.uniq + ' 个路径模板');
        if (e.entropy) parts.push('熵 ' + e.entropy + ' bit');
        if (e.sens) parts.push(e.sens + ' 次敏感路径');
        return (parts.join('，') || '探测行为') + '，命中 ' + alerts.length + ' 条规则';
      }
      case 'BRUTE': return '登录失败 ' + (e.fails || '?') + ' 次（300s 窗口），目标 /login';
      case 'AUTH': return '爆破后登录成功：' + (e.user || 'admin') + '，会话 ' + String(e.session || '').slice(0, 8) + '…';
      case 'EXPLOIT':
        if (a.category === 'inject') return '注入载荷：' + String(e.sample || a.path).slice(0, 56);
        return '越权访问 ' + (e.requested || a.path) + '（IDOR）';
      default: return a.ruleName;
    }
  }

  /* -------------------------------------------------------- 攻击场景生成 */
  function chainEvents(kind, ip, t0, r, id) {
    const evs = [];
    let t = t0;
    const addScan = (n) => {
      for (let i = 0; i < n; i++) {
        const p = SCAN_PATHS[(i * 7 + rint(r, 0, 5)) % SCAN_PATHS.length];
        t += rint(r, 300, 1400);
        evs.push(makeEvent({
          ts: t, ip, ua: r() < 0.6 ? UA_BAD.scan : UA_BAD.nmap,
          method: 'GET', path: p, template: normalizePath(p),
          status: r() < 0.85 ? 404 : 403, bytes: rint(r, 150, 600),
          rt: +(r() * 0.09).toFixed(3), stage: 'RECON', chainId: id
        }));
      }
    };
    const addBrute = (n, success) => {
      for (let i = 0; i < n; i++) {
        t += rint(r, 3000, 9000);
        evs.push(makeEvent({
          ts: t, ip, type: 'login', ua: UA_BAD.brute, method: 'POST',
          path: '/login', template: '/login', status: 401, bytes: 58,
          rt: +(0.01 + r() * 0.03).toFixed(3), user: 'admin',
          eventType: 'login_failed', stage: 'BRUTE', chainId: id
        }));
      }
      if (success) {
        t += rint(r, 2000, 6000);
        evs.push(makeEvent({
          ts: t, ip, type: 'login', ua: UA_BAD.brute, method: 'POST',
          path: '/login', template: '/login', status: 200, bytes: 96,
          rt: 0.02, user: 'admin', session: 'sid=' + Math.random().toString(16).slice(2, 14),
          eventType: 'login_success', stage: 'AUTH', chainId: id
        }));
      }
    };
    const addInject = (n) => {
      for (let i = 0; i < n; i++) {
        const p = SQLI[i % SQLI.length];
        t += rint(r, 800, 3000);
        evs.push(makeEvent({
          ts: t, ip, ua: UA_BAD.inject, method: 'GET', path: p, template: normalizePath(p),
          status: 200, bytes: rint(r, 300, 1200), rt: +(0.05 + r() * 0.2).toFixed(3),
          stage: 'EXPLOIT', chainId: id
        }));
      }
    };
    const addIdor = (n) => {
      for (let i = 0; i < n; i++) {
        const uid = 1 + rint(r, 0, 2);
        t += rint(r, 1500, 4000);
        evs.push(makeEvent({
          ts: t, ip, type: 'login', ua: UA_NORMAL[0], method: 'GET',
          path: '/api/user/' + uid, template: '/api/user/{id}', status: 200, bytes: 210,
          rt: 0.02, user: 'alice', session: 'sid=' + Math.random().toString(16).slice(2, 14),
          eventType: 'idor_attempt', stage: 'EXPLOIT', chainId: id
        }));
      }
    };

    if (kind === 'full') { addScan(28); addBrute(8, true); addIdor(3); }
    else if (kind === 'scan') { addScan(24); }
    else if (kind === 'brute') { addBrute(9, false); }
    else if (kind === 'inject') { addInject(6); }
    else if (kind === 'idor') { addBrute(6, true); addIdor(4); }
    return evs;
  }

  /* ------------------------------------------------------------ 单日构建 */
  function startOfDay(ts) {
    const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime();
  }

  function normalEvent(t, r) {
    const ip = '10.0.12.' + rint(r, 11, 60);
    const roll = r();
    let path, status = 200;
    if (roll < 0.28) { path = '/product/' + rint(r, 1, 50); }
    else if (roll < 0.46) { path = '/search?q=' + pick(r, ['shoes', 'book', 'laptop', 'sale', 'case']); }
    else if (roll < 0.62) { path = '/static/app.js'; status = 304; }
    else if (roll < 0.74) { path = '/'; }
    else if (roll < 0.84) { path = '/api/user/' + rint(r, 1, 3); }
    else if (roll < 0.92) { path = '/favicon.ico'; status = 304; }
    else { path = '/nope/' + rint(r, 1, 9); status = 404; }
    return makeEvent({
      ts: t, type: 'access', ip, ua: pick(r, UA_NORMAL), method: 'GET',
      path, template: normalizePath(path), status,
      bytes: status === 304 ? 0 : rint(r, 300, 3200),
      rt: +(0.005 + r() * 0.08).toFixed(3)
    });
  }

  function buildDay(now, seed) {
    const r = mulberry32(seed || 20271209);
    const t0 = startOfDay(now);
    const events = [];

    // 1) 正常流量：工作时段密度高
    for (let t = t0; t < now; t += 60e3) {
      const h = new Date(t).getHours();
      const base = (h >= 9 && h <= 18) ? 2.4 : (h >= 7 && h <= 22 ? 1.1 : 0.35);
      const n = Math.max(0, Math.round(base + gauss(r) * 0.8));
      for (let i = 0; i < n; i++) events.push(normalEvent(t + rint(r, 0, 59e3), r));
    }

    // 2) 持续扫描器：4 个 IP，每小时一轮（约 60s 的持续扫描），制造"告警洪水"
    const bots = ['10.0.66.21', '10.0.66.34', '10.0.66.88', '10.0.77.13'];
    bots.forEach((ip, bi) => {
      for (let h = 0; h * 3600e3 + t0 < now; h++) {
        const at = t0 + h * 3600e3 + (7 + bi * 9) * 60e3 + rint(r, 0, 120e3);
        if (at >= now) break;
        let t = at;
        const n = rint(r, 18, 24);
        for (let i = 0; i < n; i++) {
          const p = SCAN_PATHS[(i + h * 3 + bi) % SCAN_PATHS.length];
          t += rint(r, 2200, 4200);
          events.push(makeEvent({
            ts: t, ip, ua: bi % 2 ? UA_BAD.scan : UA_BAD.nmap,
            path: p, template: normalizePath(p), status: r() < 0.8 ? 404 : 403,
            bytes: rint(r, 150, 600), rt: +(r() * 0.05).toFixed(3)
          }));
        }
      }
    });

    // 3) 定向攻击链：相对当前时间回溯，任何时候打开都能看到
    const plan = [
      { kind: 'full', ip: '10.0.66.200', ago: 11.0 * 3600e3, id: 'c-full' },
      { kind: 'scan', ip: '10.0.66.201', ago: 9.3 * 3600e3, id: 'c-scan' },
      { kind: 'inject', ip: '10.0.66.202', ago: 6.1 * 3600e3, id: 'c-inject' },
      { kind: 'brute', ip: '10.0.66.203', ago: 4.2 * 3600e3, id: 'c-brute' },
      { kind: 'idor', ip: '10.0.66.204', ago: 2.4 * 3600e3, id: 'c-idor' },
      { kind: 'full', ip: '10.0.66.205', ago: 0.7 * 3600e3, id: 'c-full2' }
    ];
    for (const p of plan) {
      const at = now - p.ago;
      if (at > t0) events.push.apply(events, chainEvents(p.kind, p.ip, at, r, p.id));
    }

    events.sort((a, b) => a.ts - b.ts);

    // 4) 喂引擎
    const engine = new Engine();
    for (const e of events) engine.feed(e);

    // 5) 派生视图
    const derived = derive(engine.raw, { dedup: true, suppress: true });
    const stats = statsOf(derived);

    return {
      now, t0, events, engine, derived, stats,
      chains: chainsFromAlerts(derived),
      hourly: hourlyOf(events, derived, t0, now)
    };
  }

  function hourlyOf(events, derived, t0, now) {
    const hours = [];
    const endH = new Date(now).getHours();
    for (let h = 0; h <= endH; h++) {
      hours.push({ h, label: String(h).padStart(2, '0'), events: 0, raw: 0, fin: 0 });
    }
    for (const e of events) {
      const h = new Date(e.ts).getHours();
      if (hours[h]) hours[h].events += 1;
    }
    for (const a of derived) {
      const h = new Date(a.ts).getHours();
      if (!hours[h]) continue;
      hours[h].raw += 1;
      if (a.status === 'open') hours[h].fin += 1;
    }
    return hours;
  }

  /* -------------------------------------------------------------- 导出 */
  return {
    buildDay, Engine, derive, statsOf, chainsFromAlerts, normalizePath, entropy,
    chainEvents, makeEvent, modelScore, hourlyOf,
    RULES, RULE_MAP, CAT, STAGE_ORDER, STAGE_NAME, SCAN_PATHS, UA_BAD, UA_NORMAL,
    SENSITIVE, INJECT, TH
  };
});
