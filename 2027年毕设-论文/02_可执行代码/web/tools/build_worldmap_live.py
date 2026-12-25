# 运行位置：宿主机（生成离线世界地图数据）
# -*- coding: utf-8 -*-
"""从 world-atlas (Natural Earth 110m) 生成离线世界地图数据 02_可执行代码/web/assets/world-map.js
数据源: ../tools/countries-110m.json = world-atlas@2 countries-110m.json (ISC)
原始: Natural Earth 1:110m Cultural Vectors — Admin 0 Countries (public domain)
说明: 以 0° 为中央经线（全球覆盖），Natural Earth I 投影；对跨日界线/边界多边形做裁剪。
"""
import json, math, sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
SRC = HERE / 'countries-110m.json'
OUT = ROOT / 'assets' / 'world-map-live.js'
CENTER = 0.0
DROP = {'Antarctica'}


def decode_arcs(topo):
    sc = topo['transform']['scale']; tr = topo['transform']['translate']
    arcs = []
    for arc in topo['arcs']:
        x = y = 0; pts = []
        for dx, dy in arc:
            x += dx; y += dy
            pts.append((x * sc[0] + tr[0], y * sc[1] + tr[1]))
        arcs.append(pts)
    return arcs


def ring_from_arcs(arcs, idxs):
    out = []
    for i in idxs:
        pts = list(reversed(arcs[~i])) if i < 0 else arcs[i]
        if out: pts = pts[1:]
        out.extend(pts)
    return out


def unwrap(ring):
    """沿环消掉 ±360 的经度跳变，返回连续经度。"""
    out = [(ring[0][0], ring[0][1])]; off = 0.0
    for i in range(1, len(ring)):
        d = ring[i][0] - ring[i-1][0]
        if d > 180: off -= 360
        elif d < -180: off += 360
        out.append((ring[i][0] + off, ring[i][1]))
    return out


def clip_edge(pts, bound, keep_ge):
    """Sutherland-Hodgman: 用竖直线 lon=bound 裁环。"""
    if not pts: return []
    out = []
    prev = pts[-1]
    pin = (prev[0] >= bound) if keep_ge else (prev[0] <= bound)
    for cur in pts:
        cin = (cur[0] >= bound) if keep_ge else (cur[0] <= bound)
        if cin != pin:
            # 边与竖直线相交，按经度线性插值纬度
            if cur[0] != prev[0]:
                t = (bound - prev[0]) / (cur[0] - prev[0])
                out.append((bound, prev[1] + t * (cur[1] - prev[1])))
        if cin:
            out.append(cur)
        prev, pin = cur, cin
    return out


def clip_ring(ring, lo=-180.0, hi=180.0):
    r = clip_edge(ring, lo, True)
    r = clip_edge(r, hi, False)
    # 去重相邻重合点
    out = []
    for p in r:
        if not out or abs(p[0]-out[-1][0]) > 1e-9 or abs(p[1]-out[-1][1]) > 1e-9:
            out.append(p)
    if len(out) > 1 and abs(out[0][0]-out[-1][0]) < 1e-9 and abs(out[0][1]-out[-1][1]) < 1e-9:
        out.pop()
    return out


def ne1(lon, lat):
    """Natural Earth I 投影（d3-geo 的 geoNaturalEarth1 多项式）。"""
    lam = math.radians(lon); phi = math.radians(lat)
    p2 = phi * phi; p4 = p2 * p2
    x = lam * (0.8707 - 0.131979 * p2 + p4 * (-0.013791 + p4 * (0.003971 * p2 - 0.001529 * p4)))
    y = phi * (1.007226 + p2 * (0.015085 + p4 * (-0.044475 + 0.028874 * p2 - 0.005916 * p4)))
    return x, y


