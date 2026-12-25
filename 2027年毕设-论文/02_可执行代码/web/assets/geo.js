/* LDGeo —— 溯源地图的演示用离线地理归属层
 * ---------------------------------------------------------------------------
 * 说明：本文件不是真实 GeoIP 数据库，只是高保真原型的「归因字段」替身。
 *   - 演示数据里的攻击源用的是 RFC1918 内网地址（10.0.66.0/24 等），
 *     公网地理库无法也不应该为它们做真实定位；
 *   - 这里为每个模拟源给出一条固定的「情报归属」记录（国家 / 城市 / 经纬度 /
 *     ASN / 置信度），让溯源地图可以完整演示「源 → 目标」的交互形态；
 *   - 接入真实系统时，用 GeoIP2 / 威胁情报库按 ip 查库替换 originOf() 即可，
 *     字段名保持不变（country / city / lat / lon / asn / org / confidence）。
 *   - 世界地图轮廓来自 Natural Earth 110m（见 world-map.js）。
 */
(function (root) {
  'use strict';

  /* 防护目标：本机部署的 Web 靶站。坐标是演示用“站点位置”，生产环境应读站点配置。 */
  const TARGET = {
    id: 'target-web',
    name: 'Web 靶站',
    host: '127.0.0.1:8080',
    path: 'nginx :8080 → Flask :8000',
    city: '杭州',
    country: 'China',
    countryZh: '中国',
    continent: '亚洲',
    lat: 30.2741,
    lon: 120.1551,
    note: '宿主机部署 · 演示坐标'
  };

  const COUNTRY_ZH = {
    'China': '中国', 'Netherlands': '荷兰', 'Russia': '俄罗斯',
    'United States of America': '美国', 'Brazil': '巴西', 'Vietnam': '越南',
    'Singapore': '新加坡', 'Germany': '德国', 'India': '印度',
    'Romania': '罗马尼亚', 'Turkey': '土耳其', 'Japan': '日本',
    'South Korea': '韩国', 'United Kingdom': '英国', 'France': '法国',
    'Canada': '加拿大', 'Australia': '澳大利亚', 'Indonesia': '印度尼西亚',
    'Thailand': '泰国', 'Malaysia': '马来西亚', 'Philippines': '菲律宾',
    'South Africa': '南非', 'Mexico': '墨西哥', 'Argentina': '阿根廷',
    'Iran': '伊朗', 'Italy': '意大利', 'Spain': '西班牙', 'Poland': '波兰'
  };

  /* 与 sim.js 的 6 条定向攻击链 + 4 个持续扫描器一一对应，保证刷新后点位的语义稳定。 */
  const NAMED = {
    '10.0.66.200': { country: 'Netherlands', city: '阿姆斯特丹', lat: 52.3676, lon: 4.9041, asn: 'AS64512', org: 'NL-DEMO-CLOUD', role: '云主机跳板', continent: '欧洲', confidence: 0.91 },
    '10.0.66.201': { country: 'Russia', city: '莫斯科', lat: 55.7558, lon: 37.6173, asn: 'AS64513', org: 'RU-DEMO-VPS', role: 'VPS 跳板', continent: '欧洲', confidence: 0.84 },
    '10.0.66.202': { country: 'United States of America', city: '洛杉矶', lat: 34.0522, lon: -118.2437, asn: 'AS64514', org: 'US-DEMO-HOSTING', role: '云主机', continent: '北美洲', confidence: 0.88 },
    '10.0.66.203': { country: 'Brazil', city: '圣保罗', lat: -23.5505, lon: -46.6333, asn: 'AS64515', org: 'BR-DEMO-TELECOM', role: '宽带代理', continent: '南美洲', confidence: 0.79 },
    '10.0.66.204': { country: 'Vietnam', city: '胡志明市', lat: 10.8231, lon: 106.6297, asn: 'AS64516', org: 'VN-DEMO-BROADBAND', role: '宽带代理', continent: '亚洲', confidence: 0.75 },
    '10.0.66.205': { country: 'Singapore', city: '新加坡', lat: 1.3521, lon: 103.8198, asn: 'AS64517', org: 'SG-DEMO-CLOUD', role: '云主机跳板', continent: '亚洲', confidence: 0.90 },
    '10.0.66.21': { country: 'Germany', city: '法兰克福', lat: 50.1109, lon: 8.6821, asn: 'AS64518', org: 'DE-DEMO-HOSTING', role: '持续扫描器', continent: '欧洲', confidence: 0.80 },
    '10.0.66.34': { country: 'India', city: '孟买', lat: 19.0760, lon: 72.8777, asn: 'AS64519', org: 'IN-DEMO-TELECOM', role: '持续扫描器', continent: '亚洲', confidence: 0.72 },
    '10.0.66.88': { country: 'Romania', city: '布加勒斯特', lat: 44.4268, lon: 26.1025, asn: 'AS64520', org: 'RO-DEMO-HOSTING', role: '持续扫描器', continent: '欧洲', confidence: 0.70 },
    '10.0.77.13': { country: 'Turkey', city: '伊斯坦布尔', lat: 41.0082, lon: 28.9784, asn: 'AS64521', org: 'TR-DEMO-VPS', role: '持续扫描器', continent: '亚洲', confidence: 0.68 }
  };

  /* 由实时流 / 注入攻击新产生的 10.0.66.x 地址：按 IP 稳定散列到这些演示归属槽。 */
  const POOL = [
    { country: 'Japan', city: '东京', lat: 35.6762, lon: 139.6503, asn: 'AS64522', org: 'JP-DEMO-VPS', role: 'VPS 跳板', continent: '亚洲', confidence: 0.81 },
    { country: 'South Korea', city: '首尔', lat: 37.5665, lon: 126.9780, asn: 'AS64523', org: 'KR-DEMO-BROADBAND', role: '宽带代理', continent: '亚洲', confidence: 0.76 },
    { country: 'United Kingdom', city: '伦敦', lat: 51.5074, lon: -0.1278, asn: 'AS64524', org: 'GB-DEMO-CLOUD', role: '云主机', continent: '欧洲', confidence: 0.83 },
    { country: 'France', city: '巴黎', lat: 48.8566, lon: 2.3522, asn: 'AS64525', org: 'FR-DEMO-HOSTING', role: '云主机', continent: '欧洲', confidence: 0.78 },
    { country: 'Canada', city: '多伦多', lat: 43.6532, lon: -79.3832, asn: 'AS64526', org: 'CA-DEMO-BROADBAND', role: '宽带代理', continent: '北美洲', confidence: 0.74 },
    { country: 'Australia', city: '悉尼', lat: -33.8688, lon: 151.2093, asn: 'AS64527', org: 'AU-DEMO-CLOUD', role: '云主机', continent: '大洋洲', confidence: 0.82 },
    { country: 'Indonesia', city: '雅加达', lat: -6.2088, lon: 106.8456, asn: 'AS64528', org: 'ID-DEMO-TELECOM', role: '宽带代理', continent: '亚洲', confidence: 0.71 },
    { country: 'Thailand', city: '曼谷', lat: 13.7563, lon: 100.5018, asn: 'AS64529', org: 'TH-DEMO-TELECOM', role: '宽带代理', continent: '亚洲', confidence: 0.69 },
    { country: 'Malaysia', city: '吉隆坡', lat: 3.1390, lon: 101.6869, asn: 'AS64530', org: 'MY-DEMO-VPS', role: 'VPS 跳板', continent: '亚洲', confidence: 0.73 },
    { country: 'Philippines', city: '马尼拉', lat: 14.5995, lon: 120.9842, asn: 'AS64531', org: 'PH-DEMO-TELECOM', role: '宽带代理', continent: '亚洲', confidence: 0.67 },
    { country: 'South Africa', city: '约翰内斯堡', lat: -26.2041, lon: 28.0473, asn: 'AS64532', org: 'ZA-DEMO-HOSTING', role: '云主机', continent: '非洲', confidence: 0.72 },
    { country: 'Mexico', city: '墨西哥城', lat: 19.4326, lon: -99.1332, asn: 'AS64533', org: 'MX-DEMO-TELECOM', role: '宽带代理', continent: '北美洲', confidence: 0.66 },
    { country: 'Argentina', city: '布宜诺斯艾利斯', lat: -34.6037, lon: -58.3816, asn: 'AS64534', org: 'AR-DEMO-TELECOM', role: '宽带代理', continent: '南美洲', confidence: 0.65 },
    { country: 'Iran', city: '德黑兰', lat: 35.6892, lon: 51.3890, asn: 'AS64535', org: 'IR-DEMO-VPS', role: 'VPS 跳板', continent: '亚洲', confidence: 0.64 },
    { country: 'Italy', city: '米兰', lat: 45.4642, lon: 9.1900, asn: 'AS64536', org: 'IT-DEMO-HOSTING', role: '云主机', continent: '欧洲', confidence: 0.77 },
    { country: 'Spain', city: '马德里', lat: 40.4168, lon: -3.7038, asn: 'AS64537', org: 'ES-DEMO-TELECOM', role: '宽带代理', continent: '欧洲', confidence: 0.70 },
    { country: 'Poland', city: '华沙', lat: 52.2297, lon: 21.0122, asn: 'AS64538', org: 'PL-DEMO-VPS', role: 'VPS 跳板', continent: '欧洲', confidence: 0.70 }
  ];

  /* 10.0.12.0/24 是 sim 的正常办公流量网段；模型偶尔把它们报成异常，
   * 这些地址只能归到“内网主机 · 待核实”，不能当境外攻击源。 */
  const INTERNAL = {
    country: 'China', city: '杭州 · 内网', lat: 30.2741, lon: 120.1551,
    asn: '—', org: '内网办公网段 10.0.12.0/24', role: '内网主机 · 待核实',
    continent: '亚洲', confidence: 0.32, internal: true
  };

  function h32(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }

  const cache = new Map();

  function originOf(ip) {
    if (cache.has(ip)) return cache.get(ip);
    let o;
    if (NAMED[ip]) o = Object.assign({}, NAMED[ip]);
    else if (/^10\.0\.12\./.test(ip)) {
      const h = h32(ip);
      o = Object.assign({}, INTERNAL, {
        lat: INTERNAL.lat + ((h % 17) - 8) * 0.02,
        lon: INTERNAL.lon + (((h >>> 5) % 17) - 8) * 0.03
      });
    } else {
      o = Object.assign({}, POOL[h32(ip) % POOL.length]);
    }
    o = Object.assign({}, o, { ip: ip, countryZh: COUNTRY_ZH[o.country] || o.country });
    cache.set(ip, o);
    return o;
  }

  /* 球面距离（公里），用于「来源 → 目标」的直线距离提示。 */
  function distanceKm(a, b) {
    const R = 6371;
    const dLat = (b.lat - a.lat) * Math.PI / 180;
    let dLon = (b.lon - a.lon) * Math.PI / 180;
    if (dLon > Math.PI) dLon -= 2 * Math.PI;
    if (dLon < -Math.PI) dLon += 2 * Math.PI;
    const s = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(a.lat * Math.PI / 180) * Math.cos(b.lat * Math.PI / 180) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(s))));
  }

  root.LDGeo = {
    TARGET: TARGET,
    COUNTRY_ZH: COUNTRY_ZH,
    originOf: originOf,
    distanceKm: distanceKm
  };
})(window);
