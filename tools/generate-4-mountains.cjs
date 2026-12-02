const fs = require('fs');

const scratch = 'C:/Users/tlsej/.gemini/antigravity/brain/37931aa6-ae9b-46ef-aed3-07801012c735/scratch';
const assetsDir = 'C:/user kim/tlsej/codex-practice/supabase-auth-app-v3/android/eco-trekking/assets';

function distM(a, b) {
  const latRad = ((a[1] + b[1]) * 0.5 * Math.PI) / 180;
  return 111195 * Math.hypot((a[0] - b[0]) * Math.cos(latRad), a[1] - b[1]);
}

function densifySegment(a, b, maxStep = 40) {
  const d = distM(a, b);
  if (d <= maxStep) return [a, b];
  const n = Math.ceil(d / maxStep);
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  return out;
}

// Simplify polyline slightly (3.5m tolerance) to keep JSON crisp & compact while preserving exact endpoints
function rdpSimplify(pts, epsMeters = 3.5) {
  if (pts.length <= 2) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop();
    if (e - s <= 1) continue;
    const A = pts[s], B = pts[e];
    const cosLat = Math.cos(((A[1] + B[1]) * 0.5 * Math.PI) / 180);
    const ax = A[0] * cosLat * 111195, ay = A[1] * 111195;
    const bx = B[0] * cosLat * 111195, by = B[1] * 111195;
    const vx = bx - ax, vy = by - ay;
    const len2 = vx * vx + vy * vy;
    let maxD = -1, idx = -1;
    for (let i = s + 1; i < e; i++) {
      const px = pts[i][0] * cosLat * 111195, py = pts[i][1] * 111195;
      let t = len2 > 0 ? ((px - ax) * vx + (py - ay) * vy) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      const d = Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (maxD > epsMeters && idx !== -1) {
      keep[idx] = 1;
      stack.push([s, idx], [idx, e]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

function buildGraph(polylines, snapMeters = 32) {
  const denseLines = polylines.map((line) => {
    const res = [];
    for (let i = 0; i < line.length; i++) {
      if (i === 0) res.push(line[0]);
      else {
        const seg = densifySegment(line[i - 1], line[i], 38);
        for (let k = 1; k < seg.length; k++) res.push(seg[k]);
      }
    }
    return res;
  });

  const cellDeg = 0.00022;
  const grid = new Map();
  const nodes = [];
  const adj = [];

  function getOrCreateNode(pt) {
    const gx = Math.floor(pt[0] / cellDeg);
    const gy = Math.floor(pt[1] / cellDeg);
    let bestIdx = -1, bestD = 7.5;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const list = grid.get(`${gx + dx},${gy + dy}`);
        if (!list) continue;
        for (const idx of list) {
          const d = distM(pt, nodes[idx]);
          if (d < bestD) { bestD = d; bestIdx = idx; }
        }
      }
    }
    if (bestIdx !== -1) return bestIdx;
    const idx = nodes.length;
    nodes.push([Number(pt[0].toFixed(7)), Number(pt[1].toFixed(7))]);
    adj.push(new Map());
    const key = `${gx},${gy}`;
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(idx);
    return idx;
  }

  function addEdge(u, v, penalty = 1.0) {
    if (u === v) return;
    const d = distM(nodes[u], nodes[v]) * penalty;
    const prev = adj[u].get(v);
    if (prev === undefined || d < prev) {
      adj[u].set(v, d);
      adj[v].set(u, d);
    }
  }

  for (const line of denseLines) {
    let prev = -1;
    for (const pt of line) {
      const cur = getOrCreateNode(pt);
      if (prev !== -1 && cur !== prev) addEdge(prev, cur, 1.0);
      prev = cur;
    }
  }

  const snapCells = Math.ceil(snapMeters / 20);
  for (let i = 0; i < nodes.length; i++) {
    const gx = Math.floor(nodes[i][0] / cellDeg);
    const gy = Math.floor(nodes[i][1] / cellDeg);
    for (let dx = -snapCells; dx <= snapCells; dx++) {
      for (let dy = -snapCells; dy <= snapCells; dy++) {
        const list = grid.get(`${gx + dx},${gy + dy}`);
        if (!list) continue;
        for (const j of list) {
          if (j <= i || adj[i].has(j)) continue;
          const d = distM(nodes[i], nodes[j]);
          if (d <= snapMeters) addEdge(i, j, 1.35);
        }
      }
    }
  }

  function nearestNode(coord, maxDist = 400) {
    let best = -1, bestD = maxDist;
    for (let i = 0; i < nodes.length; i++) {
      const d = distM(coord, nodes[i]);
      if (d < bestD) { bestD = d; best = i; }
    }
    if (best === -1) throw new Error('No trail node near ' + JSON.stringify(coord));
    return best;
  }

  function shortestPath(startIdx, endIdx) {
    if (startIdx === endIdx) return [startIdx];
    const dist = new Float64Array(nodes.length).fill(Infinity);
    const prev = new Int32Array(nodes.length).fill(-1);
    dist[startIdx] = 0;
    const heap = [[0, startIdx]];
    const push = (item) => {
      heap.push(item);
      let i = heap.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heap[p][0] <= heap[i][0]) break;
        [heap[p], heap[i]] = [heap[i], heap[p]];
        i = p;
      }
    };
    const pop = () => {
      const top = heap[0], last = heap.pop();
      if (heap.length > 0) {
        heap[0] = last;
        let i = 0;
        while (true) {
          let l = i * 2 + 1, r = l + 1, s = i;
          if (l < heap.length && heap[l][0] < heap[s][0]) s = l;
          if (r < heap.length && heap[r][0] < heap[s][0]) s = r;
          if (s === i) break;
          [heap[i], heap[s]] = [heap[s], heap[i]];
          i = s;
        }
      }
      return top;
    };
    while (heap.length) {
      const [d, u] = pop();
      if (u === endIdx) break;
      if (d > dist[u]) continue;
      for (const [v, w] of adj[u]) {
        const nd = d + w;
        if (nd < dist[v]) { dist[v] = nd; prev[v] = u; push([nd, v]); }
      }
    }
    if (!Number.isFinite(dist[endIdx])) throw new Error(`Disconnected ${startIdx} -> ${endIdx}`);
    const out = [];
    for (let cur = endIdx; cur !== -1; cur = prev[cur]) out.push(cur);
    out.reverse();
    return out;
  }

  function routeFromStops(placeCoords, stopIds, kind) {
    const nodeIdxs = stopIds.map((id) => nearestNode(placeCoords[id]));
    if ((kind === 'loop' || kind === 'outAndBack') && nodeIdxs[0] !== nodeIdxs[nodeIdxs.length - 1]) {
      throw new Error('Loop/outAndBack start and end place must match');
    }
    const pts = [];
    const stops = [];
    let cumMeters = 0;
    for (let k = 0; k < nodeIdxs.length; k++) {
      if (k === 0) {
        pts.push(nodes[nodeIdxs[0]]);
        stops.push({ place: stopIds[0], pointIndex: 0 });
      } else {
        const legIdx = shortestPath(nodeIdxs[k - 1], nodeIdxs[k]);
        const rawLeg = legIdx.map((idx) => nodes[idx]);
        const simpLeg = rdpSimplify(rawLeg, 2.5);
        for (let m = 1; m < simpLeg.length; m++) {
          cumMeters += distM(pts[pts.length - 1], simpLeg[m]);
          pts.push(simpLeg[m]);
        }
        stops.push({
          place: stopIds[k],
          pointIndex: pts.length - 1,
          arrivalMeters: Math.round(cumMeters),
          arrivalMinutes: Math.max(5, Math.round(cumMeters / 42)),
        });
      }
    }
    if (kind === 'loop' || kind === 'outAndBack') {
      pts[pts.length - 1] = [pts[0][0], pts[0][1]];
    }
    return {
      points: pts,
      stops,
      distanceMeters: Math.round(cumMeters),
      durationMinutes: Math.max(15, Math.round(cumMeters / 42)),
    };
  }

  return { routeFromStops };
}

