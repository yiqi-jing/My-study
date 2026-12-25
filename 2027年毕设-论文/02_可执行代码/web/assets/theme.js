/* LogDet 主题管理器
 * ---------------------------------------------------------------------------
 * 三套主题：dark（暗夜）/ light（明亮）/ paper（纸感，给论文配图用）
 *
 * 设计要点：
 *   1. 主题只切换 <html data-theme>，配色全部由 CSS 变量与覆盖规则承担；
 *   2. 图表颜色不能写死在 JS 里，否则浅色主题下会白底白线——
 *      所以提供 palette()，各页面在重绘时现取；
 *   3. 主题变化广播 'ldtheme' 事件，页面收到后重绘图表。
 */
(function (root) {
  'use strict';

  const KEY = 'logdet.theme';
  const THEMES = ['dark', 'light', 'paper'];
  const NAMES = { dark: '暗夜', light: '明亮', paper: '纸感' };

  // 图表的系列色：浅色主题必须改用深一档的色值，否则在白底上不可读
  const PALETTE = {
    dark: {
      cyan: '#22d3ee', violet: '#a78bfa', amber: '#fbbf24', red: '#f87171',
      green: '#34d399', blue: '#60a5fa', orange: '#fb923c', slate: '#94a3b8',
      indigo: '#818cf8', sequence: ['#f87171', '#fb923c', '#fbbf24', '#22d3ee', '#a78bfa', '#60a5fa']
    },
    light: {
      cyan: '#0891b2', violet: '#7c3aed', amber: '#d97706', red: '#dc2626',
      green: '#059669', blue: '#2563eb', orange: '#ea580c', slate: '#64748b',
      indigo: '#4f46e5', sequence: ['#dc2626', '#ea580c', '#d97706', '#0891b2', '#7c3aed', '#2563eb']
    },
    paper: {
      cyan: '#0e7490', violet: '#6d28d9', amber: '#b45309', red: '#b91c1c',
      green: '#047857', blue: '#1d4ed8', orange: '#c2410c', slate: '#57534e',
      indigo: '#4338ca', sequence: ['#b91c1c', '#c2410c', '#b45309', '#0e7490', '#6d28d9', '#1d4ed8']
    }
  };

  let current = 'dark';

  function read() {
    // 1) URL 参数优先：方便截图与分享（?theme=light）
    try {
      const q = new URLSearchParams(location.search).get('theme');
      if (q && THEMES.indexOf(q) >= 0) return q;
    } catch (e) { /* 忽略 */ }
    // 2) 上次选择
    try {
      const v = localStorage.getItem(KEY);
      if (v && THEMES.indexOf(v) >= 0) return v;
    } catch (e) { /* 隐私模式下无法读取，忽略 */ }
    // 未选择时跟随系统：系统是浅色就给明亮，否则暗夜
    try {
      if (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) return 'light';
    } catch (e) { /* 忽略 */ }
    return 'dark';
  }

  function apply(name, silent) {
    if (THEMES.indexOf(name) < 0) name = 'dark';
    current = name;
    document.documentElement.setAttribute('data-theme', name);
    // 同步 meta theme-color，避免移动端地址栏颜色割裂
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', name === 'dark' ? '#070b12' : name === 'light' ? '#f5f7fb' : '#faf8f4');
    try { localStorage.setItem(KEY, name); } catch (e) { /* 忽略 */ }
    paintSwitcher();
    if (!silent) {
      document.dispatchEvent(new CustomEvent('ldtheme', { detail: { theme: name } }));
    }
  }

  function set(name) { apply(name, false); }
  function cycle() {
    const i = THEMES.indexOf(current);
    apply(THEMES[(i + 1) % THEMES.length], false);
  }
  function palette() { return PALETTE[current] || PALETTE.dark; }

  /* ---------------------------------------------------------- 切换控件 */
  function paintSwitcher() {
    const box = document.getElementById('themeSw');
    if (!box) return;
    box.innerHTML = THEMES.map(t => `
      <button class="theme-btn ${t === current ? 'on' : ''}" data-theme-btn="${t}" title="切换到${NAMES[t]}主题">
        <i class="sw-dot t-${t}"></i>${NAMES[t]}
      </button>`).join('');
    Array.prototype.forEach.call(box.querySelectorAll('[data-theme-btn]'), btn => {
      btn.addEventListener('click', () => set(btn.dataset.themeBtn));
    });
  }

  function mount() { paintSwitcher(); }

  // 首帧就设好，避免先闪一下暗色
  apply(read(), true);

  document.addEventListener('DOMContentLoaded', () => {
    mount();
    // 系统主题变化时，若用户没手动选过则跟随
    try {
      window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', e => {
        let saved = null;
        try { saved = localStorage.getItem(KEY); } catch (err) { /* 忽略 */ }
        if (!saved) apply(e.matches ? 'light' : 'dark', false);
      });
    } catch (e) { /* 旧浏览器忽略 */ }
  });

  /* ------------------------------------------------------------ 对比度自检
   * 像素统计只能说明"有内容"，不能证明"浅底深字"。
   * 这里直接读浏览器计算样式，验证主题真的落到元素上。 */
  function audit() {
    const out = [];
    const cur = current;
    const isLight = cur !== 'dark';
    const parse = s => {
      const m = (String(s).match(/[\d.]+/g) || [0, 0, 0]).slice(0, 3).map(Number);
      return m.length === 3 ? m : [0, 0, 0];
    };
    const lum = c => (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255;
    const cs = el => el ? getComputedStyle(el) : null;

    out.push(['data-theme 已生效', document.documentElement.getAttribute('data-theme') === cur]);

    const bodyBg = lum(parse(cs(document.body).backgroundColor));
    out.push([isLight ? '页面底色为浅色' : '页面底色为深色',
      isLight ? bodyBg > 0.75 : bodyBg < 0.2, 'lum=' + bodyBg.toFixed(2)]);

    const card = document.querySelector('.card');
    if (card) {
      const cardBg = lum(parse(cs(card).backgroundColor));
      out.push([isLight ? '卡片底色为浅色' : '卡片底色为深色',
        isLight ? cardBg > 0.8 : cardBg < 0.3, 'lum=' + cardBg.toFixed(2)]);
    }

    const val = document.querySelector('.kpi .val');
    if (val) {
      const fg = lum(parse(cs(val).color));
      out.push([isLight ? '数值文字为深色' : '数值文字为浅色',
        isLight ? fg < 0.45 : fg > 0.55, 'lum=' + fg.toFixed(2)]);
    }

    const axis = document.querySelector('.c-axis');
    if (axis) {
      const fill = lum(parse(cs(axis).fill));
      out.push([isLight ? '图表坐标轴可读' : '图表坐标轴可读',
        isLight ? fill < 0.6 : fill > 0.3, 'lum=' + fill.toFixed(2)]);
    }

    return out.map(r => ({ name: r[0], ok: !!r[1], detail: r[2] || '' }));
  }

  root.LDTheme = {
    audit: audit,
    themes: THEMES, names: NAMES,
    current: () => current,
    set: set, cycle: cycle, palette: palette, mount: mount
  };
})(window);