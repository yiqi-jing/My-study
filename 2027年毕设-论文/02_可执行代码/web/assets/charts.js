/* LDChart —— 极简 SVG 图表（无依赖）
 * 只为这个演示页服务：折线/面积、环形、横条、分组柱、迷你折线。
 * 所有函数接收宿主元素，内部重建 innerHTML，支持 hover 提示。
 */
(function (root) {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  // 颜色不能写死：浅色主题需要深一档的色值，否则白底上几乎不可见。
  // 用 getter 延迟到调用时取值，主题切换后重新渲染即生效。
  function pal() {
    return (window.LDTheme && window.LDTheme.palette()) || {
      cyan: '#22d3ee', violet: '#a78bfa', amber: '#fbbf24', red: '#f87171',
      green: '#34d399', slate: '#64748b', blue: '#60a5fa'
    };
  }
  const P = {
    get cyan() { return pal().cyan; },
    get violet() { return pal().violet; },
    get amber() { return pal().amber; },
    get red() { return pal().red; },
    get green() { return pal().green; },
    get slate() { return pal().slate; },
    get blue() { return pal().blue; }
  };

  function esc(s) {
    return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }
  function nf(n) {
    if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e4) return (n / 1e3).toFixed(1) + 'k';
    return String(n);
  }
  function niceMax(v) {
    if (v <= 5) return 5;
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    const m = v / p;
    const step = m <= 1.2 ? 1.2 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10;
    return step * p;
  }

  /* ---------------------------------------------------------------- 折线 */
  function line(el, o) {
    if (!el) return;
    const w = Math.max(280, el.clientWidth || 640);
    const h = o.height || 220;
    const pad = { l: 38, r: 14, t: 16, b: 24 };
    const labels = o.labels || [];
    const series = o.series || [];
    const n = Math.max(labels.length, 1);
    let max = 0;
    series.forEach(s => s.data.forEach(v => { if (v > max) max = v; }));
    max = niceMax(max * 1.15) || 10;
    const iw = w - pad.l - pad.r;
    const ih = h - pad.t - pad.b;
    const X = i => pad.l + (n <= 1 ? iw / 2 : (i / (n - 1)) * iw);
    const Y = v => pad.t + ih - (v / max) * ih;

    let g = '';
    for (let k = 0; k <= 3; k++) {
      const y = pad.t + (ih / 3) * k;
      const val = Math.round(max - (max / 3) * k);
      g += `<line x1="${pad.l}" y1="${y}" x2="${w - pad.r}" y2="${y}" class="c-grid"/>`;
      g += `<text x="${pad.l - 8}" y="${y + 4}" class="c-axis" text-anchor="end">${nf(val)}</text>`;
    }
    // x 轴标签（最多 8 个）
    const step = Math.max(1, Math.ceil(n / 8));
    for (let i = 0; i < n; i += step) {
      g += `<text x="${X(i)}" y="${h - 6}" class="c-axis" text-anchor="middle">${esc(labels[i] || '')}</text>`;
    }

    let paths = '';
    series.forEach((s, si) => {
      const id = 'grad' + Math.random().toString(36).slice(2, 8);
      const d = s.data.map((v, i) => (i ? 'L' : 'M') + X(i).toFixed(1) + ',' + Y(v).toFixed(1)).join(' ');
      if (s.area !== false) {
        const area = `${d} L${X(n - 1).toFixed(1)},${pad.t + ih} L${X(0).toFixed(1)},${pad.t + ih} Z`;
        paths += `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${s.color}" stop-opacity=".30"/>
          <stop offset="100%" stop-color="${s.color}" stop-opacity="0"/></linearGradient></defs>
          <path d="${area}" fill="url(#${id})"/>`;
      }
      paths += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2"
        stroke-linejoin="round" stroke-linecap="round" class="c-line" style="animation-delay:${si * 90}ms"/>`;
      s.data.forEach((v, i) => {
        if (i === n - 1) paths += `<circle cx="${X(i)}" cy="${Y(v)}" r="3.5" fill="${s.color}" class="c-dot"/>`;
      });
    });

    el.innerHTML = `<svg width="${w}" height="${h}" class="c-svg">
      ${g}<g class="c-paths">${paths}</g>
      <g class="c-hover" style="display:none">
        <line class="c-guide" y1="${pad.t}" y2="${pad.t + ih}" stroke="#475569" stroke-dasharray="3 3"/>
        <rect class="c-hr" width="${iw}" height="${ih}" x="${pad.l}" y="${pad.t}" fill="transparent"/>
      </g></svg>
      <div class="c-tip" style="display:none"></div>`;

    const svg = el.querySelector('svg');
    const tip = el.querySelector('.c-tip');
    const hover = el.querySelector('.c-hover');
    const guide = el.querySelector('.c-guide');
    const rect = el.querySelector('.c-hr');

    el.onmousemove = ev => {
      const r = svg.getBoundingClientRect();
      const x = ev.clientX - r.left;
      if (x < pad.l || x > w - pad.r) { el.onmouseleave(); return; }
      const idx = Math.round(((x - pad.l) / iw) * (n - 1));
      const i = Math.max(0, Math.min(n - 1, idx));
      hover.style.display = '';
      guide.setAttribute('x1', X(i)); guide.setAttribute('x2', X(i));
      const rows = series.map(s => `<i style="background:${s.color}"></i>${esc(s.name)} <b>${nf(s.data[i] || 0)}</b>`).join('<br>');
      tip.innerHTML = `<em>${esc(labels[i] || '')}</em>${rows}`;
      tip.style.display = '';
      const tw = tip.offsetWidth || 120;
      tip.style.left = Math.min(Math.max(X(i) - tw / 2, 4), w - tw - 4) + 'px';
      tip.style.top = '4px';
    };
    el.onmouseleave = () => {
      if (hover) hover.style.display = 'none';
      if (tip) tip.style.display = 'none';
    };
  }

  /* ---------------------------------------------------------------- 环形 */
  function donut(el, o) {
    if (!el) return;
    const size = o.size || 168;
    const r = size / 2 - 12;
    const cx = size / 2, cy = size / 2;
    const total = o.items.reduce((a, b) => a + b.value, 0) || 1;
    let a0 = -Math.PI / 2, s = '';
    o.items.forEach(it => {
      const ang = (it.value / total) * Math.PI * 2;
      const a1 = a0 + ang;
      const large = ang > Math.PI ? 1 : 0;
      const x0 = cx + r * Math.cos(a0), y0 = cy + r * Math.sin(a0);
      const x1 = cx + r * Math.cos(a1), y1 = cy + r * Math.sin(a1);
      s += `<path d="M${x0.toFixed(2)},${y0.toFixed(2)} A${r},${r} 0 ${large} 1 ${x1.toFixed(2)},${y1.toFixed(2)}"
        fill="none" stroke="${it.color}" stroke-width="14" stroke-linecap="butt" class="c-arc"/>`;
      a0 = a1;
    });
    const center = o.center || { value: total, label: '条' };
    el.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" class="c-svg">
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="rgba(148,163,184,.12)" stroke-width="14"/>
      ${s}
      <text x="${cx}" y="${cy - 2}" text-anchor="middle" class="c-center-v">${esc(center.value)}</text>
      <text x="${cx}" y="${cy + 18}" text-anchor="middle" class="c-center-l">${esc(center.label)}</text>
    </svg>`;
  }

  /* ---------------------------------------------------------- 横向条形 */
  function hbars(el, o) {
    if (!el) return;
    const items = o.items || [];
    const max = o.max || Math.max.apply(null, items.map(i => i.value).concat([1]));
    el.innerHTML = items.map((it, i) => {
      const pct = Math.max(2, (it.value / max) * 100);
      return `<div class="hb-row" style="animation-delay:${i * 60}ms">
        <span class="hb-label">${esc(it.label)}</span>
        <span class="hb-track"><span class="hb-fill" style="width:${pct}%;background:${it.color}"></span></span>
        <span class="hb-val">${nf(it.value)}</span>
      </div>`;
    }).join('');
  }

  /* ---------------------------------------------------------- 分组柱状 */
  function grouped(el, o) {
    if (!el) return;
    const w = Math.max(320, el.clientWidth || 720);
    const h = o.height || 260;
    const pad = { l: 44, r: 12, t: 18, b: 34 };
    const groups = o.groups || [];
    const series = o.series || [];
    let max = 0;
    series.forEach(s => s.data.forEach(v => { if (v > max) max = v; }));
    max = niceMax(max * 1.1);
    const iw = w - pad.l - pad.r;
    const ih = h - pad.t - pad.b;
    const gw = iw / groups.length;
    const bw = Math.min(26, (gw - 18) / series.length);
    let s = '';
    for (let k = 0; k <= 3; k++) {
      const y = pad.t + (ih / 3) * k;
      s += `<line x1="${pad.l}" y1="${y}" x2="${w - pad.r}" y2="${y}" class="c-grid"/>`;
      s += `<text x="${pad.l - 8}" y="${y + 4}" class="c-axis" text-anchor="end">${nf(Math.round(max - (max / 3) * k))}</text>`;
    }
    groups.forEach((gname, gi) => {
      const gx = pad.l + gi * gw;
      s += `<text x="${gx + gw / 2}" y="${h - 12}" class="c-axis" text-anchor="middle">${esc(gname)}</text>`;
      series.forEach((ser, si) => {
        const v = ser.data[gi] || 0;
        const bh = Math.max(2, (v / max) * ih);
        const x = gx + gw / 2 - (series.length * bw) / 2 + si * bw;
        s += `<rect x="${x + 2}" y="${pad.t + ih - bh}" width="${bw - 4}" height="${bh}"
          rx="3" fill="${ser.color}" class="c-bar" style="animation-delay:${gi * 70 + si * 40}ms">
          <title>${esc(ser.name)} ${esc(gname)}: ${v}</title></rect>`;
        if (o.showValue) {
          s += `<text x="${x + bw / 2}" y="${pad.t + ih - bh - 5}" class="c-axis" text-anchor="middle">${nf(v)}</text>`;
        }
      });
    });
    el.innerHTML = `<svg width="${w}" height="${h}" class="c-svg">${s}</svg>`;
  }

  /* ---------------------------------------------------------- 迷你折线 */
  function spark(el, o) {
    if (!el) return;
    const w = el.clientWidth || 120, h = o.height || 34;
    const data = o.data || [];
    const max = Math.max.apply(null, data.concat([1]));
    const min = Math.min.apply(null, data.concat([0]));
    const X = i => (i / Math.max(1, data.length - 1)) * (w - 2) + 1;
    const Y = v => h - 3 - ((v - min) / Math.max(1, max - min)) * (h - 6);
    const d = data.map((v, i) => (i ? 'L' : 'M') + X(i).toFixed(1) + ',' + Y(v).toFixed(1)).join(' ');
    el.innerHTML = `<svg width="${w}" height="${h}" class="c-svg">
      <path d="${d}" fill="none" stroke="${o.color || P.cyan}" stroke-width="1.6" stroke-linecap="round"/>
    </svg>`;
  }

  root.LDChart = { line, donut, hbars, grouped, spark, palette: P, nf };
})(window);