function computeBbox(lines) {
  let x0 = 999, y0 = 999, x1 = -999, y1 = -999;
  for (const l of lines) {
    for (const [x, y] of l) {
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
  }
  return [x0.toFixed(4), y0.toFixed(4), x1.toFixed(4), y1.toFixed(4)].join(',');
}

const SPECS = {
  bukhansan: {
    source: '국립공원공단 공간정보(탐방로) · © OpenStreetMap contributors (ODbL 1.0)',
    places: {
      fortress: { name: '북한산성 탐방지원센터', shortName: '북한산성', type: 'visitorCenter', coord: [126.949562, 37.655084] },
      daeseomun: { name: '대서문', type: 'gate', coord: [126.954383, 37.655268] },
      jungseongmun: { name: '중성문', type: 'gate', coord: [126.970436, 37.648561] },
      wimun: { name: '백운봉암문(위문)', shortName: '위문', type: 'gate', elevationMeters: 704, coord: [126.979552, 37.657654] },
      baegundae: { name: '백운대', type: 'summit', elevationMeters: 836, coord: [126.978003, 37.658630] },
      baegundaeCenter: { name: '백운대 탐방지원센터', shortName: '백운대센터', type: 'visitorCenter', coord: [126.991292, 37.658151] },
      kkaltak: { name: '깔딱고개', type: 'pass', coord: [126.984745, 37.659925] },
      yeongbong: { name: '영봉', type: 'summit', elevationMeters: 597, coord: [126.988027, 37.663726] },
      yongammun: { name: '용암문', type: 'gate', coord: [126.982367, 37.650900] },
      daedongmun: { name: '대동문', type: 'gate', coord: [126.986600, 37.643800] },
      dongjangdae: { name: '동장대', type: 'viewpoint', elevationMeters: 592, coord: [126.983789, 37.642887] },
      daeseongmun: { name: '대성문', type: 'gate', coord: [126.977168, 37.633269] },
      daenammun: { name: '대남문', type: 'gate', coord: [126.977400, 37.630500] },
      munsubong: { name: '문수봉', type: 'summit', elevationMeters: 728, coord: [126.971633, 37.632428] },
      samobawi: { name: '사모바위', type: 'viewpoint', elevationMeters: 556, coord: [126.959596, 37.628104] },
      seunggasa: { name: '승가사', type: 'temple', coord: [126.960407, 37.626601] },
      bibong: { name: '비봉', type: 'summit', elevationMeters: 560, coord: [126.956253, 37.625606] },
      hyangnobong: { name: '향로봉', type: 'summit', elevationMeters: 527, coord: [126.951165, 37.625113] },
      bibongCenter: { name: '비봉 탐방지원센터', shortName: '비봉센터', type: 'visitorCenter', coord: [126.953564, 37.618441] },
      gugiCenter: { name: '구기 탐방지원센터', shortName: '구기센터', type: 'visitorCenter', coord: [126.961719, 37.616319] },
      jeongneungCenter: { name: '정릉 탐방지원센터', shortName: '정릉센터', type: 'visitorCenter', coord: [126.996089, 37.619124] },
      academyCenter: { name: '아카데미 탐방지원센터', shortName: '아카데미', type: 'visitorCenter', coord: [127.001493, 37.641577] },
      uiCenter: { name: '우이 탐방지원센터', shortName: '우이센터', type: 'visitorCenter', coord: [127.003307, 37.677735] },
      uiryeong: { name: '우이령', type: 'pass', elevationMeters: 330, coord: [126.997452, 37.683750] },
      dobongCenter: { name: '도봉 탐방지원센터', shortName: '도봉센터', type: 'visitorCenter', coord: [127.032700, 37.688900] },
      madangbawi: { name: '마당바위', type: 'viewpoint', elevationMeters: 454, coord: [127.017131, 37.694101] },
      sinseondae: { name: '도봉산 신선대', shortName: '신선대', type: 'summit', elevationMeters: 726, coord: [127.015057, 37.698663] },
      obong: { name: '오봉', type: 'summit', elevationMeters: 666, coord: [127.001311, 37.696769] },
      yeoseongbong: { name: '여성봉', type: 'summit', elevationMeters: 504, coord: [126.992520, 37.702372] },
    },
    keepExistingIds: ['fortress-baegundae', 'baegundaeCenter-baegundae'],
    routes: [
      { id: 'knps-sanseong-baegundae', officialName: '북한산성코스', kind: 'oneWay', difficulty: '보통', destination: 'baegundae', stops: ['fortress', 'daeseomun', 'jungseongmun', 'wimun', 'baegundae'] },
      { id: 'knps-sanseong-return', officialName: '북한산성 왕복 코스', kind: 'outAndBack', difficulty: '어려움', destination: 'baegundae', stops: ['fortress', 'daeseomun', 'jungseongmun', 'wimun', 'baegundae', 'wimun', 'jungseongmun', 'daeseomun', 'fortress'] },
      { id: 'knps-baegundae-traverse', officialName: '북한산성~백운대 횡단 코스', kind: 'through', difficulty: '보통', destination: 'baegundae', stops: ['fortress', 'daeseomun', 'jungseongmun', 'wimun', 'baegundae', 'wimun', 'kkaltak', 'baegundaeCenter'] },
      { id: 'knps-yeongbong', officialName: '영봉코스', kind: 'outAndBack', difficulty: '쉬움', destination: 'yeongbong', stops: ['baegundaeCenter', 'kkaltak', 'yeongbong', 'kkaltak', 'baegundaeCenter'] },
      { id: 'knps-sanseong-ridge', officialName: '산성주능선 종주 코스', kind: 'through', difficulty: '어려움', destination: 'baegundae', stops: ['gugiCenter', 'daenammun', 'daeseongmun', 'dongjangdae', 'daedongmun', 'yongammun', 'wimun', 'baegundae'] },
      { id: 'knps-academy-daedongmun', officialName: '대동문·동장대 성곽 코스', kind: 'loop', difficulty: '보통', destination: 'daedongmun', stops: ['academyCenter', 'daedongmun', 'dongjangdae', 'yongammun', 'academyCenter'] },
      { id: 'knps-bibong-ridge', officialName: '비봉능선 코스', kind: 'through', difficulty: '보통', destination: 'bibong', stops: ['bibongCenter', 'hyangnobong', 'bibong', 'samobawi', 'munsubong', 'daenammun', 'gugiCenter'] },
      { id: 'knps-samobawi-seunggasa', officialName: '사모바위·승가사 코스', kind: 'oneWay', difficulty: '쉬움', destination: 'seunggasa', stops: ['bibongCenter', 'hyangnobong', 'bibong', 'samobawi', 'seunggasa'] },
      { id: 'knps-jeongneung-daeseongmun', officialName: '보국문·대성문 성문 코스', kind: 'oneWay', difficulty: '쉬움', destination: 'daeseongmun', stops: ['jeongneungCenter', 'daeseongmun', 'daenammun'] },
      { id: 'knps-sanseong-gates', officialName: '북한산성 계곡·성문 탐방로', kind: 'oneWay', difficulty: '쉬움', destination: 'daenammun', stops: ['fortress', 'daeseomun', 'jungseongmun', 'daenammun'] },
      { id: 'knps-uiryeong', officialName: '우이령길 생태탐방 코스', kind: 'outAndBack', difficulty: '쉬움', destination: 'uiryeong', stops: ['uiCenter', 'uiryeong', 'uiCenter'] },
      { id: 'knps-dobong-sinseondae', officialName: '도봉산 신선대 코스', kind: 'outAndBack', difficulty: '보통', destination: 'sinseondae', stops: ['dobongCenter', 'madangbawi', 'sinseondae', 'madangbawi', 'dobongCenter'] },
      { id: 'knps-songchu-obong', officialName: '여성봉·오봉 능선 코스', kind: 'through', difficulty: '보통', destination: 'obong', stops: ['yeoseongbong', 'obong', 'sinseondae', 'madangbawi', 'dobongCenter'] },
    ],
  },

  palgongsan: {
    source: '팔공산국립공원 주요 탐방로 · © OpenStreetMap contributors (ODbL 1.0)',
    places: {
      sutaegol: { name: '수태골 입구', shortName: '수태골', type: 'valley', coord: [128.678900, 36.001800] },
      tapgol: { name: '탑골 방면 지도 시작점', shortName: '탑골 방면', type: 'trailEnd', coord: [128.668200, 35.999800] },
      imaljae: { name: '이말재', type: 'pass', coord: [128.676357, 36.001354] },
      odojae: { name: '오도재', type: 'pass', coord: [128.691169, 36.014920] },
      birobong: { name: '비로봉', type: 'summit', elevationMeters: 1193, coord: [128.695323, 36.016548] },
      dongbong: { name: '동봉(미타봉)', shortName: '동봉', type: 'summit', elevationMeters: 1167, coord: [128.696969, 36.013383] },
      seobong: { name: '서봉(삼성봉)', shortName: '서봉', type: 'summit', elevationMeters: 1150, coord: [128.687131, 36.013933] },
      yeombulbong: { name: '염불봉', type: 'summit', elevationMeters: 1087, coord: [128.700404, 36.011332] },
      naktabong: { name: '낙타봉', type: 'viewpoint', coord: [128.694712, 36.005295] },
      donghwasa: { name: '동화사', type: 'temple', coord: [128.706920, 35.992240] },
      kkaltakPalgong: { name: '깔딱고개', type: 'pass', coord: [128.697923, 35.995721] },
      gatbawiEntry: { name: '갓바위 탐방지원센터', shortName: '갓바위입구', type: 'visitorCenter', coord: [128.742500, 35.974500] },
      gatbawi: { name: '관봉(갓바위)', shortName: '갓바위', type: 'summit', elevationMeters: 852, coord: [128.736366, 35.981580] },
      nojeokbong: { name: '노적봉', type: 'summit', elevationMeters: 891, coord: [128.731315, 35.985042] },
      seonbonjae: { name: '선본재', type: 'pass', coord: [128.730455, 35.987122] },
      sinnyeongjae: { name: '신령재(도마재)', shortName: '신령재', type: 'pass', coord: [128.720182, 36.007321] },
      pagyesa: { name: '파계사 입구', shortName: '파계사', type: 'temple', coord: [128.643100, 36.001100] },
      pagyejae: { name: '파계재', type: 'pass', coord: [128.645596, 36.009975] },
      pagyebong: { name: '파계봉', type: 'summit', elevationMeters: 991, coord: [128.655861, 36.009732] },
    },
    keepExistingIds: ['sutaegol-dongbong', 'tapgol-dongbong'],
    routes: [
      { id: 'palgong-sutaegol-birobong', officialName: '수태골~비로봉 코스', kind: 'oneWay', difficulty: '보통', destination: 'birobong', stops: ['sutaegol', 'odojae', 'birobong', 'dongbong'] },
      { id: 'palgong-sutaegol-loop', officialName: '수태골 서봉·비로봉·동봉 순환 코스', kind: 'loop', difficulty: '보통', destination: 'birobong', stops: ['sutaegol', 'odojae', 'seobong', 'birobong', 'dongbong', 'odojae', 'sutaegol'] },
      { id: 'palgong-donghwasa-dongbong', officialName: '동화사~염불봉~동봉 코스', kind: 'oneWay', difficulty: '보통', destination: 'dongbong', stops: ['donghwasa', 'kkaltakPalgong', 'yeombulbong', 'dongbong'] },
      { id: 'palgong-donghwasa-return', officialName: '동화사~동봉 왕복 코스', kind: 'outAndBack', difficulty: '어려움', destination: 'dongbong', stops: ['donghwasa', 'kkaltakPalgong', 'yeombulbong', 'dongbong', 'yeombulbong', 'kkaltakPalgong', 'donghwasa'] },
      { id: 'palgong-sutaegol-naktabong', officialName: '수태골~낙타봉 전망 코스', kind: 'outAndBack', difficulty: '쉬움', destination: 'naktabong', stops: ['sutaegol', 'naktabong', 'sutaegol'] },
      { id: 'palgong-donghwasa-sutaegol', officialName: '동화사~이말재~수태골 숲길', kind: 'through', difficulty: '쉬움', destination: 'sutaegol', stops: ['donghwasa', 'naktabong', 'sutaegol'] },
      { id: 'palgong-sutaegol-odojae', officialName: '수태골~오도재 계곡·고개 탐방로', kind: 'outAndBack', difficulty: '쉬움', destination: 'odojae', stops: ['sutaegol', 'imaljae', 'odojae', 'imaljae', 'sutaegol'] },
      { id: 'palgong-gatbawi-ascent', officialName: '갓바위(관봉) 대표 코스', kind: 'outAndBack', difficulty: '쉬움', destination: 'gatbawi', stops: ['gatbawiEntry', 'gatbawi', 'gatbawiEntry'] },
      { id: 'palgong-gatbawi-seonbonjae', officialName: '갓바위~노적봉~선본재 능선 코스', kind: 'oneWay', difficulty: '보통', destination: 'seonbonjae', stops: ['gatbawiEntry', 'gatbawi', 'nojeokbong', 'seonbonjae'] },
      { id: 'palgong-pagyesa-seobong', officialName: '파계사~파계봉~서봉 코스', kind: 'oneWay', difficulty: '어려움', destination: 'seobong', stops: ['pagyesa', 'pagyejae', 'pagyebong', 'seobong'] },
      { id: 'palgong-ridge-traverse', officialName: '팔공산 주능선 종주(파계사~갓바위)', kind: 'through', difficulty: '어려움', destination: 'birobong', stops: ['pagyesa', 'pagyejae', 'pagyebong', 'seobong', 'birobong', 'dongbong', 'sinnyeongjae', 'seonbonjae', 'gatbawi', 'gatbawiEntry'] },
    ],
  },

  mudeungsan: {
    source: '국립공원공단 공간정보(탐방로) · © OpenStreetMap contributors (ODbL 1.0)',
    places: {
      jeungsimEntry: { name: '증심사 입구(증심교)', shortName: '증심교', type: 'visitorCenter', coord: [126.963481, 35.131420] },
      jeungsimsa: { name: '증심사', type: 'temple', coord: [126.976800, 35.133200] },
      yaksasa: { name: '약사사', type: 'temple', coord: [126.970227, 35.126981] },
      dangsan: { name: '당산나무 쉼터', shortName: '당산나무', type: 'restArea', coord: [126.971645, 35.126260] },
      tokkideung: { name: '토끼등', type: 'pass', elevationMeters: 459, coord: [126.976900, 35.131290] },
      donghwasateo: { name: '동화사터', type: 'temple', coord: [126.984469, 35.132138] },
      jungbong: { name: '중봉', type: 'summit', elevationMeters: 915, coord: [126.992535, 35.122566] },
      jungmeorijae: { name: '중머리재', type: 'pass', elevationMeters: 650, coord: [126.984314, 35.118960] },
      jangbuljae: { name: '장불재', type: 'pass', elevationMeters: 919, coord: [126.998806, 35.116163] },
      ipseokdae: { name: '입석대', type: 'viewpoint', elevationMeters: 1017, coord: [127.002359, 35.117553] },
      seoseokdae: { name: '서석대', type: 'summit', elevationMeters: 1100, coord: [127.002663, 35.120918] },
      seoseokOutlook: { name: '서석대 전망대', shortName: '서석대전망대', type: 'viewpoint', coord: [127.001492, 35.121262] },
      wonhyosa: { name: '원효사 입구', shortName: '원효사', type: 'temple', coord: [126.989600, 35.149700] },
      baramjae: { name: '바람재', type: 'pass', coord: [126.977269, 35.138296] },
      kkomakjae: { name: '꼬막재', type: 'pass', elevationMeters: 738, coord: [127.007600, 35.137863] },
      gyubongam: { name: '규봉암', type: 'temple', coord: [127.019100, 35.122500] },
    },
    keepExistingIds: ['jangbuljae-seoseokdae', 'jeungsimsa-dangsan'],
    routes: [
      { id: 'knps-jeungsim-seoseokdae', officialName: '증심사~서석대 대표 코스', kind: 'oneWay', difficulty: '보통', destination: 'seoseokdae', stops: ['jeungsimEntry', 'dangsan', 'jungmeorijae', 'jangbuljae', 'ipseokdae', 'seoseokdae'] },
      { id: 'knps-jeungsim-loop', officialName: '증심사 중머리재·서석대·중봉 순환 코스', kind: 'loop', difficulty: '보통', destination: 'seoseokdae', stops: ['jeungsimEntry', 'dangsan', 'jungmeorijae', 'jangbuljae', 'ipseokdae', 'seoseokdae', 'jungbong', 'donghwasateo', 'tokkideung', 'jeungsimEntry'] },
      { id: 'knps-jeungsim-jungbong', officialName: '토끼등~동화사터~중봉 코스', kind: 'oneWay', difficulty: '보통', destination: 'jungbong', stops: ['jeungsimEntry', 'tokkideung', 'donghwasateo', 'jungbong'] },
      { id: 'knps-wonhyosa-seoseokdae', officialName: '원효사~서석대~장불재 코스', kind: 'oneWay', difficulty: '보통', destination: 'seoseokdae', stops: ['wonhyosa', 'seoseokOutlook', 'seoseokdae', 'ipseokdae', 'jangbuljae'] },
      { id: 'knps-wonhyosa-return', officialName: '원효사~서석대 왕복 코스', kind: 'outAndBack', difficulty: '보통', destination: 'seoseokdae', stops: ['wonhyosa', 'seoseokOutlook', 'seoseokdae', 'seoseokOutlook', 'wonhyosa'] },
      { id: 'knps-wonhyosa-jeungsim-traverse', officialName: '원효사~서석대~증심사 종주 코스', kind: 'through', difficulty: '어려움', destination: 'seoseokdae', stops: ['wonhyosa', 'seoseokdae', 'ipseokdae', 'jangbuljae', 'jungmeorijae', 'dangsan', 'jeungsimEntry'] },
      { id: 'knps-gyubongam-loop', officialName: '원효사~꼬막재~규봉암~장불재 순환 코스', kind: 'loop', difficulty: '어려움', destination: 'gyubongam', stops: ['wonhyosa', 'kkomakjae', 'gyubongam', 'jangbuljae', 'ipseokdae', 'seoseokdae', 'wonhyosa'] },
      { id: 'knps-jangbuljae-gyubongam', officialName: '장불재~규봉암 기암 탐방로', kind: 'outAndBack', difficulty: '쉬움', destination: 'gyubongam', stops: ['jangbuljae', 'gyubongam', 'jangbuljae'] },
      { id: 'knps-jeungsim-jangbuljae', officialName: '증심교~약사사~중머리재~장불재 고개 코스', kind: 'oneWay', difficulty: '쉬움', destination: 'jangbuljae', stops: ['jeungsimEntry', 'yaksasa', 'jungmeorijae', 'jangbuljae'] },
      { id: 'knps-old-road', officialName: '무등산 옛길(증심교~바람재~원효사)', kind: 'through', difficulty: '쉬움', destination: 'wonhyosa', stops: ['jeungsimEntry', 'tokkideung', 'baramjae', 'wonhyosa'] },
    ],
  },

  naejangsan: {
    source: '국립공원공단 공간정보(탐방로) · © OpenStreetMap contributors (ODbL 1.0)',
    places: {
      uhwajeong: { name: '우화정', type: 'viewpoint', coord: [126.910252, 35.486444] },
      mapleTunnel: { name: '내장산 단풍터널 일주문', shortName: '단풍터널', type: 'gate', coord: [126.904755, 35.489178] },
      iljumun: { name: '내장사 일주문', shortName: '일주문', type: 'gate', coord: [126.904755, 35.489178] },
      naejangsa: { name: '내장사', type: 'temple', coord: [126.902359, 35.488811] },
      byeongnyeonam: { name: '벽련암', type: 'temple', coord: [126.905719, 35.492904] },
      wonjeogam: { name: '원적암', type: 'temple', coord: [126.895072, 35.494744] },
      seoraebong: { name: '서래봉', type: 'summit', elevationMeters: 624, coord: [126.903361, 35.497569] },
      bulchulbong: { name: '불출봉', type: 'summit', elevationMeters: 622, coord: [126.893213, 35.499617] },
      manghaebong: { name: '망해봉', type: 'summit', elevationMeters: 679, coord: [126.879447, 35.497819] },
      yeonjibong: { name: '연지봉', type: 'summit', elevationMeters: 669, coord: [126.878741, 35.493438] },
      kkachibong: { name: '까치봉', type: 'summit', elevationMeters: 716, coord: [126.881616, 35.486914] },
      geumseonValley: { name: '금선계곡', type: 'valley', coord: [126.891765, 35.486681] },
      sinseonJct: { name: '신선삼거리', type: 'pass', coord: [126.892644, 35.479825] },
      sinseonbong: { name: '신선봉', type: 'summit', elevationMeters: 763, coord: [126.888987, 35.478332] },
      yeonjabong: { name: '연자봉', type: 'summit', elevationMeters: 675, coord: [126.899117, 35.480238] },
      janggunbong: { name: '장군봉', type: 'summit', elevationMeters: 696, coord: [126.907298, 35.478602] },
      sunchangSaejae: { name: '순창새재', type: 'pass', elevationMeters: 509, coord: [126.860995, 35.477704] },
      baekyangsa: { name: '백양사', type: 'temple', coord: [126.883190, 35.439511] },
      baekhakbong: { name: '백학봉', type: 'summit', elevationMeters: 651, coord: [126.882265, 35.448860] },
      sangwangbong: { name: '백암산 상왕봉', shortName: '상왕봉', type: 'summit', elevationMeters: 741, coord: [126.868469, 35.461280] },
    },
    keepExistingIds: [],
    routes: [
      { id: 'iljumun-seoraebong', officialName: '일주문~벽련암~서래봉 코스', kind: 'oneWay', difficulty: '보통', destination: 'seoraebong', stops: ['iljumun', 'byeongnyeonam', 'seoraebong'] },
      { id: 'iljumun-sinseonbong', officialName: '일주문~내장사~금선계곡~신선봉 코스', kind: 'oneWay', difficulty: '보통', destination: 'sinseonbong', stops: ['iljumun', 'naejangsa', 'geumseonValley', 'sinseonJct', 'sinseonbong'] },
      { id: 'seoraebong-loop', officialName: '서래봉 순환 코스', kind: 'loop', difficulty: '보통', destination: 'seoraebong', stops: ['iljumun', 'byeongnyeonam', 'seoraebong', 'bulchulbong', 'wonjeogam', 'naejangsa', 'iljumun'] },
      { id: 'nature-loop', officialName: '원적골 자연관찰로', kind: 'loop', difficulty: '쉬움', destination: 'wonjeogam', stops: ['iljumun', 'naejangsa', 'wonjeogam', 'byeongnyeonam', 'iljumun'] },
      { id: 'knps-uhwajeong-maple', officialName: '우화정·단풍터널·내장사 산책 코스', kind: 'outAndBack', difficulty: '쉬움', destination: 'naejangsa', stops: ['uhwajeong', 'mapleTunnel', 'naejangsa', 'mapleTunnel', 'uhwajeong'] },
      { id: 'knps-naejangsa-sinseonbong', officialName: '신선봉 대표 코스(금선계곡)', kind: 'outAndBack', difficulty: '보통', destination: 'sinseonbong', stops: ['naejangsa', 'geumseonValley', 'sinseonJct', 'sinseonbong', 'sinseonJct', 'geumseonValley', 'naejangsa'] },
      { id: 'knps-yeonjabong-sinseonbong', officialName: '연자봉·신선봉·까치봉 순환 코스', kind: 'loop', difficulty: '어려움', destination: 'sinseonbong', stops: ['naejangsa', 'yeonjabong', 'sinseonbong', 'kkachibong', 'geumseonValley', 'naejangsa'] },
      { id: 'knps-janggunbong-yeonjabong', officialName: '장군봉~연자봉~내장사 코스', kind: 'oneWay', difficulty: '보통', destination: 'yeonjabong', stops: ['uhwajeong', 'janggunbong', 'yeonjabong', 'naejangsa'] },
      { id: 'knps-ridge-8peaks', officialName: '내장산 능선 일주 코스(서래봉~신선봉)', kind: 'loop', difficulty: '어려움', destination: 'sinseonbong', stops: ['naejangsa', 'byeongnyeonam', 'seoraebong', 'bulchulbong', 'manghaebong', 'yeonjibong', 'kkachibong', 'sinseonbong', 'yeonjabong', 'naejangsa'] },
      { id: 'knps-kkachibong', officialName: '내장사~금선계곡~까치봉 코스', kind: 'outAndBack', difficulty: '보통', destination: 'kkachibong', stops: ['naejangsa', 'geumseonValley', 'kkachibong', 'geumseonValley', 'naejangsa'] },
      { id: 'knps-sunchang-saejae', officialName: '순창새재 옛길 코스', kind: 'oneWay', difficulty: '쉬움', destination: 'sunchangSaejae', stops: ['naejangsa', 'geumseonValley', 'kkachibong', 'sunchangSaejae'] },
      { id: 'knps-baekyangsa-baekhakbong', officialName: '백양사~백학봉~상왕봉 코스', kind: 'outAndBack', difficulty: '보통', destination: 'baekhakbong', stops: ['baekyangsa', 'baekhakbong', 'sangwangbong', 'baekhakbong', 'baekyangsa'] },
    ],
  },
};

for (const [mtn, spec] of Object.entries(SPECS)) {
  const assetPath = `${assetsDir}/${mtn}.json`;
  const base = JSON.parse(fs.readFileSync(assetPath, 'utf8'));
  const knpsPath = `${scratch}/knps-${mtn}.json`;
  const knps = fs.existsSync(knpsPath) ? JSON.parse(fs.readFileSync(knpsPath, 'utf8')) : [];
  const osm = JSON.parse(fs.readFileSync(`${scratch}/osm-${mtn}-wide.json`, 'utf8'));

  const knpsLines = knps.flatMap((k) => k.parts.map((seg) => rdpSimplify(seg, 4.0).map((p) => [Number(p[0].toFixed(7)), Number(p[1].toFixed(7))])));
  const osmWayLines = osm.elements
    .filter((e) => e.type === 'way' && Array.isArray(e.geometry) && e.geometry.length > 1)
    .map((e) => e.geometry.map((g) => [g.lon, g.lat]));

  // For Palgongsan (which wasn't in the older KNPS SHP), include real mountain hiking paths in background lines
  let mergedBgLines = [...base.lines, ...knpsLines];
  if (mtn === 'palgongsan') {
    const palTrails = osm.elements
      .filter((e) => e.type === 'way' && e.tags && /^(path|footway|steps)$/.test(e.tags.highway || '') && Array.isArray(e.geometry) && e.geometry.length > 2)
      .map((e) => rdpSimplify(e.geometry.map((g) => [g.lon, g.lat]), 5.0).map((p) => [Number(p[0].toFixed(7)), Number(p[1].toFixed(7))]))
      .filter((seg) => seg.length >= 2);
    mergedBgLines = [...base.lines, ...palTrails];
  }

  const dedupLines = (arr) => {
    const seen = new Set();
    return arr.filter((seg) => {
      const k = seg[0].join(',') + '|' + seg[seg.length - 1].join(',') + '|' + seg.length;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  };
  mergedBgLines = dedupLines(mergedBgLines);
  const graph = buildGraph([...mergedBgLines, ...osmWayLines], 34);
  const placeCoords = {};
  const cleanPlaces = { ...base.places };
  for (const [id, info] of Object.entries(spec.places)) {
    placeCoords[id] = info.coord;
    const { coord, ...meta } = info;
    cleanPlaces[id] = { ...(cleanPlaces[id] || {}), ...meta };
  }

  const keptPreviews = base.previews.filter((p) => spec.keepExistingIds.includes(p.id));
  const builtPreviews = spec.routes.map((r) => {
    const built = graph.routeFromStops(placeCoords, r.stops, r.kind);
    const nameStr = r.stops.map((sid) => cleanPlaces[sid].shortName || cleanPlaces[sid].name).join(' → ');
    return {
      id: r.id,
      name: nameStr,
      officialName: r.officialName,
      kind: r.kind,
      difficulty: r.difficulty,
      destination: r.destination,
      distanceMeters: built.distanceMeters,
      durationMinutes: built.durationMinutes,
      stops: built.stops,
      points: built.points,
    };
  });

  const allPreviews = [...keptPreviews, ...builtPreviews];
  const bbox = computeBbox([...mergedBgLines, ...allPreviews.map((p) => p.points)]);

  const outObj = {
    bbox,
    lines: mergedBgLines,
    source: spec.source,
    license: base.license || 'https://www.openstreetmap.org/copyright',
    places: cleanPlaces,
    previews: allPreviews,
  };
  fs.writeFileSync(assetPath, JSON.stringify(outObj, null, 2) + '\n', 'utf8');
  const sizeKb = Math.round(fs.statSync(assetPath).size / 1024);
  console.log(`${mtn}: ${allPreviews.length} ready courses, ${mergedBgLines.length} green lines, ${Object.keys(cleanPlaces).length} places, ${sizeKb} KB`);
}