def main():
    topo = json.loads(SRC.read_text(encoding='utf-8'))
    arcs = decode_arcs(topo)
    geoms = topo['objects']['countries']['geometries']

    # 1) 解码 / 反绕 / 平移到以 CENTER 为中心的 360° 窗口 / 裁剪
    shapes = []
    for g in geoms:
        name = g['properties'].get('name') or g.get('id')
        if name in DROP: continue
        polys = [g['arcs']] if g['type'] == 'Polygon' else g['arcs']
        out_polys = []
        for poly in polys:
            rings = [unwrap(ring_from_arcs(arcs, ringarcs)) for ringarcs in poly]
            if not rings: continue
            xs = [p[0] for p in rings[0]]
            cx = (min(xs) + max(xs)) / 2
            shift = round((CENTER - cx) / 360) * 360
            rings = [[(p[0] + shift, p[1]) for p in r] for r in rings]
            clipped = []
            for r in rings:
                c = clip_ring(r, CENTER - 180, CENTER + 180)
                if len(c) >= 3: clipped.append(c)
            if clipped: out_polys.append(clipped)
        if out_polys: shapes.append((name, out_polys))

    # 2) 投影 + 求联合包围盒（不把经纬度截面算进去）
    proj = []
    for name, polys in shapes:
        pp = []
        for poly in polys:
            rr = []
            for r in poly:
                rr.append([ne1(lon - CENTER, lat) for lon, lat in r])
            pp.append(rr)
        proj.append((name, pp))
    xs = [p[0] for _, pp in proj for poly in pp for r in poly for p in r]
    ys = [p[1] for _, pp in proj for poly in pp for r in poly for p in r]
    xmin, xmax, ymin, ymax = min(xs), max(xs), min(ys), max(ys)
    # 南缘下探到 82°S：Buenos Aires → Hangzhou 的大圆航线最低约 -76.6°，
    # 若按国家轮廓的 ymin 裁剪会被地图底边截断；只增加底部空白与网格，不改国家坐标。
    ymin = min(ymin, ne1(0.0, -82.0)[1])
    W = 1000; PAD = 8
    scale = (W - 2 * PAD) / (xmax - xmin)
    H = int(round((ymax - ymin) * scale + 2 * PAD))

    def xy(p):
        return (round((p[0] - xmin) * scale + PAD, 1), round((ymax - p[1]) * scale + PAD, 1))

    countries = {}
    total_pts = 0
    for name, pp in proj:
        parts = []
        for poly in pp:
            for r in poly:
                pts = [xy(p) for p in r]
                total_pts += len(pts)
                parts.append('M' + ' '.join(('%.1f,%.1f' % p) for p in pts) + 'Z')
        countries[name] = ''.join(parts)

    header = (
        '/* 离线世界地图轮廓 —— 自动生成，勿手改。\n'
        ' * 数据源: Natural Earth 1:110m Admin 0 Countries (public domain)\n'
        ' *         via world-atlas@2 countries-110m.json (ISC) https://github.com/topojson/world-atlas\n'
        ' * 处理: 中央经线 0°（全球覆盖）；Natural Earth I 投影；在 ±180° 窗口内做经度裁剪；南缘扩展到 82°S。\n'
        ' * 生成脚本: 02_可执行代码/web/tools/build_worldmap_live.py\n'
        ' */\n'
    )
    body = {
        'source': 'Natural Earth 1:110m via world-atlas@2 (ISC)',
        'centerLon': CENTER, 'width': W, 'height': H,
        'extent': {'xmin': xmin, 'xmax': xmax, 'ymin': ymin, 'ymax': ymax, 'scale': scale, 'pad': PAD},
        'countries': countries,
    }
    js = header + 'window.LDWorldMap = window.LDWorldMap || {};\n'
    js += 'Object.assign(window.LDWorldMap, ' + json.dumps(body, ensure_ascii=False) + ');\n'
    js += '''
/* 运行期投影：与生成时的缩放保持一致；输入经纬度，输出世界地图 viewBox 坐标。 */
(function (W) {
  'use strict';
  var d = Math.PI / 180;
  var ex = W.extent;
  W.project = function (lon, lat) {
    var lam = (lon - W.centerLon) * d;
    var phi = lat * d;
    var p2 = phi * phi, p4 = p2 * p2;
    var x = lam * (0.8707 - 0.131979 * p2 + p4 * (-0.013791 + p4 * (0.003971 * p2 - 0.001529 * p4)));
    var y = phi * (1.007226 + p2 * (0.015085 + p4 * (-0.044475 + 0.028874 * p2 - 0.005916 * p4)));
    return [(x - ex.xmin) * ex.scale + ex.pad, (ex.ymax - y) * ex.scale + ex.pad];
  };
})(window.LDWorldMap);
'''
    OUT.write_text(js, encoding='utf-8')
    print('countries', len(countries), 'H', H, 'points', total_pts)
    print('size', OUT.stat().st_size)


if __name__ == '__main__':
    main()