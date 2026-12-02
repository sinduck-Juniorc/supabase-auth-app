const mountains = [
  {name:'일상 산책', file:'village', visits:0, center:[127.0415,37.5443], kind:'village', pen:[0.47,0.25]},
  {
    name:'북한산', file:'bukhansan', visits:7533114, center:[126.9766,37.6571], pen:[0.46,0.22],
    parkTile:{lon:126.9766, lat:37.6571, zoom:13},
    landmarks:[
      {label:'백운대 836m', kind:'peak', lonLat:[126.97857,37.65863]},
      {label:'대남문', kind:'ridge', lonLat:[126.97724,37.64555]},
      {label:'북한산성 입구', kind:'gate', lonLat:[126.95118,37.65870]},
      {label:'백운대 지원센터', kind:'gate', lonLat:[127.00187,37.65826]}
    ]
  },
  {
    name:'지리산', file:'jirisan', visits:3227019, center:[127.7251,35.3373], pen:[0.50,0.64],
    parkTile:{lon:127.7251, lat:35.3373, zoom:13},
    landmarks:[
      {label:'천왕봉 1,915m', kind:'peak', lonLat:[127.73058,35.33696]},
      {label:'장터목 대피소', kind:'ridge', lonLat:[127.71723,35.33057]},
      {label:'백무동 들머리', kind:'gate', lonLat:[127.69169,35.35288]},
      {label:'중산리 들머리', kind:'gate', lonLat:[127.75383,35.31930]}
    ]
  },
  {
    name:'팔공산', file:'palgongsan', visits:3000235, center:[128.6799,36.0160], pen:[0.60,0.50],
    parkTile:{lon:128.6799, lat:36.0160, zoom:13},
    landmarks:[
      {label:'비로봉 1,192m', kind:'peak', lonLat:[128.69587,36.01705]},
      {label:'동봉 1,167m', kind:'ridge', lonLat:[128.70274,36.01576]},
      {label:'갓바위', kind:'ridge', lonLat:[128.72082,36.02680]},
      {label:'수태골 들머리', kind:'gate', lonLat:[128.67930,35.99475]}
    ]
  },
  {
    name:'무등산', file:'mudeungsan', visits:2485851, center:[126.9957,35.1331], pen:[0.41,0.69],
    parkTile:{lon:126.9957, lat:35.1331, zoom:12},
    landmarks:[
      {label:'천왕봉 1,187m', kind:'peak', lonLat:[127.01076,35.13281]},
      {label:'서석대 1,100m', kind:'ridge', lonLat:[127.00626,35.13819]},
      {label:'증심사 입구', kind:'gate', lonLat:[126.97555,35.13323]},
      {label:'원효사 입구', kind:'gate', lonLat:[126.98970,35.15485]}
    ]
  },
  {
    name:'내장산', file:'naejangsan', visits:2206914, center:[126.8912,35.4843], pen:[0.42,0.57],
    parkTile:{lon:126.8912, lat:35.4843, zoom:13},
    landmarks:[
      {label:'신선봉 763m', kind:'peak', lonLat:[126.88825,35.47437]},
      {label:'서래봉 624m', kind:'ridge', lonLat:[126.87949,35.49761]},
      {label:'내장사 일주문', kind:'gate', lonLat:[126.88368,35.48733]},
      {label:'일주문 탐방소', kind:'gate', lonLat:[126.90645,35.48856]}
    ]
  }
];

function mercX(lon, z) { return ((lon + 180) / 360) * 256 * Math.pow(2, z); }
function mercY(lat, z) {
  const s = Math.sin(lat * Math.PI / 180);
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 256 * Math.pow(2, z);
}
function popSpring(x) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const c1 = 1.70158, c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}


function buildFairyTaleVillageCanvases(srcImg, paperWashImg, walkLonLats, tileMeta) {
  const GW = 640, GH = 420;
  const N = GW * GH;

  const work = document.createElement('canvas');
  work.width = GW; work.height = GH;
  const wctx = work.getContext('2d', {willReadFrequently: true});
  wctx.drawImage(srcImg, 0, 0, GW, GH);
  const rgba = wctx.getImageData(0, 0, GW, GH).data;

  // Raw semantic codes: 0=natural, 1=major road, 2=local road, 3=park/forest, 4=school, 5=water, 6=built
  const rawType = new Uint8Array(N);
  const habIntegral = new Int32Array((GW + 1) * (GH + 1));

  for (let y = 0; y < GH; y++) {
    let rowSum = 0;
    const yOff = y * GW;
    const iRow = (y + 1) * (GW + 1);
    const iPrev = y * (GW + 1);
    for (let x = 0; x < GW; x++) {
      const idx = yOff + x;
      const p = idx << 2;
      const r = rgba[p], g = rgba[p + 1], b = rgba[p + 2];
      const inWatermark = (x < 82 && y > GH - 30) || (x > GW - 180 && y > GH - 22);
      let t = 0;
      if (!inWatermark) {
        if (b > r + 20 && b > 160) t = 5;
        else if (r > 175 && g > 102 && b < 152 && (r - b) > 46) t = 1;
        else if (r > 228 && g > 220 && b > 200) t = 2;
        else if (g > 210 && r > 176 && b < 154 && g >= r) t = 4;
        else if (g > 158 && r < 136 && b < 120) t = 3;
        else if (r > 222 && g > 180 && g < 222 && b < 184) t = 6;
      }
      rawType[idx] = t;
      if (t === 2 || t === 6) rowSum++;
      habIntegral[iRow + x + 1] = habIntegral[iPrev + x + 1] + rowSum;
    }
  }

  // --- PART 1: EXTRACT EXACT ROAD CENTERLINE VECTOR FIELDS (MAJOR ROADS FIRST, THEN LOCAL ALLEYS) ---
  function buildSpineVoronoi(matchFn) {
    const depth = new Uint16Array(N);
    for (let i = 0; i < N; i++) depth[i] = matchFn(rawType[i]) ? 999 : 0;
    for (let y = 1; y < GH - 1; y++) {
      const yOff = y * GW;
      for (let x = 1; x < GW - 1; x++) {
        const i = yOff + x;
        let d = depth[i];
        if (d === 0) continue;
        if (depth[i - 1] + 3 < d) d = depth[i - 1] + 3;
        if (depth[i - GW] + 3 < d) d = depth[i - GW] + 3;
        if (depth[i - GW - 1] + 4 < d) d = depth[i - GW - 1] + 4;
        if (depth[i - GW + 1] + 4 < d) d = depth[i - GW + 1] + 4;
        depth[i] = d;
      }
    }
    for (let y = GH - 2; y >= 1; y--) {
      const yOff = y * GW;
      for (let x = GW - 2; x >= 1; x--) {
        const i = yOff + x;
        let d = depth[i];
        if (d === 0) continue;
        if (depth[i + 1] + 3 < d) d = depth[i + 1] + 3;
        if (depth[i + GW] + 3 < d) d = depth[i + GW] + 3;
        if (depth[i + GW + 1] + 4 < d) d = depth[i + GW + 1] + 4;
        if (depth[i + GW - 1] + 4 < d) d = depth[i + GW - 1] + 4;
        depth[i] = d;
      }
    }

    const sxArr = new Int16Array(N);
    const syArr = new Int16Array(N);
    const sDist = new Uint16Array(N);
    sxArr.fill(-1); syArr.fill(-1); sDist.fill(9999);

    for (let y = 2; y < GH - 24; y++) {
      const yOff = y * GW;
      for (let x = 2; x < GW - 2; x++) {
        const i = yOff + x;
        const d = depth[i];
        if (d < 3) continue;
        let ge = 0;
        if (d >= depth[i - 1]) ge++;
        if (d >= depth[i + 1]) ge++;
        if (d >= depth[i - GW]) ge++;
        if (d >= depth[i + GW]) ge++;
        if (d >= depth[i - GW - 1]) ge++;
        if (d >= depth[i - GW + 1]) ge++;
        if (d >= depth[i + GW - 1]) ge++;
        if (d >= depth[i + GW + 1]) ge++;
        if (ge >= 6) { sxArr[i] = x; syArr[i] = y; sDist[i] = 0; }
      }
    }

    const fOff = [[-1, 0, 3], [0, -1, 3], [-1, -1, 4], [1, -1, 4]];
    for (let y = 1; y < GH - 1; y++) {
      const yOff = y * GW;
      for (let x = 1; x < GW - 1; x++) {
        const i = yOff + x;
        let best = sDist[i];
        if (best === 0) continue;
        for (let k = 0; k < 4; k++) {
          const j = i + fOff[k][1] * GW + fOff[k][0];
          const cand = sDist[j] + fOff[k][2];
          if (cand < best) { best = cand; sDist[i] = cand; sxArr[i] = sxArr[j]; syArr[i] = syArr[j]; }
        }
      }
    }
    const bOff = [[1, 0, 3], [0, 1, 3], [1, 1, 4], [-1, 1, 4]];
    for (let y = GH - 2; y >= 1; y--) {
      const yOff = y * GW;
      for (let x = GW - 2; x >= 1; x--) {
        const i = yOff + x;
        let best = sDist[i];
        if (best === 0) continue;
        for (let k = 0; k < 4; k++) {
          const j = i + bOff[k][1] * GW + bOff[k][0];
          const cand = sDist[j] + bOff[k][2];
          if (cand < best) { best = cand; sDist[i] = cand; sxArr[i] = sxArr[j]; syArr[i] = syArr[j]; }
        }
      }
    }
    return {sxArr, syArr};
  }

  // Primary: clean major/collector road spines (immune to side-driveway T-junction stubs!)
  const majorField = buildSpineVoronoi(t => t === 1);
  // Secondary fallback: all roads including inner neighborhood alleys
  const allRoadField = buildSpineVoronoi(t => t === 1 || t === 2);

  function gxGyToLonLat(gx, gy) {
    if (!tileMeta) return [0, 0];
    const cWx = mercX(tileMeta.lon, tileMeta.zoom);
    const cWy = mercY(tileMeta.lat, tileMeta.zoom);
    const wx = cWx + (gx - GW / 2);
    const wy = cWy + (gy - GH / 2);
    const lon = (wx / (256 * Math.pow(2, tileMeta.zoom))) * 360 - 180;
    const n = Math.PI - 2 * Math.PI * (wy / (256 * Math.pow(2, tileMeta.zoom)));
    const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
    return [lon, lat];
  }

  // Real Road-Magnet GPS Map-Matching Function!
  function snapRouteToRoadField(rawPts) {
    if (!rawPts || rawPts.length < 3 || !tileMeta) {
      return {snapped: rawPts || [], meters: 0};
    }
    const cWx = mercX(tileMeta.lon, tileMeta.zoom);
    const cWy = mercY(tileMeta.lat, tileMeta.zoom);
    const metersPerPx = (156543.03392 * Math.cos(tileMeta.lat * Math.PI / 180)) / Math.pow(2, tileMeta.zoom);

    let pts = rawPts.map(p => [
      GW / 2 + (mercX(p[0], tileMeta.zoom) - cWx),
      GH / 2 + (mercY(p[1], tileMeta.zoom) - cWy),
      p[2] !== false
    ]);

    // Detect & trim trailing indoor multipath bounce cluster
    if (pts.length >= 24) {
      let trimIdx = pts.length;
      for (let startK = Math.max(10, pts.length - 55); startK < pts.length - 10; startK++) {
        let pathLen = 0, maxDisp = 0;
        for (let j = startK + 1; j < pts.length; j++) {
          pathLen += Math.hypot(pts[j][0] - pts[j - 1][0], pts[j][1] - pts[j - 1][1]);
          const disp = Math.hypot(pts[j][0] - pts[startK][0], pts[j][1] - pts[startK][1]);
          if (disp > maxDisp) maxDisp = disp;
        }
        const netDisp = Math.hypot(pts.at(-1)[0] - pts[startK][0], pts.at(-1)[1] - pts[startK][1]);
        if (pathLen * metersPerPx > 55 && maxDisp * metersPerPx < 36 && netDisp * metersPerPx < 28) {
          trimIdx = startK + 1;
          break;
        }
      }
      if (trimIdx < pts.length) pts = pts.slice(0, trimIdx);
    }

    const maxMajorPx = 28 / Math.max(0.4, metersPerPx);
    const maxAlleyPx = 22 / Math.max(0.4, metersPerPx);

    function nearestSpineTarget(px, py) {
      const gx = Math.round(px), gy = Math.round(py);
      if (gx < 2 || gx >= GW - 2 || gy < 2 || gy >= GH - 2) return null;
      const idx = gy * GW + gx;
      const mx = majorField.sxArr[idx], my = majorField.syArr[idx];
      if (mx >= 0) {
        const dm = Math.hypot(px - mx, py - my);
        if (dm <= maxMajorPx) return [mx, my, dm, maxMajorPx];
      }
      const ax = allRoadField.sxArr[idx], ay = allRoadField.syArr[idx];
      if (ax >= 0) {
        const da = Math.hypot(px - ax, py - ay);
        if (da <= maxAlleyPx) return [ax, ay, da, maxAlleyPx];
      }
      return null;
    }

    // 1. Snap each GPS fix onto nearest clean road centerline
    let snappedPx = pts.map(p => {
      const hit = nearestSpineTarget(p[0], p[1]);
      if (!hit) return [...p];
      const [sx, sy, d, maxD] = hit;
      const pull = d < maxD * 0.78 ? 0.96 : 0.96 * (1 - (d - maxD * 0.78) / (maxD * 0.22));
      return [p[0] + (sx - p[0]) * pull, p[1] + (sy - p[1]) * pull, p[2]];
    });

    // 2. Corner-preserving wide-window smoothing + spine re-lock so straight roads become silky straight!
    for (let pass = 0; pass < 4; pass++) {
      const next = snappedPx.map(p => [...p]);
      const span = Math.min(5, Math.floor(snappedPx.length / 8));
      for (let i = 1; i < snappedPx.length - 1; i++) {
        if (!snappedPx[i][2]) continue;
        const i0 = Math.max(0, i - span), i1 = Math.min(snappedPx.length - 1, i + span);
        const v1x = snappedPx[i][0] - snappedPx[i0][0], v1y = snappedPx[i][1] - snappedPx[i0][1];
        const v2x = snappedPx[i1][0] - snappedPx[i][0], v2y = snappedPx[i1][1] - snappedPx[i][1];
        const m1 = Math.hypot(v1x, v1y), m2 = Math.hypot(v2x, v2y);
        let w = 0.30;
        if (m1 > 2 && m2 > 2) {
          const cosA = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (m1 * m2)));
          if (cosA < 0.84) w = 0.03; // Crisp street corner (e.g. 학교 앞 모퉁이)!
        }
        let mx = snappedPx[i][0] * (1 - 2 * w) + (snappedPx[i - 1][0] + snappedPx[i + 1][0]) * w;
        let my = snappedPx[i][1] * (1 - 2 * w) + (snappedPx[i - 1][1] + snappedPx[i + 1][1]) * w;
        if (pass === 3 && w > 0.1) {
          const hit = nearestSpineTarget(mx, my);
          if (hit && hit[2] <= 6) {
            mx = mx * 0.25 + hit[0] * 0.75;
            my = my * 0.25 + hit[1] * 0.75;
          }
        }
        next[i][0] = mx;
        next[i][1] = my;
      }
      snappedPx = next;
    }

    let meters = 0;
    const outLonLat = snappedPx.map((p, i) => {
      const [lon, lat] = gxGyToLonLat(p[0], p[1]);
      if (i > 0 && p[2]) {
        const [pLon, pLat] = gxGyToLonLat(snappedPx[i - 1][0], snappedPx[i - 1][1]);
        meters += Math.hypot((lon - pLon) * Math.cos(lat * Math.PI / 180), lat - pLat) * 111195;
      }
      return [Number(lon.toFixed(7)), Number(lat.toFixed(7)), p[2]];
    });

    return {snapped: outLonLat, meters: Math.round(meters)};
  }

  // --- PART 2: MACRO ZONE CLASSIFICATION & GROUND-ONLY WATERCOLOR LAYERS ---
  const nearWalk = new Uint8Array(N);
  const nearWalkLabelAvoid = new Uint8Array(N);
  if (walkLonLats && walkLonLats.length && tileMeta) {
    const cWx = mercX(tileMeta.lon, tileMeta.zoom);
    const cWy = mercY(tileMeta.lat, tileMeta.zoom);
    const step = Math.max(1, (walkLonLats.length / 70) | 0);
    for (let i = 0; i < walkLonLats.length; i += step) {
      const [lon, lat] = walkLonLats[i];
      const px = Math.round(GW / 2 + (mercX(lon, tileMeta.zoom) - cWx));
      const py = Math.round(GH / 2 + (mercY(lat, tileMeta.zoom) - cWy));
      const dy0 = Math.max(-32, -py), dy1 = Math.min(32, GH - 1 - py);
      const dx0 = Math.max(-32, -px), dx1 = Math.min(32, GW - 1 - px);
      for (let dy = dy0; dy <= dy1; dy++) {
        const row = (py + dy) * GW + px;
        const dy2 = dy * dy;
        for (let dx = dx0; dx <= dx1; dx++) {
          const d2 = dx * dx + dy2;
          if (d2 <= 196) nearWalk[row + dx] = 1;
          if (d2 <= 1024) nearWalkLabelAvoid[row + dx] = 1;
        }
      }
    }
  }

  const zone = new Uint8Array(N);
  for (let y = 0; y < GH; y++) {
    const y0 = Math.max(0, y - 30) * (GW + 1);
    const y1 = Math.min(GH, y + 31) * (GW + 1);
    const hSpan = Math.min(GH, y + 31) - Math.max(0, y - 30);
    const yOff = y * GW;
    for (let x = 0; x < GW; x++) {
      const idx = yOff + x;
      const t = rawType[idx];
      if (t === 5) { zone[idx] = 24; continue; }
      if (t === 1) { zone[idx] = 10; continue; }
      if (t === 2 && nearWalk[idx]) { zone[idx] = 11; continue; }
      if (t === 4) { zone[idx] = 23; continue; }
      if (t === 3) { zone[idx] = 20; continue; }

      const x0 = Math.max(0, x - 30), x1 = Math.min(GW, x + 31);
      const sum = habIntegral[y1 + x1] - habIntegral[y0 + x1] - habIntegral[y1 + x0] + habIntegral[y0 + x0];
      const dens = sum / (hSpan * (x1 - x0));
      zone[idx] = (t === 6 || dens >= 0.052) ? 21 : (dens >= 0.016 ? 22 : 20);
    }
  }

  const distRoad = new Uint16Array(N);
  for (let i = 0; i < N; i++) {
    const z = zone[i];
    distRoad[i] = (z === 10 || z === 11 || z === 24) ? 0 : 9999;
  }
  for (let y = 0; y < GH; y++) {
    const yOff = y * GW;
    for (let x = 0; x < GW; x++) {
      const i = yOff + x;
      let d = distRoad[i];
      if (d === 0) continue;
      if (x > 0 && distRoad[i - 1] + 3 < d) d = distRoad[i - 1] + 3;
      if (y > 0) {
        if (distRoad[i - GW] + 3 < d) d = distRoad[i - GW] + 3;
        if (x > 0 && distRoad[i - GW - 1] + 4 < d) d = distRoad[i - GW - 1] + 4;
        if (x < GW - 1 && distRoad[i - GW + 1] + 4 < d) d = distRoad[i - GW + 1] + 4;
      }
      distRoad[i] = d;
    }
  }
  for (let y = GH - 1; y >= 0; y--) {
    const yOff = y * GW;
    for (let x = GW - 1; x >= 0; x--) {
      const i = yOff + x;
      let d = distRoad[i];
      if (d === 0) continue;
      if (x < GW - 1 && distRoad[i + 1] + 3 < d) d = distRoad[i + 1] + 3;
      if (y < GH - 1) {
        if (distRoad[i + GW] + 3 < d) d = distRoad[i + GW] + 3;
        if (x < GW - 1 && distRoad[i + GW + 1] + 4 < d) d = distRoad[i + GW + 1] + 4;
        if (x > 0 && distRoad[i + GW - 1] + 4 < d) d = distRoad[i + GW - 1] + 4;
      }
      distRoad[i] = d;
    }
  }

  const sinX = new Float32Array(GW);
  const cosX = new Float32Array(GW);
  const sinY = new Float32Array(GH);
  const cosY = new Float32Array(GH);
  for (let x = 0; x < GW; x++) { sinX[x] = Math.sin(x * 0.082); cosX[x] = Math.cos(x * 0.038); }
  for (let y = 0; y < GH; y++) { sinY[y] = Math.sin(y * 0.074); cosY[y] = Math.cos(y * 0.088); }

  // Ground-only sketch & vibrant canvases (buildings & trees are extracted as upright 3D vector objects!)
  const sketchCanvas = document.createElement('canvas');
  sketchCanvas.width = GW; sketchCanvas.height = GH;
  const sCtx = sketchCanvas.getContext('2d');
  const sImgData = sCtx.createImageData(GW, GH);
  const sOut = sImgData.data;

  const vibrantCanvas = document.createElement('canvas');
  vibrantCanvas.width = GW; vibrantCanvas.height = GH;
  const vCtx = vibrantCanvas.getContext('2d');
  const vImgData = vCtx.createImageData(GW, GH);
  const vOut = vImgData.data;

  for (let y = 0; y < GH; y++) {
    const sy = sinY[y], cy = cosY[y];
    const yOff = y * GW;
    const safeY = y >= 2 && y < GH - 2;
    for (let x = 0; x < GW; x++) {
      const i = yOff + x;
      const p = i << 2;
      const sr = rgba[p], sg = rgba[p + 1], sb = rgba[p + 2];
      const inWatermark = (x < 82 && y > GH - 30) || (x > GW - 180 && y > GH - 22);
      const z = zone[i];
      const dr = distRoad[i];
      const mott = (sinX[x] * cy + cosX[x] * sy) * 0.72;
      const grain = (((x * 73 + y * 37) & 15) * 0.0667 - 0.5);

      let vr, vg, vb, kr, kg, kb;
      if (z === 20 || z < 20) {
        // Subtle hill relief shading inside forest zones!
        const hillShade = Math.min(14, dr * 0.14);
        vr = 146 - hillShade * 0.6 + mott * 14 + grain * 4;
        vg = 190 - hillShade * 0.4 + mott * 14 + grain * 4;
        vb = 115 - hillShade * 0.5 + mott * 10;
        kr = 216 - hillShade * 0.3 + mott * 6;
        kg = 226 - hillShade * 0.2 + mott * 6;
        kb = 202 - hillShade * 0.2 + mott * 5;
      } else if (z === 23) {
        vr = 184 + mott * 10; vg = 218 + mott * 10; vb = 132 + mott * 8;
        kr = 224 + mott * 5; kg = 233 + mott * 5; kb = 207 + mott * 4;
      } else if (z === 21) {
        vr = 225 + mott * 9 + grain * 4; vg = 217 + mott * 8 + grain * 3; vb = 173 + mott * 7;
        kr = 239 + mott * 4; kg = 231 + mott * 4; kb = 211 + mott * 4;
        if (rawType[i] === 2) { vr += 8; vg += 7; vb += 5; kr += 4; kg += 3; kb += 3; }
      } else {
        vr = 197 + mott * 11 + grain * 3; vg = 217 + mott * 11 + grain * 3; vb = 146 + mott * 8;
        kr = 232 + mott * 5; kg = 233 + mott * 5; kb = 209 + mott * 4;
        if (rawType[i] === 2) { vr += 7; vg += 6; vb += 4; kr += 3; kg += 3; kb += 2; }
      }

      const isEdge = z >= 20 && ((dr > 0 && dr <= 8) ||
        (safeY && x >= 2 && x < GW - 2 && (zone[i - 2] !== z || zone[i + 2] !== z || zone[i - GW * 2] !== z || zone[i + GW * 2] !== z)));
      if (isEdge) {
        vr = vr * 0.82 + 94 * 0.18; vg = vg * 0.82 + 118 * 0.18; vb = vb * 0.82 + 76 * 0.18;
        kr = kr * 0.88 + 94 * 0.12; kg = kg * 0.88 + 118 * 0.12; kb = kb * 0.88 + 76 * 0.12;
      }

      if (!inWatermark) {
        if (sb > sr + 16 && sb > 150) {
          const wAmt = Math.min(1, (sb - sr - 12) * 0.0208);
          const inv = 1 - wAmt;
          vr = vr * inv + 106 * wAmt; vg = vg * inv + 186 * wAmt; vb = vb * inv + 216 * wAmt;
          kr = kr * inv + 184 * wAmt; kg = kg * inv + 213 * wAmt; kb = kb * inv + 225 * wAmt;
        } else if (sr > 165 && (sr - sb) > 36 && sg < 215) {
          const roadAmt = Math.min(1, (sr - sb - 32) * 0.0238);
          const inv = 1 - roadAmt;
          const lum = sr * 0.35 + sg * 0.5 + sb * 0.15;
          const bT = Math.max(0, Math.min(1, (192 - lum) * 0.0208)) * 0.62;
          const ibT = 1 - bT;
          const vrr = 247 * ibT + 156 * bT + mott * 3;
          const vrg = 233 * ibT + 124 * bT + mott * 2;
          const vrb = 198 * ibT + 84  * bT + mott * 2;
          const krr = 248 * ibT + 186 * bT + mott * 2;
          const krg = 241 * ibT + 168 * bT + mott * 2;
          const krb = 224 * ibT + 140 * bT + mott * 2;
          vr = vr * inv + vrr * roadAmt; vg = vg * inv + vrg * roadAmt; vb = vb * inv + vrb * roadAmt;
          kr = kr * inv + krr * roadAmt; kg = kg * inv + krg * roadAmt; kb = kb * inv + krb * roadAmt;
        } else if (nearWalk[i] && sr > 226 && sg > 218 && sb > 198) {
          const laneAmt = Math.min(1, (sb - 196) * 0.0278);
          const inv = 1 - laneAmt;
          vr = vr * inv + 248 * laneAmt; vg = vg * inv + 236 * laneAmt; vb = vb * inv + 206 * laneAmt;
          kr = kr * inv + 247 * laneAmt; kg = kg * inv + 241 * laneAmt; kb = kb * inv + 226 * laneAmt;
        }
      }

      vOut[p]     = vr < 0 ? 0 : vr > 255 ? 255 : vr | 0;
      vOut[p + 1] = vg < 0 ? 0 : vg > 255 ? 255 : vg | 0;
      vOut[p + 2] = vb < 0 ? 0 : vb > 255 ? 255 : vb | 0;
      vOut[p + 3] = 255;

      sOut[p]     = kr < 0 ? 0 : kr > 255 ? 255 : kr | 0;
      sOut[p + 1] = kg < 0 ? 0 : kg > 255 ? 255 : kg | 0;
      sOut[p + 2] = kb < 0 ? 0 : kb > 255 ? 255 : kb | 0;
      sOut[p + 3] = 255;
    }
  }
  sCtx.putImageData(sImgData, 0, 0);
  vCtx.putImageData(vImgData, 0, 0);

  if (paperWashImg && paperWashImg.complete && paperWashImg.naturalWidth) {
    for (const [ctx, alpha] of [[sCtx, 0.28], [vCtx, 0.22]]) {
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.globalCompositeOperation = 'multiply';
      const pat = ctx.createPattern(paperWashImg, 'repeat');
      if (pat) { ctx.fillStyle = pat; ctx.fillRect(0, 0, GW, GH); }
      ctx.restore();
    }
  }

  // Paint ground-level hedgerow beads & clover garden rings onto ground canvases
  for (const [ctx, vibrant] of [[sCtx, false], [vCtx, true]]) {
    for (let y = 8; y < GH - 26; y += 7) {
      for (let x = 8; x < GW - 8; x += 7) {
        const jx = x + ((y * 17) % 5) - 2;
        const jy = y + ((x * 13) % 5) - 2;
        if (jx < 4 || jx >= GW - 4 || jy < 4 || jy >= GH - 26) continue;
        const idx = jy * GW + jx;
        const z = zone[idx];
        const dr = distRoad[idx];
        if (z >= 20 && dr >= 7 && dr <= 11 && ((jx + jy) % 2 === 0)) {
          ctx.fillStyle = vibrant ? 'rgba(102, 146, 78, 0.56)' : 'rgba(154, 170, 138, 0.28)';
          ctx.beginPath();
          ctx.arc(jx, jy, 1.9, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    ctx.font = '600 11px system-ui, sans-serif';
    ctx.fillStyle = vibrant ? 'rgba(72, 68, 56, 0.52)' : 'rgba(92, 86, 72, 0.48)';
    ctx.fillText('Google', 10, GH - 9);
  }

  // --- PART 3: EXTRACT 3D UPRIGHT VECTOR SCENERY OBJECTS (COTTAGES, PINES, OAKS, BUSHES) ---
  const sceneryList = [];
  const cottageWindows = [];
  const roofColors = ['#cd6a46', '#678296', '#bf884e', '#c97b58', '#6f8e6c'];
  const step = 19;
  for (let gy = 14; gy < GH - 28; gy += step) {
    for (let gx = 14; gx < GW - 14; gx += step) {
      const seed = Math.abs((gx * 73856093) ^ (gy * 19349663));
      const x = Math.round(gx + ((seed & 255) / 255 - 0.5) * 11);
      const y = Math.round(gy + (((seed >> 8) & 255) / 255 - 0.5) * 11);
      if (x < 10 || x >= GW - 10 || y < 10 || y >= GH - 28) continue;
      const idx = y * GW + x;
      const z = zone[idx];
      const dr = distRoad[idx] / 3.0;
      if (dr < 7.5) continue;
      if (zone[(y - 4) * GW + x] !== z || zone[(y + 4) * GW + x] !== z ||
          zone[y * GW + (x - 4)] !== z || zone[y * GW + (x + 4)] !== z) continue;

      const lonLat = gxGyToLonLat(x, y);
      // Natural 3D hill elevation inside Forest zones (rises gently away from roads!)
      const hillElev = z === 20 ? Math.min(18, Math.max(0, (dr - 7) * 0.65)) : 0;

      if (z === 20) {
        sceneryList.push({
          kind: (seed % 3 === 0) ? 'pine' : 'oak',
          lonLat, gx: x, gy: y,
          scale: 0.88 + (seed % 5) * 0.10,
          elev: hillElev,
          seed
        });
      } else if (z === 21) {
        if (dr < 9.2) continue;
        if ((seed % 9) >= 5) {
          sceneryList.push({kind: 'bush', lonLat, gx: x, gy: y, scale: 1, elev: 0, seed});
        } else {
          cottageWindows.push(lonLat);
          sceneryList.push({
            kind: 'cottage',
            lonLat, gx: x, gy: y,
            scale: 0.86 + (seed % 4) * 0.07,
            roof: roofColors[seed % roofColors.length],
            chimney: (seed % 2 === 0),
            treeSide: (seed % 2 === 0) ? 1 : -1,
            elev: 0,
            seed
          });
        }
      } else if (z === 22 && (seed % 3 === 0)) {
        sceneryList.push({
          kind: (seed % 6 === 0) ? 'oak' : 'flowerPatch',
          lonLat, gx: x, gy: y, scale: 0.78, elev: 0, seed
        });
      } else if (z === 23 && (seed % 3 === 0)) {
        sceneryList.push({kind: 'oak', lonLat, gx: x, gy: y, scale: 0.76, elev: 0, seed});
      }
    }
  }
  sceneryList.sort((a, b) => a.gy - b.gy);

  function findBestZoneAnchor(targetZone, xMinF, xMaxF, yMinF, yMaxF) {
    let bestX = -1, bestY = -1, bestScore = -1;
    const x0 = (GW * xMinF) | 0, x1 = (GW * xMaxF) | 0;
    const y0 = (GH * yMinF) | 0, y1 = (GH * yMaxF) | 0;
    for (let y = y0; y <= y1; y += 12) {
      for (let x = x0; x <= x1; x += 12) {
        const idx = y * GW + x;
        if (zone[idx] !== targetZone || distRoad[idx] < 36 || nearWalkLabelAvoid[idx]) continue;
        let same = 0;
        for (let dy = -18; dy <= 18; dy += 9) {
          for (let dx = -18; dx <= 18; dx += 9) {
            if (zone[(y + dy) * GW + (x + dx)] === targetZone) same++;
          }
        }
        const score = same * 12 + Math.min(90, distRoad[idx]);
        if (score > bestScore) { bestScore = score; bestX = x; bestY = y; }
      }
    }
    return bestX >= 0 ? gxGyToLonLat(bestX, bestY) : null;
  }

  const zoneLabels = [];
  const forestPt = findBestZoneAnchor(20, 0.08, 0.28, 0.24, 0.44) || findBestZoneAnchor(20, 0.56, 0.72, 0.22, 0.38);
  if (forestPt) zoneLabels.push({lonLat: forestPt, text: '솔바람 숲언덕', kind: 'forest'});
  const villagePt = findBestZoneAnchor(21, 0.30, 0.54, 0.22, 0.39);
  if (villagePt) zoneLabels.push({lonLat: villagePt, text: '오솔길 지붕마을', kind: 'village'});
  const schoolPt = findBestZoneAnchor(23, 0.64, 0.84, 0.22, 0.40);
  if (schoolPt) zoneLabels.push({lonLat: schoolPt, text: '배움터 잔디뜰', kind: 'school'});
  const meadowPt = findBestZoneAnchor(22, 0.22, 0.68, 0.62, 0.79) || findBestZoneAnchor(21, 0.24, 0.66, 0.64, 0.79);
  if (meadowPt) zoneLabels.push({lonLat: meadowPt, text: '들꽃 정원마을', kind: 'meadow'});

  // Bake settled ground-only watercolor bloom + precompute each 3D scenery object's bloom weight!
  function buildSettledComposite(routePts, paperPatternTile) {
    const settled = document.createElement('canvas');
    settled.width = GW; settled.height = GH;
    const ctx = settled.getContext('2d');
    ctx.drawImage(sketchCanvas, 0, 0);

    const sampleGxy = [];
    if (!routePts || !routePts.length) {
      ctx.globalAlpha = 0.88;
      ctx.drawImage(vibrantCanvas, 0, 0);
      ctx.globalAlpha = 1;
    } else if (tileMeta) {
      const mask = document.createElement('canvas');
      mask.width = GW; mask.height = GH;
      const mctx = mask.getContext('2d');
      const cWx = mercX(tileMeta.lon, tileMeta.zoom);
      const cWy = mercY(tileMeta.lat, tileMeta.zoom);
      const samples = 24;
      for (let k = 0; k <= samples; k++) {
        const idx = Math.min(routePts.length - 1, Math.round((k / samples) * (routePts.length - 1)));
        const [lon, lat] = routePts[idx];
        const bx = GW / 2 + (mercX(lon, tileMeta.zoom) - cWx) + Math.sin(k * 2.7 + 0.5) * 5;
        const by = GH / 2 + (mercY(lat, tileMeta.zoom) - cWy) + Math.cos(k * 3.1 + 1.1) * 5;
        sampleGxy.push([bx, by]);
        const rg = mctx.createRadialGradient(bx, by, 18, bx, by, 118);
        rg.addColorStop(0.0, 'rgba(255,255,255,1)');
        rg.addColorStop(0.50, 'rgba(255,255,255,0.95)');
        rg.addColorStop(0.78, 'rgba(255,255,255,0.42)');
        rg.addColorStop(1.0, 'rgba(255,255,255,0)');
        mctx.fillStyle = rg;
        mctx.beginPath();
        mctx.arc(bx, by, 118, 0, Math.PI * 2);
        mctx.fill();
      }
      mctx.globalCompositeOperation = 'source-in';
      mctx.drawImage(vibrantCanvas, 0, 0);
      ctx.drawImage(mask, 0, 0);
    }

    if (paperPatternTile) {
      const pat = ctx.createPattern(paperPatternTile, 'repeat');
      if (pat) { ctx.fillStyle = pat; ctx.fillRect(0, 0, GW, GH); }
    }

    // Precompute settled bloom weight [0..1] for each 3D scenery object!
    for (let i = 0; i < sceneryList.length; i++) {
      const it = sceneryList[i];
      if (!sampleGxy.length) { it.bloom = 0.88; continue; }
      let minD2 = Infinity;
      for (let k = 0; k < sampleGxy.length; k++) {
        const dx = it.gx - sampleGxy[k][0], dy = it.gy - sampleGxy[k][1];
        const d2 = dx * dx + dy * dy;
        if (d2 < minD2) minD2 = d2;
      }
      const d = Math.sqrt(minD2);
      it.bloom = d <= 48 ? 1 : d >= 118 ? 0 : 1 - Math.pow((d - 48) / 70, 2);
    }
    return settled;
  }

  return {
    sketchCanvas,
    vibrantCanvas,
    sceneryList,
    zoneLabels,
    cottageWindows,
    snapRouteToRoadField,
    buildSettledComposite,
    settledCacheKey: '',
    settledCanvas: null
  };
}


const STORYBOOK_ASSETS = (() => {
  const worldImg = new Image();
  const peninsulaImg = new Image();
  const aerialImg = new Image();
  const paperWashImg = new Image();
  let worldPixels = null;
  let worldW = 0, worldH = 0;
  const listeners = new Set();
  const liveTiles = new Map();

  const notify = () => listeners.forEach(fn => fn());
  worldImg.onload = () => {
    worldW = worldImg.naturalWidth;
    worldH = worldImg.naturalHeight;
    const c = document.createElement('canvas');
    c.width = worldW;
    c.height = worldH;
    const g = c.getContext('2d', {willReadFrequently: true});
    g.drawImage(worldImg, 0, 0);
    worldPixels = new Uint32Array(g.getImageData(0, 0, worldW, worldH).data.buffer);
    notify();
  };
  peninsulaImg.onload = notify;
  aerialImg.onload = notify;
  paperWashImg.onload = () => {
    for (const e of liveTiles.values()) {
      if (!e.hasPaperWash) e.fairy = null;
    }
    notify();
  };

  worldImg.src = 'world.jpg';
  peninsulaImg.src = 'peninsula.jpg';
  aerialImg.src = 'aerial.jpg';
  paperWashImg.src = 'paper-wash.jpg';

  function getGoogleTile(lat, lon, zoom, routePts) {
    const latFixed = Number(lat.toFixed(4));
    const lonFixed = Number(lon.toFixed(4));
    const key = latFixed.toFixed(4) + ',' + lonFixed.toFixed(4) + ',z' + zoom;
    let entry = liveTiles.get(key);
    if (!entry) {
      const img = new Image();
      entry = {
        img,
        lat: latFixed,
        lon: lonFixed,
        zoom,
        w: 640,
        h: 420,
        ready: false,
        failed: false,
        fairy: null,
        hasPaperWash: false,
        walkCount: 0
      };
      img.onload = () => { entry.ready = true; entry.failed = false; notify(); };
      img.onerror = () => { entry.failed = true; notify(); };
      img.src = 'staticmap.png?lat=' + latFixed.toFixed(4) + '&lon=' + lonFixed.toFixed(4) + '&zoom=' + zoom;
      liveTiles.set(key, entry);
    }
    if (!entry.ready) return entry.failed ? {failed: true} : null;

    const paperReady = Boolean(paperWashImg.complete && paperWashImg.naturalWidth);
    const routeLen = routePts ? routePts.length : 0;
    const routeGrew = routeLen >= 4 && entry.walkCount === 0;
    if (!entry.fairy || (!entry.hasPaperWash && paperReady) || routeGrew) {
      entry.fairy = buildFairyTaleVillageCanvases(
        entry.img,
        paperReady ? paperWashImg : null,
        routePts || [],
        {lat: entry.lat, lon: entry.lon, zoom: entry.zoom}
      );
      entry.hasPaperWash = paperReady;
      entry.walkCount = routeLen;
    }
    return entry;
  }

  function getParkTile(lat, lon, zoom, mode) {
    if (mode !== 'terrain' && mode !== 'hybrid') return null;
    const latFixed = Number(lat.toFixed(4));
    const lonFixed = Number(lon.toFixed(4));
    const key = 'park:' + mode + ':' + latFixed.toFixed(4) + ',' + lonFixed.toFixed(4) + ',z' + zoom;
    let entry = liveTiles.get(key);
    if (!entry) {
      const img = new Image();
      entry = {
        img,
        mode,
        lat: latFixed,
        lon: lonFixed,
        zoom,
        w: 640,
        h: 640,
        ready: false,
        failed: false,
        nightCanvas: null,
        storybookCanvas: null,
        nightStorybookCanvas: null,
        getNightCanvas() {
          if (this.nightCanvas) return this.nightCanvas;
          const nw = this.img.naturalWidth || 640;
          const nh = this.img.naturalHeight || 640;
          const c = document.createElement('canvas');
          c.width = nw;
          c.height = nh;
          const g = c.getContext('2d');
          // Soft moonlight glare reduction for Hanok dawn/night theme!
          g.filter = this.mode === 'terrain'
            ? 'brightness(0.68) contrast(0.95) saturate(0.82)'
            : 'brightness(0.76) contrast(1.03) saturate(0.88)';
          g.drawImage(this.img, 0, 0, nw, nh);
          g.filter = 'none';
          g.fillStyle = this.mode === 'terrain' ? 'rgba(18, 30, 52, 0.30)' : 'rgba(14, 24, 44, 0.22)';
          g.fillRect(0, 0, nw, nh);
          this.nightCanvas = c;
          return c;
        },
        getStorybookCanvas(paper, isNight) {
          if (isNight && this.nightStorybookCanvas) return this.nightStorybookCanvas;
          if (!isNight && this.storybookCanvas) return this.storybookCanvas;
          const nw = this.img.naturalWidth || 640;
          const nh = this.img.naturalHeight || 640;
          const c = document.createElement('canvas');
          c.width = nw;
          c.height = nh;
          const g = c.getContext('2d');
          g.filter = isNight
            ? 'brightness(0.66) sepia(0.32) hue-rotate(140deg) saturate(1.35) contrast(1.05)'
            : 'sepia(0.52) hue-rotate(28deg) saturate(1.55) contrast(1.06) brightness(1.02)';
          g.drawImage(this.img, 0, 0, nw, nh);
          g.filter = 'none';
          g.fillStyle = isNight ? 'rgba(22, 42, 54, 0.28)' : 'rgba(238, 224, 182, 0.26)';
          g.fillRect(0, 0, nw, nh);
          if (paper) {
            const pat = g.createPattern(paper, 'repeat');
            if (pat) {
              g.save();
              g.globalCompositeOperation = 'multiply';
              g.globalAlpha = isNight ? 0.35 : 0.55;
              g.fillStyle = pat;
              g.fillRect(0, 0, nw, nh);
              g.restore();
            }
          }
          const vig = g.createRadialGradient(nw / 2, nh / 2, nw * 0.26, nw / 2, nh / 2, nw * 0.54);
          vig.addColorStop(0, 'rgba(0,0,0,0)');
          vig.addColorStop(1, isNight ? 'rgba(16, 26, 42, 0.42)' : 'rgba(168, 138, 88, 0.32)');
          g.fillStyle = vig;
          g.fillRect(0, 0, nw, nh);
          if (isNight) this.nightStorybookCanvas = c;
          else this.storybookCanvas = c;
          return c;
        }
      };
      img.onload = () => { entry.ready = true; entry.failed = false; notify(); };
      img.onerror = () => { entry.failed = true; notify(); };
      img.src = 'staticmap.png?lat=' + latFixed.toFixed(4) + '&lon=' + lonFixed.toFixed(4) + '&zoom=' + zoom + '&mode=' + mode;
      liveTiles.set(key, entry);
    }
    return entry;
  }


  const R = 108;
  const SIZE = R * 2 + 4;
  const globeCanvas = document.createElement('canvas');
  globeCanvas.width = SIZE;
  globeCanvas.height = SIZE;
  const globeCtx = globeCanvas.getContext('2d');
  const globeImgData = globeCtx.createImageData(SIZE, SIZE);
  const outBuf = new Uint32Array(globeImgData.data.buffer);

  const ASIN_LUT = new Float32Array(2049);
  for (let i = 0; i <= 2048; i++) {
    const y = (i / 1024) - 1;
    ASIN_LUT[i] = 0.5 - Math.asin(Math.max(-1, Math.min(1, y))) / Math.PI;
  }
  const SIN256 = new Float32Array(256);
  for (let i = 0; i < 256; i++) SIN256[i] = Math.sin((i * Math.PI * 2) / 256);

  const diskN = (() => {
    let c = 0;
    const half = SIZE / 2;
    for (let py = 0; py < SIZE; py++) {
      const dy = (py + 0.5 - half) / R;
      for (let px = 0; px < SIZE; px++) {
        const dx = (px + 0.5 - half) / R;
        if (dx * dx + dy * dy <= 1.0) c++;
      }
    }
    return c;
  })();

  const diskIdx = new Int32Array(diskN);
  const diskXs = new Float32Array(diskN);
  const diskYs = new Float32Array(diskN);
  const diskZs = new Float32Array(diskN);
  const diskRim = new Float32Array(diskN);
  const diskAlpha = new Int32Array(diskN);
  {
    let k = 0;
    const half = SIZE / 2;
    for (let py = 0; py < SIZE; py++) {
      const dy = (py + 0.5 - half) / R;
      for (let px = 0; px < SIZE; px++) {
        const dx = (px + 0.5 - half) / R;
        const r2 = dx * dx + dy * dy;
        if (r2 > 1.0) continue;
        const r = Math.sqrt(r2);
        const zs = Math.sqrt(Math.max(0, 1.0 - r2));
        const edge = r > 0.972 ? Math.max(0, (1.0 - r) / 0.028) : 1.0;
        diskIdx[k] = py * SIZE + px;
        diskXs[k] = dx;
        diskYs[k] = -dy;
        diskZs[k] = zs;
        diskRim[k] = Math.pow(1 - zs, 2.7);
        diskAlpha[k] = ((edge * 255) | 0) << 24;
        k++;
      }
    }
  }

  const paperTile = document.createElement('canvas');
  paperTile.width = 96;
  paperTile.height = 96;
  const pctx = paperTile.getContext('2d');
  for (let i = 0; i < 420; i++) {
    const x = (i * 53) % 96;
    const y = (i * 31 + 17) % 96;
    pctx.fillStyle = i % 2 ? 'rgba(118,96,64,0.045)' : 'rgba(255,250,235,0.055)';
    pctx.fillRect(x, y, (i % 3) + 1, 1);
  }

  const glowSprite = document.createElement('canvas');
  glowSprite.width = 48;
  glowSprite.height = 48;
  {
    const gctx = glowSprite.getContext('2d');
    const rg = gctx.createRadialGradient(24, 24, 1.2, 24, 24, 23);
    rg.addColorStop(0.0, 'rgba(255, 253, 224, 1)');
    rg.addColorStop(0.22, 'rgba(255, 238, 142, 0.88)');
    rg.addColorStop(0.55, 'rgba(246, 204, 78, 0.34)');
    rg.addColorStop(1.0, 'rgba(246, 204, 78, 0)');
    gctx.fillStyle = rg;
    gctx.beginPath();
    gctx.arc(24, 24, 23, 0, Math.PI * 2);
    gctx.fill();
  }

  function renderGlobe(uCenter, vCenter, cloudShift) {
    if (!worldPixels) return null;
    outBuf.fill(0);
    const lon0 = (uCenter - 0.5) * Math.PI * 2;
    const lat0 = (0.5 - vCenter) * Math.PI;
    const sinLon = Math.sin(lon0), cosLon = Math.cos(lon0);
    const sinLat = Math.sin(lat0), cosLat = Math.cos(lat0);

    const Rx = cosLon, Rz = -sinLon;
    const Ux = -sinLat * sinLon, Uy = cosLat, Uz = -sinLat * cosLon;
    const Fx = cosLat * sinLon, Fy = sinLat, Fz = cosLat * cosLon;

    const invTwoPi = 1 / (Math.PI * 2);
    const wMask = worldW - 1;
    const hMax = worldH - 1;

    for (let i = 0; i < diskN; i++) {
      const xs = diskXs[i], ys = diskYs[i], zs = diskZs[i];
      const X = xs * Rx + ys * Ux + zs * Fx;
      const Y = ys * Uy + zs * Fy;
      const Z = xs * Rz + ys * Uz + zs * Fz;

      let u = Math.atan2(X, Z) * invTwoPi + 0.5;
      if (u < 0) u += 1; else if (u >= 1) u -= 1;
      const yi = ((Y < -1 ? -1 : Y > 1 ? 1 : Y) + 1) * 1024;
      const v = ASIN_LUT[yi | 0];

      const tx = ((u * worldW) | 0) & wMask;
      const ty = Math.min(hMax, Math.max(0, (v * worldH) | 0));
      const abgr = worldPixels[ty * worldW + tx];

      let r = abgr & 255;
      let g = (abgr >> 8) & 255;
      let b = (abgr >> 16) & 255;

      const s1 = SIN256[(((u + cloudShift) * 1024 + SIN256[((v * 570) | 0) & 255] * 56) | 0) & 255];
      const s2 = SIN256[(((v - cloudShift * 0.3) * 768 + u * 384 + 64) | 0) & 255];
      const wisp = s1 * s2;
      if (wisp > 0.52) {
        const cw = Math.min(0.46, (wisp - 0.52) * 0.95);
        r += (252 - r) * cw;
        g += (250 - g) * cw;
        b += (244 - b) * cw;
      }

      const sun = xs * 0.40 + ys * 0.28 + zs * 0.87;
      const shade = 0.44 + 0.62 * (sun > 0 ? sun : 0);
      r = r * shade * 1.03;
      g = g * shade * 1.01;
      b = b * (shade * 0.95 + 0.08);

      const rim = diskRim[i];
      r += (192 - r) * rim * 0.62;
      g += (224 - g) * rim * 0.68;
      b += (248 - b) * rim * 0.74;

      const rc = r > 255 ? 255 : r | 0;
      const gc = g > 255 ? 255 : g | 0;
      const bc = b > 255 ? 255 : b | 0;
      outBuf[diskIdx[i]] = diskAlpha[i] | (bc << 16) | (gc << 8) | rc;
    }
    globeCtx.putImageData(globeImgData, 0, 0);
    return {canvas: globeCanvas, radius: R, size: SIZE};
  }

  return {
    get peninsulaImg() { return peninsulaImg.complete && peninsulaImg.naturalWidth ? peninsulaImg : null; },
    get aerialImg() { return aerialImg.complete && aerialImg.naturalWidth ? aerialImg : null; },
    getGoogleTile,
    getParkTile,
    paperTile,
    glowSprite,
    renderGlobe,
    onReady(fn) { listeners.add(fn); return () => listeners.delete(fn); }
  };
})();

// Snap mountain hike GPS points onto offline national park trail polylines (within ~30m)
function snapRouteToParkTrails(rawPts, trailLines) {
  if (!rawPts || rawPts.length < 3 || !trailLines || !trailLines.length) {
    return {snapped: rawPts || [], meters: 0};
  }
  const cosLat = Math.cos(rawPts[0][1] * Math.PI / 180);
  const maxDeg = 30 / 111195;
  const maxDeg2 = maxDeg * maxDeg;

  const snapped = rawPts.map(pt => {
    const px = pt[0], py = pt[1];
    let bestD2 = maxDeg2, bx = px, by = py;
    for (let l = 0; l < trailLines.length; l++) {
      const line = trailLines[l];
      for (let i = 1; i < line.length; i++) {
        const ax = line[i - 1][0], ay = line[i - 1][1];
        const cx = line[i][0], cy = line[i][1];
        const vx = (cx - ax) * cosLat, vy = cy - ay;
        const wx = (px - ax) * cosLat, wy = py - ay;
        const len2 = vx * vx + vy * vy;
        const t = len2 > 0 ? Math.max(0, Math.min(1, (wx * vx + wy * vy) / len2)) : 0;
        const qx = ax + (cx - ax) * t, qy = ay + (cy - ay) * t;
        const dx = (px - qx) * cosLat, dy = py - qy;
        const d2 = dx * dx + dy * dy;
        if (d2 < bestD2) { bestD2 = d2; bx = qx; by = qy; }
      }
    }
    return [px + (bx - px) * 0.88, py + (by - py) * 0.88, pt[2] !== false];
  });

  let meters = 0;
  for (let i = 1; i < snapped.length; i++) {
    if (snapped[i][2]) {
      meters += Math.hypot((snapped[i][0] - snapped[i - 1][0]) * cosLat, snapped[i][1] - snapped[i - 1][1]) * 111195;
    }
  }
  return {snapped, meters: Math.round(meters)};
}

// Trace the visible portion of a route without joining disconnected sections.
function traceRouteRange(ctx, projected, distances, startPx, endPx, yShift = 0) {
  ctx.beginPath();
  let tip = projected[0];
  let started = false;
  for (let i = 1; i < projected.length; i++) {
    const [x1, y1, connected] = projected[i];
    if (!connected) {
      started = false;
      continue;
    }
    const d0 = distances[i - 1], d1 = distances[i];
    if (d1 <= startPx || d1 === d0) continue;
    if (d0 >= endPx) break;
    const [x0, y0] = projected[i - 1];
    const from = (Math.max(d0, startPx) - d0) / (d1 - d0);
    const to = (Math.min(d1, endPx) - d0) / (d1 - d0);
    if (!started) {
      ctx.moveTo(x0 + (x1 - x0) * from, y0 + (y1 - y0) * from + yShift);
      started = true;
    }
    tip = [x0 + (x1 - x0) * to, y0 + (y1 - y0) * to];
    ctx.lineTo(tip[0], tip[1] + yShift);
  }
  return tip;
}

const trailPlaceTypes = {
  summit: '정상·봉우리', shelter: '대피소', visitorCenter: '탐방지원센터',
  viewpoint: '전망대', temple: '사찰', valley: '계곡', waterfall: '폭포',
  pass: '고개', ridge: '능선', gate: '문·성문', restArea: '쉼터', loopTrail: '둘레길', trailEnd: '탐방로 종점'
};

function loadTrailCatalog(data) {
  const places = data.places || {};
  const knownPlace = id => typeof id === 'string' && Object.hasOwn(places, id) && places[id]?.name;
  const samePoint = (a, b) => a[0] === b[0] && a[1] === b[1];
  return (data.previews || []).map(trail => {
    const points = Array.isArray(trail.points) ? trail.points : [];
    const end = points.length - 1;
    const roundTrip = trail.kind === 'loop' || trail.kind === 'outAndBack';
    const valid = end > 0 && points.every(point => Array.isArray(point) &&
      Number.isFinite(point[0]) && Math.abs(point[0]) <= 180 &&
      Number.isFinite(point[1]) && Math.abs(point[1]) <= 90) &&
      points.some(point => !samePoint(point, points[0])) &&
      (!roundTrip || samePoint(points[0], points[end]));
    const status = trail.status === 'pending' ? 'pending' : valid && trail.status !== 'missing' ? 'ready' : 'missing';
    const stops = (trail.stops || []).filter(stop => knownPlace(stop.place)).map(stop => ({
      id: stop.place,
      ...places[stop.place],
      pointIndex: stop.pointIndex,
      arrivalMinutes: stop.arrivalMinutes,
      arrivalMeters: stop.arrivalMeters
    })).filter(stop => status !== 'ready' ||
      (Number.isInteger(stop.pointIndex) && stop.pointIndex >= 0 && stop.pointIndex <= end));
    const namedEndpoint = id => {
      if (!knownPlace(id)) return null;
      return stops.find(stop => stop.id === id && stop.pointIndex !== 0) ||
        {id, ...places[id], pointIndex: end};
    };
    const destination = namedEndpoint(trail.destination) || namedEndpoint(trail.officialDestination) ||
      stops.find(stop => stop.pointIndex === end && end > 0);
    const destinations = new Map();
    for (const stop of stops) {
      if (stop.pointIndex !== 0 && !destinations.has(stop.id)) destinations.set(stop.id, stop);
    }
    if (destination && !destinations.has(destination.id)) destinations.set(destination.id, destination);
    return {...trail, points, status, stops, destination, destinations};
  });
}

function trailPreviewStops(trail, selectedPlace) {
  const destination = trail.destinations.get(selectedPlace) || trail.destination;
  const end = trail.points.length - 1;
  const roundTrip = trail.kind === 'loop' || trail.kind === 'outAndBack';
  let stops = [...trail.stops];
  if (trail.status === 'ready') {
    if (destination && !stops.includes(destination)) stops.push(destination);
    if (!stops.some(stop => stop.pointIndex === 0)) stops.unshift({pointIndex:0});
    if (!stops.some(stop => stop.pointIndex === end)) {
      const start = roundTrip ? stops.find(stop => stop.pointIndex === 0) : {};
      stops.push({...start, pointIndex:end, arrivalMinutes:undefined});
    }
    stops.sort((a, b) => a.pointIndex - b.pointIndex);
  }
  return stops.map((stop, index) => {
    const isDestination = destination ? stop.id === destination.id && (index > 0 || !roundTrip) :
      index === stops.length - 1;
    return {...stop, isDestination, role: index === 0 ? '출발' : index === stops.length - 1 ?
      (roundTrip ? '복귀' : isDestination ? '목적지' : '종점') : isDestination ? '목적지' : '경유'};
  });
}

class TrekkingMap {
  constructor(canvas, caption, badge, onCorrectionInfo) {
    this.canvas = canvas;
    this.caption = caption;
    this.badge = badge || null;
    this.onCorrectionInfo = onCorrectionInfo || null;
    this.ctx = canvas.getContext('2d', {alpha: false});
    this.rawRoute = [];
    this.route = [];
    this.snappedCache = null;
    this.rawMeters = 0;
    this.snappedMeters = 0;
    this.lines = [];
    this.trailPreviews = [];
    this.trailSource = '';
    this.parkBaseMode = 'terrain';
    this.showAllTrails = true;
    this.walkedPoints = [];
    this.coverageStats = null;
    this.coverageCacheKey = '';
    this.recordMeta = null;
    this.showStamps = true;
    this.gpsSnap = true;
    this.is3D = true;
    this.viewTilt = 0.72; // ~41.3° Google Earth Storybook Diorama tilt!
    this.tiltRaf = 0;
    this.badgeTimer = 0;
    this.pointers = new Map();
    this.zoom = 1;
    this.offset = [0, 0];
    this.routeProgress = 1;
    this.coursePreview = null;
    this.coursePreviewFrame = 0;
    this.introRaf = 0;
    this.ambientRaf = 0;
    this.introState = null;
    this.autoFitPending = false;
    this.paperPat = null;
    this.staticViewCanvas = null;
    this.staticViewKey = '';
    this.cachedOverlay = null;
    this._lastScene = document.documentElement.dataset.scene || '';

    this.unsubAssets = STORYBOOK_ASSETS.onReady(() => {
      this.snappedCache = null;
      this.staticViewKey = '';
      this.draw();
    });
    this.observer = new ResizeObserver(() => { this.staticViewKey = ''; this.draw(); });
    this.observer.observe(canvas);
    this.sceneObserver = new MutationObserver(() => {
      const cur = document.documentElement.dataset.scene || '';
      if (cur === this._lastScene) return;
      this._lastScene = cur;
      this.staticViewKey = '';
      this.draw();
    });
    this.sceneObserver.observe(document.documentElement, {attributes: true, attributeFilter: ['data-scene']});

    canvas.addEventListener('wheel', event => {
      event.preventDefault();
      if (this.introState) this.stopIntro(true);
      this.scaleAt(event.offsetX, event.offsetY, Math.exp(-event.deltaY * .002));
    }, {passive:false});
    canvas.addEventListener('pointerdown', event => {
      if (this.introState) {
        this.stopIntro(true);
        return;
      }
      canvas.setPointerCapture(event.pointerId);
      this.pointers.set(event.pointerId, [event.offsetX, event.offsetY]);
    });
    canvas.addEventListener('pointermove', event => {
      const before = this.pointers.get(event.pointerId);
      if (!before) return;
      const next = [event.offsetX, event.offsetY];
      const other = [...this.pointers].find(([id]) => id !== event.pointerId)?.[1];
      this.pointers.set(event.pointerId, next);
      if (other) {
        const ratio = Math.hypot(next[0]-other[0], next[1]-other[1]) /
          Math.max(1, Math.hypot(before[0]-other[0], before[1]-other[1]));
        this.scaleAt((before[0]+other[0])/2, (before[1]+other[1])/2, ratio);
      }
      this.offset[0] += (next[0]-before[0])/(other ? 2 : 1);
      this.offset[1] += (next[1]-before[1])/(other ? 2 : 1);
      this.staticViewKey = '';
      this.draw();
    });
    for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      canvas.addEventListener(event, e => {
        this.pointers.delete(e.pointerId);
        this.staticViewKey = '';
      });
    }
    this.startAmbient();
  }

  toggle3D() {
    this.is3D = !this.is3D;
    const fromTilt = this.viewTilt;
    const toTilt = this.is3D ? 0.72 : 0.0;
    if (this.tiltRaf) cancelAnimationFrame(this.tiltRaf);
    const start = performance.now();
    const dur = 360;
    const step = now => {
      const p = Math.min(1, (now - start) / dur);
      const ease = 1 - Math.pow(1 - p, 3);
      this.viewTilt = fromTilt + (toTilt - fromTilt) * ease;
      this.staticViewKey = '';
      this.draw(now);
      if (p < 1) this.tiltRaf = requestAnimationFrame(step);
      else this.tiltRaf = 0;
    };
    this.tiltRaf = requestAnimationFrame(step);
    return this.is3D;
  }

  toggleGpsSnap() {
    this.gpsSnap = !this.gpsSnap;
    this.refreshActiveRoute();
    this.staticViewKey = '';
    this.draw();
    return this.gpsSnap;
  }

  ensureBounds() {
    if (!this.bounds) {
      const villageMode = this.isVillageMode();
      this.bounds = this.extent(
        villageMode
          ? (this.route.length ? this.route : this.rawRoute)
          : (this.lines.length ? this.lines.flat() : this.route)
      );
    }
    return this.bounds;
  }

  computeParkTileSpec() {
    const def = this.mountain?.parkTile || {
      lon: this.mountain?.center?.[0] || 0,
      lat: this.mountain?.center?.[1] || 0,
      zoom: 13
    };
    const bounds = this.ensureBounds();
    if (!bounds) return def;
    const [xmin, ymin, xmax, ymax] = bounds;
    const fitsTile = (tLon, tLat, z) => {
      const cx = mercX(tLon, z), cy = mercY(tLat, z);
      return Math.abs(mercX(xmin, z) - cx) < 285 &&
             Math.abs(mercX(xmax, z) - cx) < 285 &&
             Math.abs(mercY(ymin, z) - cy) < 285 &&
             Math.abs(mercY(ymax, z) - cy) < 285;
    };
    if (fitsTile(def.lon, def.lat, def.zoom)) return def;
    const cLon = Math.round(((xmin + xmax) / 2) / 0.05) * 0.05;
    const cLat = Math.round(((ymin + ymax) / 2) / 0.05) * 0.05;
    for (const z of [13, 12, 11]) {
      if (fitsTile(cLon, cLat, z)) {
        return { lon: Number(cLon.toFixed(4)), lat: Number(cLat.toFixed(4)), zoom: z };
      }
    }
    return { lon: Number(cLon.toFixed(4)), lat: Number(cLat.toFixed(4)), zoom: 11 };
  }

  setParkBaseMode(mode) {
    if (!['storybook', 'terrain', 'hybrid'].includes(mode)) return this.parkBaseMode;
    this.parkBaseMode = mode;
    this.updateParkCaption();
    this.staticViewKey = '';
    this.draw();
    return this.parkBaseMode;
  }

  setShowAllTrails(on) {
    this.showAllTrails = Boolean(on);
    this.staticViewKey = '';
    this.draw();
    return this.showAllTrails;
  }

  setWalkedPoints(points) {
    this.walkedPoints = Array.isArray(points) ? points : [];
    this.coverageCacheKey = '';
    this.staticViewKey = '';
    this.draw();
  }

  updateParkCaption() {
    if (!this.caption || !this.mountain) return;
    if (this.isVillageMode()) {
      if (this.parkBaseMode === 'terrain') {
        this.caption.textContent = 'Google 등고선 지형도 (오프라인 자동 캐시) · 도로 벡터 GPS 보정';
      } else if (this.parkBaseMode === 'hybrid') {
        this.caption.textContent = 'Google 실제 위성 지도 (오프라인 자동 캐시) · 도로 벡터 GPS 보정';
      } else {
        this.caption.textContent = 'Google Maps API · 도로 벡터 GPS 보정 & 3D 동화 디오라마';
      }
      return;
    }
    const src = this.trailSource || '국립공원 탐방로';
    if (this.parkBaseMode === 'terrain') {
      this.caption.textContent = 'Google 등고선 지형도 (오프라인 자동 캐시) · ' + src;
    } else if (this.parkBaseMode === 'hybrid') {
      this.caption.textContent = 'Google 실제 위성 지도 (오프라인 자동 캐시) · ' + src;
    } else {
      this.caption.textContent = src + ' · 등산로 벡터 GPS 보정 & 3D 동화 뷰';
    }
  }

  ensureTrailCoverage() {
    if (!this.lines.length) {
      this.coverageStats = null;
      return null;
    }
    const routeRef = this.route.length ? this.route : this.rawRoute;
    const key = this.mountain?.file + ':' + this.lines.length + ':w' + this.walkedPoints.length + ':r' + routeRef.length;
    if (this.coverageCacheKey === key && this.coverageStats) return this.coverageStats;

    const allWalked = this.walkedPoints.length
      ? (routeRef.length ? this.walkedPoints.concat(routeRef) : this.walkedPoints)
      : routeRef;
    const cosLat = Math.cos((this.mountain?.center?.[1] || 36.5) * Math.PI / 180);
    // Bucket walked points into ~0.001 deg (~100m) spatial grid for instant O(1) lookup!
    const grid = new Map();
    for (let i = 0; i < allWalked.length; i++) {
      const p = allWalked[i];
      const gx = Math.floor(p[0] * 1000), gy = Math.floor(p[1] * 1000);
      const gk = gx + ',' + gy;
      let cell = grid.get(gk);
      if (!cell) { cell = []; grid.set(gk, cell); }
      cell.push(p);
    }
    const maxDeg = 48 / 111195;
    const maxDeg2 = maxDeg * maxDeg;
    const isNearWalk = (lon, lat) => {
      if (!grid.size) return false;
      const gx = Math.floor(lon * 1000), gy = Math.floor(lat * 1000);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const cell = grid.get((gx + dx) + ',' + (gy + dy));
          if (!cell) continue;
          for (let k = 0; k < cell.length; k++) {
            const dLon = (lon - cell[k][0]) * cosLat;
            const dLat = lat - cell[k][1];
            if (dLon * dLon + dLat * dLat <= maxDeg2) return true;
          }
        }
      }
      return false;
    };

    let totalMeters = 0;
    let walkedMeters = 0;
    const segMask = [];
    for (let l = 0; l < this.lines.length; l++) {
      const line = this.lines[l];
      const mask = new Uint8Array(Math.max(0, line.length - 1));
      for (let i = 1; i < line.length; i++) {
        const [x0, y0] = line[i - 1];
        const [x1, y1] = line[i];
        const segM = Math.hypot((x1 - x0) * cosLat, y1 - y0) * 111195;
        totalMeters += segM;
        if (grid.size && (isNearWalk((x0 + x1) * 0.5, (y0 + y1) * 0.5) || isNearWalk(x0, y0) || isNearWalk(x1, y1))) {
          mask[i - 1] = 1;
          walkedMeters += segM;
        }
      }
      segMask.push(mask);
    }
    const totalKm = totalMeters / 1000;
    const walkedKm = walkedMeters / 1000;
    let percent = totalMeters > 0 ? Math.round((walkedMeters / totalMeters) * 100) : 0;
    if (walkedMeters >= 80 && percent === 0) percent = 1;
    if (percent > 100) percent = 100;
    this.coverageStats = {totalKm, walkedKm, percent, segMask};
    this.coverageCacheKey = key;
    return this.coverageStats;
  }

  startAmbient() {
    if (this.ambientRaf || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const loop = now => {
      if (!this.canvas.isConnected) { this.ambientRaf = 0; return; }
      if (!document.hidden && !this.introState && !this.tiltRaf && this.pointers.size === 0) {
        this.draw(now);
      }
      this.ambientRaf = requestAnimationFrame(loop);
    };
    this.ambientRaf = requestAnimationFrame(loop);
  }

  isVillageMode() {
    if (!this.mountain) return false;
    const pts = this.rawRoute.length ? this.rawRoute : this.route;
    if (this.mountain.kind === 'village') return true;
    if (pts.length >= 2) {
      const ext = this.extent(pts);
      const rLon = (ext[0] + ext[2]) / 2;
      const rLat = (ext[1] + ext[3]) / 2;
      if (Math.hypot(rLon - this.mountain.center[0], rLat - this.mountain.center[1]) > 0.08) return true;
    }
    return false;
  }

  computeTileSpec() {
    if (typeof previewTrails !== 'undefined' && previewTrails.village?.tileMeta && this.mountain?.kind === 'village') {
      return previewTrails.village.tileMeta;
    }
    const pts = this.rawRoute.length ? this.rawRoute : this.route;
    if (pts.length >= 2) {
      const [xmin, ymin, xmax, ymax] = this.extent(pts);
      const lat = (ymin + ymax) / 2;
      const lon = (xmin + xmax) / 2;
      let chosenZ = 13;
      for (let z = 16; z >= 13; z--) {
        const sw = Math.abs(mercX(xmax, z) - mercX(xmin, z));
        const sh = Math.abs(mercY(ymin, z) - mercY(ymax, z));
        if (sw <= 490 && sh <= 310) { chosenZ = z; break; }
      }
      return {lat, lon, zoom: chosenZ};
    }
    const [lon, lat] = this.locationCenter || this.mountain?.center || mountains[0].center;
    return {lat, lon, zoom: 16};
  }

  currentPeninsulaFocus() {
    const pts = this.route.length ? this.route : this.rawRoute;
    if (pts.length >= 2) {
      const [xmin, ymin, xmax, ymax] = this.extent(pts);
      const lon = (xmin + xmax) / 2, lat = (ymin + ymax) / 2;
      const fx = Math.max(0.28, Math.min(0.72, 0.46 + (lon - 126.98) * 0.068));
      const fy = Math.max(0.18, Math.min(0.80, 0.22 + (37.66 - lat) * 0.182));
      return [fx, fy];
    }
    return this.mountain?.pen || [0.47, 0.25];
  }

  // Recomputes Road-Magnet Snapped GPS Route whenever rawRoute or road field becomes ready!
  refreshActiveRoute() {
    if (!this.rawRoute.length) {
      this.route = [];
      return;
    }
    // Compute raw distance once
    let rMeters = 0;
    for (let i = 1; i < this.rawRoute.length; i++) {
      if (this.rawRoute[i][2] !== false) {
        const cosL = Math.cos(this.rawRoute[i][1] * Math.PI / 180);
        rMeters += Math.hypot((this.rawRoute[i][0] - this.rawRoute[i - 1][0]) * cosL, this.rawRoute[i][1] - this.rawRoute[i - 1][1]) * 111195;
      }
    }
    this.rawMeters = this.recordMeta?.rawMeters || this.recordMeta?.meters || Math.round(rMeters);

    if (!this.gpsSnap) {
      this.route = this.rawRoute;
      this.onCorrectionInfo?.({snapped: false, meters: this.rawMeters, rawMeters: this.rawMeters});
      return;
    }

    const villageMode = this.isVillageMode();
    const cacheId = (villageMode ? 'v:' : 'p:') + this.rawRoute.length + ':' + (this.rawRoute[0]?.[0] || 0);
    if (!this.snappedCache || this.snappedCache.id !== cacheId) {
      if (villageMode) {
        const spec = this.computeTileSpec();
        const tile = STORYBOOK_ASSETS.getGoogleTile(spec.lat, spec.lon, spec.zoom, this.rawRoute);
        if (tile && tile.fairy && tile.fairy.snapRouteToRoadField) {
          const res = tile.fairy.snapRouteToRoadField(this.rawRoute);
          this.snappedCache = {id: cacheId, snapped: res.snapped, meters: res.meters};
        }
      } else if (this.lines.length) {
        const res = snapRouteToParkTrails(this.rawRoute, this.lines);
        this.snappedCache = {id: cacheId, snapped: res.snapped, meters: res.meters};
      }
    }

    if (this.snappedCache && this.snappedCache.snapped.length) {
      this.route = this.snappedCache.snapped;
      this.snappedMeters = this.snappedCache.meters || this.rawMeters;
      this.onCorrectionInfo?.({snapped: true, meters: this.snappedMeters, rawMeters: this.rawMeters});
    } else {
      this.route = this.rawRoute;
      this.snappedMeters = this.rawMeters;
    }
  }

  async select(mountain) {
    if (this.mountain === mountain) return;
    this.clearCoursePreview();
    const live = Boolean(this.allowLocation && mountain.kind === 'village');
    if (live !== Boolean(this.liveVillage)) {
      this.liveVillage = live;
      this.myLocation = this.locationCenter = null;
      if (bridge) send('mapLocation', {enabled: live});
    }
    this.mountain = mountain;
    this.lines = [];
    this.trailPreviews = [];
    this.bounds = null;
    this.snappedCache = null;
    this.staticViewKey = '';
    this.fit();
    if (mountain.kind === 'village') {
      this.caption.textContent = 'Google Maps API (©2026 TMap) · 도로 벡터 GPS 자석 보정 & 3D 동화 디오라마';
      this.draw();
      return;
    }
    this.caption.textContent = '등산로를 불러오는 중';
    try {
      let data;
      if (typeof previewTrails !== 'undefined' && previewTrails[mountain.file]) {
        data = previewTrails[mountain.file];
      } else {
        const response = await fetch(mountain.file + '.json');
        if (!response.ok) throw new Error('trail data missing');
        data = await response.json();
      }
      if (this.mountain !== mountain || !this.canvas.isConnected) return;
      this.trailPreviews = loadTrailCatalog(data);
      const previewLines = this.trailPreviews
        .filter(trail => trail.status === 'ready' && trail.points.length > 1)
        .map(trail => trail.points);
      this.lines = [...(data.lines || []), ...previewLines];
      this.trailSource = data.source || '국립공원 탐방로';
      this.snappedCache = null;
      this.coverageCacheKey = '';
      this.refreshActiveRoute();
      this.bounds = this.autoFitPending && this.route.length ? this.extent(this.route) : null;
      this.staticViewKey = '';
      this.updateParkCaption();
      this.draw();
    } catch {
      if (this.mountain !== mountain) return;
      this.caption.textContent = '기본 등산로 데이터 없음 · GPS 경로 표시 가능';
      this.draw();
    }
  }

  dispose() {
    this.clearCoursePreview();
    if (this.liveVillage && bridge) send('mapLocation', {enabled:false});
    this.stopIntro(false);
    if (this.badgeTimer) clearTimeout(this.badgeTimer);
    if (this.tiltRaf) cancelAnimationFrame(this.tiltRaf);
    if (this.ambientRaf) cancelAnimationFrame(this.ambientRaf);
    this.ambientRaf = 0;
    this.sceneObserver?.disconnect();
    this.unsubAssets?.();
    this.observer.disconnect();
  }

  flashBadge(message, durationMs = 2400) {
    if (!this.badge || this.introState) return;
    if (this.badgeTimer) clearTimeout(this.badgeTimer);
    this.badge.textContent = message;
    this.badge.hidden = false;
    this.staticViewKey = '';
    this.draw();
    this.badgeTimer = setTimeout(() => {
      this.badgeTimer = 0;
      if (!this.introState && this.badge) {
        this.badge.hidden = true;
        this.staticViewKey = '';
        this.draw();
      }
    }, durationMs);
  }

  setRoute(route, autoFit = false, meta = null) {
    this.rawRoute = route || [];
    if (meta) this.recordMeta = meta;
    this.snappedCache = null;
    this.refreshActiveRoute();
    if (autoFit) this.autoFitPending = true;
    if (this.autoFitPending && this.route.length) {
      this.bounds = this.extent(this.route);
    } else if (!this.lines.length && this.zoom === 1 && this.offset.every(x => x === 0)) {
      this.bounds = null;
    }
    this.staticViewKey = '';
    this.draw();
  }

  fitRoute() {
    this.stopIntro(false);
    this.routeProgress = 1;
    const targetPts = this.route.length >= 2
      ? this.route
      : (this.walkedPoints.length >= 2 ? this.walkedPoints : (this.route.length ? this.route : this.walkedPoints));
    if (!targetPts || !targetPts.length) {
      return 'empty';
    }
    const ext = this.extent(targetPts);
    // Pad single-point or very tight clusters slightly (~120m) so zoom stays comfortable
    if (Math.abs(ext[2] - ext[0]) < 0.0014) { ext[0] -= 0.0008; ext[2] += 0.0008; }
    if (Math.abs(ext[3] - ext[1]) < 0.0014) { ext[1] -= 0.0008; ext[3] += 0.0008; }
    this.bounds = ext;
    this.zoom = 1;
    this.offset = [0, 0];
    this.staticViewKey = '';
    this.draw();
    return this.route.length ? 'active' : 'walked';
  }

  fit() {
    const wasModified = this.bounds !== null || Math.abs(this.zoom - 1) > 0.01 || Math.hypot(this.offset[0], this.offset[1]) > 2;
    this.stopIntro(false);
    this.routeProgress = 1;
    this.autoFitPending = false;
    this.bounds = null;
    this.zoom = 1;
    this.offset = [0, 0];
    this.staticViewKey = '';
    this.draw();
    return wasModified;
  }

  clearCoursePreview() {
    cancelAnimationFrame(this.coursePreviewFrame);
    this.coursePreviewFrame = 0;
    this.coursePreview = null;
  }

  playCoursePreview(trail, selectedPlace) {
    if (trail?.status !== 'ready') return;
    this.clearCoursePreview();
    this.fit();
    this.bounds = this.extent(trail.points);
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const preview = this.coursePreview = {trail, stops: trailPreviewStops(trail, selectedPlace), progress: reduce ? 1 : 0};
    const start = performance.now();
    const animate = now => {
      preview.progress = Math.min(1, (now - start) / 4000);
      this.draw(now);
      this.coursePreviewFrame = preview.progress < 1 ? requestAnimationFrame(animate) : 0;
    };
    this.draw();
    if (!reduce) this.coursePreviewFrame = requestAnimationFrame(animate);
  }

  drawCoursePreview(ctx, project) {
    const preview = this.coursePreview;
    if (!preview || preview.progress <= 0) return;
    if (preview.project !== project) {
      const projected = [], distances = [];
      let total = 0;
      for (const point of preview.trail.points) {
        const [x, y] = project(point, 0);
        const previous = projected.at(-1);
        if (previous) total += Math.hypot(x - previous[0], y - previous[1]);
        projected.push([x, y, Boolean(previous)]);
        distances.push(total);
      }
      Object.assign(preview, {project, projected, distances, total});
    }

    ctx.save();
    ctx.lineCap = ctx.lineJoin = 'round';
    const tip = traceRouteRange(ctx, preview.projected, preview.distances, 0, preview.total * preview.progress);
    ctx.strokeStyle = '#fff7ef';
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.strokeStyle = '#f31835';
    ctx.lineWidth = 3.5;
    ctx.stroke();
    if (tip && preview.progress < 1) {
      ctx.beginPath();
      ctx.arc(tip[0], tip[1], 4, 0, Math.PI * 2);
      ctx.fillStyle = '#f31835';
      ctx.fill();
      ctx.strokeStyle = '#fff7ef';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    this.drawCourseStops(ctx, preview);
    ctx.restore();
  }

  drawCourseStops(ctx, preview) {
    ctx.font = '700 11px system-ui';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const markers = new Map();
    for (const [index, stop] of preview.stops.entries()) {
      const [x, y] = preview.projected[stop.pointIndex];
      const key = x + ',' + y;
      if (!markers.has(key)) markers.set(key, {x, y, numbers: [], color: '#364861'});
      const marker = markers.get(key);
      marker.numbers.push(index + 1);
      if (stop.isDestination) marker.color = '#ac1530';
      else if (index === 0) marker.color = '#18614c';
    }
    for (const {x, y, numbers, color} of markers.values()) {
      const label = numbers.join('·');
      const width = Math.max(18, ctx.measureText(label).width + 10);
      ctx.beginPath();
      ctx.roundRect(x - width / 2, y - 9, width, 18, 9);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#fff7ef';
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.fillText(label, x, y + 0.5);
    }
  }

  playIntro(force = false) {
    if (!force && matchMedia('(prefers-reduced-motion: reduce)').matches) {
      if (this.route.length) this.bounds = this.extent(this.route);
      this.routeProgress = 1;
      this.staticViewKey = '';
      this.draw();
      return;
    }
    this.stopIntro(false);
    this.refreshActiveRoute();
    if (this.route.length) this.bounds = this.extent(this.route);
    this.zoom = 1;
    this.offset = [0, 0];
    this.routeProgress = 0;
    this.staticViewKey = '';

    if (this.isVillageMode()) {
      const spec = this.computeTileSpec();
      STORYBOOK_ASSETS.getGoogleTile(spec.lat, spec.lon, spec.zoom, this.rawRoute);
      if (this.parkBaseMode === 'terrain' || this.parkBaseMode === 'hybrid') {
        STORYBOOK_ASSETS.getParkTile(spec.lat, spec.lon, spec.zoom, this.parkBaseMode);
      }
    }

    const start = performance.now();
    const duration = 6500;
    const stars = Array.from({length: 36}, (_, i) => ({
      x: ((i * 73 + 19) % 100) / 100,
      y: ((i * 41 + 7) % 100) / 100,
      r: (i % 5 === 0) ? 2.0 : 1.1 + (i % 3) * 0.35,
      twinkle: i * 0.7
    }));
    this.introState = {t: 0, sec: 0, stars};
    if (this.badge) {
      this.badge.hidden = false;
      this.badge.textContent = '우주 궤도에서 한반도를 찾는 중 · 터치하면 바로 도착';
    }
    const tick = now => {
      if (!this.introState || !this.canvas.isConnected) return;
      const elapsed = now - start;
      this.introState.t = Math.min(1, elapsed / duration);
      const sec = elapsed / 1000;
      this.introState.sec = sec;
      if (this.badge) {
        const msg = sec < 1.40
          ? '우주 궤도에서 한반도를 찾는 중 · 터치하면 바로 도착'
          : sec < 2.65
            ? '한반도 상공으로 내려가는 중 · 터치하면 바로 도착'
            : sec < 3.90
              ? '구름 아래 3D 동화 디오라마로 활공 중 · 터치하면 바로 도착'
              : sec < 5.75
                ? '도로 벡터로 GPS를 보정하며 3D 꽃길을 피워내는 중'
                : '오늘의 3D 산책 그림일기 완성';
        if (this.badge.textContent !== msg) this.badge.textContent = msg;
      }
      if (elapsed >= duration) {
        this.stopIntro(true);
        return;
      }
      this.draw(now);
      this.introRaf = requestAnimationFrame(tick);
    };
    this.draw(start);
    this.introRaf = requestAnimationFrame(tick);
  }

  stopIntro(redraw = true) {
    if (this.introRaf) cancelAnimationFrame(this.introRaf);
    this.introRaf = 0;
    this.introState = null;
    this.viewTilt = this.is3D ? 0.72 : 0.0;
    this.routeProgress = 1;
    this.staticViewKey = '';
    if (this.badge) this.badge.hidden = true;
    if (redraw) this.draw();
  }

  scaleAt(x, y, factor) {
    const zoom = Math.min(24, Math.max(.5, this.zoom * factor));
    const ratio = zoom / this.zoom;
    const dx = x - this.canvas.clientWidth / 2;
    const dy = y - this.canvas.clientHeight / 2;
    this.offset = [dx - (dx-this.offset[0])*ratio, dy - (dy-this.offset[1])*ratio];
    this.zoom = zoom;
    this.staticViewKey = '';
    this.draw();
  }

  extent(points) {
    const [lon, lat] = this.locationCenter || this.mountain?.center || mountains[0].center;
    if (!points.length) {
      const pad = this.mountain?.kind === 'village' ? 0.0045 : 0.024;
      return [lon - pad, lat - pad * 0.75, lon + pad, lat + pad * 0.75];
    }
    const bounds = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x,y] of points) {
      bounds[0] = Math.min(bounds[0],x);
      bounds[1] = Math.min(bounds[1],y);
      bounds[2] = Math.max(bounds[2],x);
      bounds[3] = Math.max(bounds[3],y);
    }
    return bounds;
  }

  computeMemoryAnchors(projected, segs, totalPx, village) {
    if (projected.length < 4 || totalPx < 20) return {anchors: [], peakRange: null};
    const totalMeters = (this.gpsSnap && this.snappedMeters > 0) ? this.snappedMeters : (this.recordMeta?.meters || 0);
    const startedDate = this.recordMeta?.started ? new Date(this.recordMeta.started) : null;
    const startClock = startedDate
      ? String(startedDate.getHours()).padStart(2, '0') + ':' + String(startedDate.getMinutes()).padStart(2, '0')
      : '';

    const step = Math.max(3, Math.round(projected.length * 0.055));
    let bestTurnIdx = -1;
    let bestTurnDeg = 34;
    let bestCross = 0;
    for (let i = step; i < projected.length - step; i++) {
      const pFrac = segs[i] / totalPx;
      if (pFrac < 0.18 || pFrac > 0.88) continue;
      const v1x = projected[i][0] - projected[i - step][0];
      const v1y = projected[i][1] - projected[i - step][1];
      const v2x = projected[i + step][0] - projected[i][0];
      const v2y = projected[i + step][1] - projected[i][1];
      const m1 = Math.hypot(v1x, v1y), m2 = Math.hypot(v2x, v2y);
      if (m1 < 4 || m2 < 4) continue;
      const cosA = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (m1 * m2)));
      const deg = Math.acos(cosA) * 180 / Math.PI;
      if (deg > bestTurnDeg) {
        bestTurnDeg = deg;
        bestTurnIdx = i;
        bestCross = v1x * v2y - v1y * v2x;
      }
    }

    let midIdx = -1;
    let bestMidScore = -Infinity;
    const turnFrac = bestTurnIdx >= 0 ? segs[bestTurnIdx] / totalPx : -1;
    for (let i = step; i < projected.length - step; i++) {
      const pFrac = segs[i] / totalPx;
      if (pFrac < 0.28 || pFrac > 0.68) continue;
      if (turnFrac >= 0 && Math.abs(pFrac - turnFrac) < 0.20) continue;
      const score = -projected[i][1] * 0.4 - Math.abs(pFrac - 0.50) * 60;
      if (score > bestMidScore) {
        bestMidScore = score;
        midIdx = i;
      }
    }

    const anchors = [];
    anchors.push({
      kind: 'start',
      pt: projected[0],
      progress: 0.01,
      title: '출발' + (startClock ? ' · ' + startClock : ''),
      dx: 16,
      dy: -34
    });

    if (midIdx >= 0 && totalMeters > 80) {
      const mFrac = segs[midIdx] / totalPx;
      const kmStr = ((totalMeters * mFrac) / 1000).toFixed(2) + ' km';
      anchors.push({
        kind: 'boundary',
        pt: projected[midIdx],
        progress: mFrac,
        title: (village ? '초록숲 경계 · ' : '능선 쉼터 · ') + kmStr,
        dx: -10,
        dy: -38
      });
    }

    if (bestTurnIdx >= 0 && totalMeters > 80) {
      const tFrac = segs[bestTurnIdx] / totalPx;
      const kmStr = ((totalMeters * tFrac) / 1000).toFixed(2) + ' km';
      const turnLabel = typeof previewTrails !== 'undefined' && village ? '학교 앞 모퉁이 · ' : (village ? '모퉁이 전환 · ' : '갈림길 전환 · ');
      anchors.push({
        kind: 'turn',
        pt: projected[bestTurnIdx],
        progress: tFrac,
        title: turnLabel + kmStr,
        dx: bestCross >= 0 ? 22 : -22,
        dy: 32
      });
    }

    anchors.push({
      kind: 'end',
      pt: projected.at(-1),
      progress: 0.992,
      title: '도착' + (totalMeters > 0 ? ' · ' + (totalMeters / 1000).toFixed(2) + ' km' : ''),
      dx: -28,
      dy: -38
    });

    const peakCenter = midIdx >= 0 ? segs[midIdx] / totalPx : 0.48;
    const peakRange = [Math.max(0.18, peakCenter - 0.11), Math.min(0.82, peakCenter + 0.09)];
    return {anchors, peakRange};
  }

  // Draws an upright 3D Vector Scenery item (extruded 3D cottage, layered pine, oak, bush) on the tilted diorama!
  draw3DSceneryItem(ctx, it, sx, sy, pScale, vibrant, tiltRatio) {
    const s = it.scale * pScale;
    const squashY = 1 - 0.34 * tiltRatio; // Foreshorten ground shadows while walls & trees stand 100% upright!

    if (it.kind === 'bush') {
      ctx.fillStyle = vibrant ? 'rgba(120, 168, 94, 0.80)' : 'rgba(158, 178, 142, 0.36)';
      ctx.beginPath();
      ctx.arc(sx - 1.3 * s, sy - 1.5 * s, 2.7 * s, 0, Math.PI * 2);
      ctx.arc(sx + 1.5 * s, sy - 1.1 * s, 2.3 * s, 0, Math.PI * 2);
      ctx.fill();
      return;
    }

    if (it.kind === 'flowerPatch') {
      if (!vibrant) return;
      ctx.fillStyle = (it.seed % 4 === 0) ? '#fff6d1' : '#f4bac6';
      ctx.beginPath();
      ctx.arc(sx - 1.6 * s, sy - 1.8 * s, 1.4 * s, 0, Math.PI * 2);
      ctx.arc(sx + 2.0 * s, sy - 1.2 * s, 1.2 * s, 0, Math.PI * 2);
      ctx.fill();
      return;
    }

    ctx.save();
    ctx.translate(sx, sy);
    ctx.scale(s, s);

    if (it.kind === 'pine') {
      if (vibrant) {
        ctx.fillStyle = 'rgba(44, 72, 38, 0.22)';
        ctx.beginPath();
        ctx.ellipse(1.5, 2.5 * squashY, 7.2, 3.0 * squashY, 0, 0, Math.PI * 2);
        ctx.fill();

        // Upright trunk + 3D stacked conical tiers!
        ctx.fillStyle = '#6c4b2f';
        ctx.fillRect(-1.1, -3, 2.2, 5.5);
        const tiers = [[0, -3.5, 6.8, '#447647'], [0, -8.0, 5.4, '#5a9053'], [0, -12.0, 3.8, '#82b96c']];
        for (const [tx, ty, tw, col] of tiers) {
          ctx.fillStyle = col;
          ctx.strokeStyle = 'rgba(38, 64, 34, 0.44)';
          ctx.lineWidth = 0.72;
          ctx.beginPath();
          ctx.moveTo(tx - tw, ty + 3.6);
          ctx.quadraticCurveTo(tx, ty - 4.4, tx + tw, ty + 3.6);
          ctx.closePath();
          ctx.fill(); ctx.stroke();
        }
      } else {
        ctx.fillStyle = 'rgba(144, 170, 132, 0.50)';
        ctx.strokeStyle = 'rgba(102, 122, 92, 0.42)';
        ctx.lineWidth = 0.7;
        ctx.beginPath();
        ctx.moveTo(-5.0, 1.2); ctx.quadraticCurveTo(0, -5.2, 5.0, 1.2); ctx.closePath();
        ctx.fill(); ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(-3.6, -2.8); ctx.quadraticCurveTo(0, -9.2, 3.6, -2.8); ctx.closePath();
        ctx.fill(); ctx.stroke();
      }
    } else if (it.kind === 'oak') {
      if (vibrant) {
        ctx.fillStyle = 'rgba(44, 72, 38, 0.20)';
        ctx.beginPath();
        ctx.ellipse(1.4, 2.5 * squashY, 7.0, 2.8 * squashY, 0, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#6e4e32';
        ctx.fillRect(-1.0, -3, 2.0, 5.2);
        const puffs = [[-3.4, -4.2, 4.4, '#50824c'], [3.2, -3.9, 4.1, '#649657'], [0, -7.2, 5.0, '#85b86c'], [1.2, -8.4, 3.0, '#b4d98b']];
        for (const [px, py, pr, col] of puffs) {
          ctx.fillStyle = col;
          ctx.beginPath();
          ctx.arc(px, py, pr, 0, Math.PI * 2);
          ctx.fill();
        }
      } else {
        ctx.fillStyle = 'rgba(146, 172, 134, 0.46)';
        ctx.strokeStyle = 'rgba(104, 124, 94, 0.38)';
        ctx.lineWidth = 0.7;
        ctx.beginPath();
        ctx.arc(-2.4, -3.2, 3.5, 0, Math.PI * 2);
        ctx.arc(2.4, -3.0, 3.3, 0, Math.PI * 2);
        ctx.arc(0, -5.8, 4.0, 0, Math.PI * 2);
        ctx.fill(); ctx.stroke();
      }
    } else if (it.kind === 'cottage') {
      const wallH = 6.2 + 2.4 * tiltRatio; // Upright 3D wall extrusion!
      if (vibrant) {
        // Foreshortened clover garden & ground shadow
        ctx.fillStyle = 'rgba(152, 190, 114, 0.50)';
        ctx.beginPath();
        ctx.ellipse(0, 1.5 * squashY, 9.6, 4.6 * squashY, 0, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = 'rgba(58, 46, 32, 0.22)';
        ctx.beginPath();
        ctx.ellipse(1.6, 2.0 * squashY, 7.2, 2.8 * squashY, 0, 0, Math.PI * 2);
        ctx.fill();

        if (it.chimney) {
          ctx.fillStyle = '#9c775c';
          ctx.fillRect(2.0, -wallH - 5.2, 2.1, 4.5);
        }

        // 3D Extruded Side Gable Wall (shaded warm plaster for unmistakable 3D volume!)
        ctx.fillStyle = '#dfd0b0';
        ctx.strokeStyle = '#6b523b';
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.moveTo(4.6, 2.0);
        ctx.lineTo(7.4, 0.2);
        ctx.lineTo(7.4, -wallH - 1.2);
        ctx.lineTo(4.6, -wallH + 0.6);
        ctx.closePath();
        ctx.fill(); ctx.stroke();

        // 3D Upright Front Wall
        ctx.fillStyle = '#fbf1da';
        ctx.beginPath();
        ctx.roundRect(-5.4, -wallH + 0.6, 10.0, wallH + 1.4, 1.0);
        ctx.fill(); ctx.stroke();

        // 3D Pitched Storybook Roof + Side Roof Slope!
        ctx.fillStyle = it.roof;
        ctx.beginPath();
        ctx.moveTo(-6.8, -wallH + 1.2);
        ctx.lineTo(-0.3, -wallH - 5.4);
        ctx.lineTo(6.0, -wallH + 1.2);
        ctx.closePath();
        ctx.fill(); ctx.stroke();

        ctx.fillStyle = 'rgba(40, 30, 22, 0.16)';
        ctx.beginPath();
        ctx.moveTo(-0.3, -wallH - 5.4);
        ctx.lineTo(2.8, -wallH - 6.6);
        ctx.lineTo(8.2, -wallH - 0.6);
        ctx.lineTo(6.0, -wallH + 1.2);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = it.roof;
        ctx.globalAlpha = 0.85;
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.stroke();

        // Warm windows & door
        ctx.fillStyle = '#f4cf76';
        ctx.fillRect(-3.6, -wallH + 2.6, 2.1, 2.2);
        ctx.fillRect(0.8, -wallH + 2.6, 2.1, 2.2);
        ctx.fillStyle = '#7e5232';
        ctx.fillRect(-1.1, -1.2, 1.6, 3.2);

        // Upright yard tree
        const tx = it.treeSide * 7.8;
        ctx.fillStyle = '#74a761';
        ctx.beginPath();
        ctx.arc(tx, -3.4, 3.2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        // Muted 3D Sketch Cottage in Outer Zones
        ctx.fillStyle = 'rgba(245, 238, 222, 0.64)';
        ctx.strokeStyle = 'rgba(146, 130, 106, 0.40)';
        ctx.lineWidth = 0.7;
        ctx.beginPath();
        ctx.roundRect(-4.8, -wallH + 1.2, 9.6, wallH + 0.6, 1);
        ctx.fill(); ctx.stroke();
        ctx.fillStyle = 'rgba(196, 176, 148, 0.48)';
        ctx.beginPath();
        ctx.moveTo(-6.0, -wallH + 1.6);
        ctx.lineTo(0, -wallH - 4.2);
        ctx.lineTo(6.0, -wallH + 1.6);
        ctx.closePath();
        ctx.fill(); ctx.stroke();
      }
    }
    ctx.restore();
  }

  drawPopupMiniature(ctx, w, h, anchor, curProgress, placedBoxes, tSec, isNight, mode = 'full') {
    if (curProgress < anchor.progress) return;
    const rawAge = this.introState ? (curProgress - anchor.progress) / 0.14 : 1;
    const pScale = anchor.pt[2] || 1;
    const scale = (this.introState ? popSpring(Math.min(1, rawAge)) : 1) * Math.min(1.22, Math.max(0.84, pScale));
    const alpha = Math.min(1, rawAge * 2.2 + (this.introState ? 0 : 1));
    const [x, y] = anchor.pt;

    if (mode === 'dynamicOnly') {
      if (anchor.kind === 'boundary') {
        const sway = Math.sin(tSec * 1.9) * 1.4;
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(scale, scale);
        const crowns = [
          [-7 + sway, -12, 7.5, '#4c794c'],
          [5 + sway, -13, 8.2, '#5e8e53'],
          [-1 + sway * 1.15, -18, 8.5, '#7fb066'],
          [2 + sway * 1.2, -20, 5.5, '#abd184']
        ];
        for (const [cx, cy, cr, col] of crowns) {
          ctx.fillStyle = col;
          ctx.strokeStyle = 'rgba(52, 78, 48, 0.55)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(cx, cy, cr, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
        ctx.restore();
      } else if (anchor.kind === 'end') {
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(scale, scale);
        for (let k = 0; k < 3; k++) {
          const phase = (tSec * 0.48 + k / 3) % 1;
          const sx = 7 + Math.sin(phase * 5 + k) * 3.5 + phase * 4;
          const sy = -22 - phase * 16;
          const sr = 2.4 + phase * 3.8;
          ctx.fillStyle = 'rgba(255, 252, 244, ' + ((1 - phase) * 0.72).toFixed(2) + ')';
          ctx.beginPath();
          ctx.arc(sx, sy, sr, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
      return;
    }

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(x, y);
    ctx.scale(scale, scale);

    ctx.fillStyle = 'rgba(38, 48, 36, 0.24)';
    ctx.beginPath();
    ctx.ellipse(1, 3, 14, 4.6, 0, 0, Math.PI * 2);
    ctx.fill();

    if (anchor.kind === 'start') {
      ctx.strokeStyle = '#6b472b';
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-8, 2); ctx.lineTo(-8, -16);
      ctx.moveTo(8, 2); ctx.lineTo(8, -16);
      ctx.stroke();

      ctx.fillStyle = '#8b5e38';
      ctx.strokeStyle = '#4f331d';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(-12, -15);
      ctx.quadraticCurveTo(0, -23, 12, -15);
      ctx.lineTo(10, -12);
      ctx.quadraticCurveTo(0, -18, -10, -12);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#4e7c52';
      ctx.fillRect(-6, -13, 12, 5);

      ctx.fillStyle = '#6da158';
      ctx.beginPath();
      ctx.arc(-9, 1, 3.5, 0, Math.PI * 2);
      ctx.arc(9, 1, 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffdf73';
      ctx.beginPath();
      ctx.arc(-10, -1, 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#e5b8f4';
      ctx.beginPath();
      ctx.arc(10, -1, 2, 0, Math.PI * 2);
      ctx.fill();
    } else if (anchor.kind === 'boundary') {
      const sway = mode === 'staticOnly' ? 0 : Math.sin(tSec * 1.9) * 1.4;
      ctx.fillStyle = '#7ea865';
      ctx.beginPath();
      ctx.ellipse(0, 1, 14, 4.6, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = '#68482e';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(-5, 1); ctx.lineTo(-5 + sway * 0.4, -11);
      ctx.moveTo(4, 1); ctx.lineTo(4 + sway * 0.4, -13);
      ctx.stroke();

      if (mode !== 'staticOnly') {
        const crowns = [
          [-7 + sway, -12, 7.5, '#4c794c'],
          [5 + sway, -13, 8.2, '#5e8e53'],
          [-1 + sway * 1.15, -18, 8.5, '#7fb066'],
          [2 + sway * 1.2, -20, 5.5, '#abd184']
        ];
        for (const [cx, cy, cr, col] of crowns) {
          ctx.fillStyle = col;
          ctx.strokeStyle = 'rgba(52, 78, 48, 0.55)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(cx, cy, cr, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }
    } else if (anchor.kind === 'turn') {
      ctx.fillStyle = '#dfd0b0';
      ctx.strokeStyle = '#6c523b';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(8, 1); ctx.lineTo(12, -1); ctx.lineTo(12, -15); ctx.lineTo(8, -13); ctx.closePath();
      ctx.fill(); ctx.stroke();

      ctx.fillStyle = '#fbf1da';
      ctx.beginPath();
      ctx.roundRect(-12, -14, 20, 15, 2);
      ctx.fill(); ctx.stroke();

      ctx.fillStyle = '#c85c37';
      ctx.beginPath();
      ctx.moveTo(-14.5, -13);
      ctx.lineTo(-2, -23);
      ctx.lineTo(11.5, -13);
      ctx.closePath();
      ctx.fill(); ctx.stroke();

      ctx.fillStyle = '#fff9eb';
      ctx.beginPath();
      ctx.arc(-2, -17, 2.8, 0, Math.PI * 2);
      ctx.fill(); ctx.stroke();

      ctx.fillStyle = isNight ? '#ffe07d' : '#9ec6d8';
      ctx.fillRect(-8.5, -9.5, 4.2, 4.5);
      ctx.fillRect(0.5, -9.5, 4.2, 4.5);

      ctx.strokeStyle = '#5a3d24';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(14, 2); ctx.lineTo(14, -12);
      ctx.stroke();
      ctx.fillStyle = '#f2ce78';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(10, -12); ctx.lineTo(19, -12); ctx.lineTo(21.5, -9.5); ctx.lineTo(19, -7); ctx.lineTo(10, -7);
      ctx.closePath();
      ctx.fill(); ctx.stroke();
    } else if (anchor.kind === 'end') {
      if (mode !== 'staticOnly') {
        for (let k = 0; k < 3; k++) {
          const phase = (tSec * 0.48 + k / 3) % 1;
          const sx = 7 + Math.sin(phase * 5 + k) * 3.5 + phase * 4;
          const sy = -22 - phase * 16;
          const sr = 2.4 + phase * 3.8;
          ctx.fillStyle = 'rgba(255, 252, 244, ' + ((1 - phase) * 0.72).toFixed(2) + ')';
          ctx.beginPath();
          ctx.arc(sx, sy, sr, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      const rAura = isNight ? 26 : 18;
      ctx.globalAlpha = alpha * (isNight ? 0.65 : 0.36);
      ctx.drawImage(STORYBOOK_ASSETS.glowSprite, -rAura, -9 - rAura, rAura * 2, rAura * 2);
      ctx.globalAlpha = alpha;

      ctx.fillStyle = '#8d6b56';
      ctx.strokeStyle = '#4e392b';
      ctx.lineWidth = 1.2;
      ctx.fillRect(4.5, -22, 4.5, 9);
      ctx.strokeRect(4.5, -22, 4.5, 9);

      // 3D Side Wall
      ctx.fillStyle = '#dfd0b0';
      ctx.strokeStyle = '#5a4330';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(11, 1); ctx.lineTo(15, -1.5); ctx.lineTo(15, -15.5); ctx.lineTo(11, -13.5); ctx.closePath();
      ctx.fill(); ctx.stroke();

      ctx.fillStyle = '#f8eed6';
      ctx.beginPath();
      ctx.roundRect(-12, -14, 23.5, 15, 2);
      ctx.fill(); ctx.stroke();

      ctx.fillStyle = '#556978';
      ctx.beginPath();
      ctx.moveTo(-15, -13);
      ctx.lineTo(0, -24);
      ctx.lineTo(16, -13);
      ctx.closePath();
      ctx.fill(); ctx.stroke();

      ctx.fillStyle = '#ffd966';
      ctx.strokeStyle = '#6c4d2f';
      ctx.lineWidth = 1;
      ctx.fillRect(-9, -10, 5, 5);
      ctx.strokeRect(-9, -10, 5, 5);
      ctx.fillRect(4, -10, 5, 5);
      ctx.strokeRect(4, -10, 5, 5);

      ctx.fillStyle = '#7d4e2d';
      ctx.beginPath();
      ctx.roundRect(-2.2, -7.5, 4.4, 8.5, [2, 2, 0, 0]);
      ctx.fill();
    }
    ctx.restore();

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = '650 11.5px "Malgun Gothic", system-ui, sans-serif';
    const padX = 8.5, pillH = 21;
    const textW = ctx.measureText(anchor.title).width;
    const pillW = textW + padX * 2;

    let bx = x + anchor.dx - pillW / 2;
    let by = y + anchor.dy - pillH / 2;
    bx = Math.max(8, Math.min(w - pillW - 8, bx));
    by = Math.max(8, Math.min(h - pillH - 48, by));

    for (const prev of placedBoxes) {
      if (bx < prev.x + prev.w + 5 && bx + pillW + 5 > prev.x && by < prev.y + prev.h + 5 && by + pillH + 5 > prev.y) {
        by = y > h / 2 ? prev.y - pillH - 6 : prev.y + prev.h + 6;
        by = Math.max(8, Math.min(h - pillH - 48, by));
      }
    }
    anchor._pillBox = {bx, by, pillW, pillH, padX};
    placedBoxes.push({x: bx, y: by, w: pillW, h: pillH});

    this.drawAnchorCalloutPill(ctx, x, y, anchor, isNight);
    ctx.restore();
  }

  drawAnchorCalloutPill(ctx, x, y, anchor, isNight) {
    if (!anchor._pillBox) return;
    const {bx, by, pillW, pillH, padX} = anchor._pillBox;
    ctx.strokeStyle = isNight ? 'rgba(255, 238, 190, 0.55)' : 'rgba(104, 86, 60, 0.55)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x, y - 8);
    ctx.lineTo(bx + pillW / 2, by + pillH / 2);
    ctx.stroke();

    ctx.fillStyle = 'rgba(20, 30, 22, 0.22)';
    ctx.beginPath();
    ctx.roundRect(bx, by + 2, pillW, pillH, 10.5);
    ctx.fill();

    ctx.fillStyle = isNight ? 'rgba(34, 44, 66, 0.94)' : 'rgba(255, 251, 240, 0.96)';
    ctx.strokeStyle = anchor.kind === 'turn' ? '#d48846' : anchor.kind === 'end' ? '#d96b38' : '#7fa374';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.roundRect(bx, by, pillW, pillH, 10.5);
    ctx.fill();
    ctx.stroke();

    ctx.font = '650 11.5px "Malgun Gothic", system-ui, sans-serif';
    ctx.fillStyle = isNight ? '#fff7e0' : '#243a2c';
    ctx.textBaseline = 'middle';
    ctx.fillText(anchor.title, bx + padX, by + pillH / 2 + 0.5);
    ctx.textBaseline = 'alphabetic';
  }

  drawTrailWildflowers(ctx, projected, segs, totalPx, curProg, tSec, settledStatic = false) {
    if (totalPx < 40 || projected.length < 6) return;
    const colors = ['#f7d056', '#e2b6f2', '#fff9e6', '#f49ca8'];
    const count = 16;
    for (let k = 1; k <= count; k++) {
      const p = k / (count + 1);
      if (curProg < p) break;
      const targetD = p * totalPx;
      let idx = 1;
      while (idx < segs.length - 1 && segs[idx] < targetD) idx++;
      const x0 = projected[idx - 1][0], y0 = projected[idx - 1][1];
      const x1 = projected[idx][0], y1 = projected[idx][1];
      const pScale = projected[idx][3] || 1;
      const span = Math.max(1, segs[idx] - segs[idx - 1]);
      const frac = (targetD - segs[idx - 1]) / span;
      const px = x0 + (x1 - x0) * frac;
      const py = y0 + (y1 - y0) * frac;
      const dx = x1 - x0, dy = y1 - y0;
      const len = Math.hypot(dx, dy) || 1;
      const side = (k % 2 === 0 ? 1 : -1) * (9.5 + (k % 3) * 2.0) * pScale;
      const fx = px + (-dy / len) * side;
      const fy = py + (dx / len) * side;

      const rawAge = this.introState ? (curProg - p) / 0.08 : 1;
      const sc = (this.introState ? popSpring(Math.min(1, rawAge)) : 1) * pScale;
      const sway = settledStatic ? 0 : Math.sin(tSec * 2.4 + k * 1.3) * 1.0;

      ctx.save();
      ctx.translate(fx + sway * 0.4, fy);
      ctx.scale(sc, sc);
      ctx.fillStyle = '#6da356';
      ctx.beginPath();
      ctx.ellipse(-2.2, 1.2, 2.5, 1.1, -0.5, 0, Math.PI * 2);
      ctx.ellipse(2.2, 1.2, 2.5, 1.1, 0.5, 0, Math.PI * 2);
      ctx.fill();

      if (k % 2 === 1 || k % 3 === 0) {
        ctx.fillStyle = colors[k % colors.length];
        ctx.beginPath();
        for (let a = 0; a < 5; a++) {
          const ang = (a * Math.PI * 2) / 5;
          const ax = Math.cos(ang) * 2.2, ay = -1.8 + Math.sin(ang) * 2.2;
          ctx.moveTo(ax + 1.4, ay);
          ctx.arc(ax, ay, 1.4, 0, Math.PI * 2);
        }
        ctx.fill();
        ctx.fillStyle = '#e89b32';
        ctx.beginPath();
        ctx.arc(0, -1.8, 1.1, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  drawLivingCompanions(ctx, projected, segs, totalPx, curProg, tSec, scene) {
    if (!projected.length || totalPx < 20) return;
    const glow = STORYBOOK_ASSETS.glowSprite;

    const pointAtFrac = f => {
      const d = Math.max(0, Math.min(1, f)) * totalPx;
      let i = 1;
      while (i < segs.length - 1 && segs[i] < d) i++;
      const span = Math.max(1, segs[i] - segs[i - 1]);
      const t = (d - segs[i - 1]) / span;
      return [
        projected[i - 1][0] + (projected[i][0] - projected[i - 1][0]) * t,
        projected[i - 1][1] + (projected[i][1] - projected[i - 1][1]) * t
      ];
    };

    if (curProg >= 0.99) {
      ctx.save();
      for (let m = 0; m < 3; m++) {
        const f = (tSec * 0.088 + m / 3) % 1;
        const [mx, my] = pointAtFrac(f);
        ctx.globalAlpha = 0.72 * Math.sin(f * Math.PI);
        ctx.drawImage(glow, mx - 7, my - 7, 14, 14);
      }
      ctx.restore();
    }

    if (curProg < 0.35) return;

    if (scene === 'night') {
      ctx.save();
      for (let i = 0; i < 7; i++) {
        const baseF = 0.10 + 0.80 * ((i * 0.143 + 0.06) % 1);
        if (curProg < baseF) continue;
        const driftF = Math.max(0.04, Math.min(0.96, baseF + Math.sin(tSec * 0.28 + i * 1.4) * 0.045));
        const [bx, by] = pointAtFrac(driftF);
        const fx = bx + Math.sin(tSec * 1.15 + i * 2.1) * 24 + Math.cos(tSec * 0.62 + i) * 7;
        const fy = by - 12 + Math.cos(tSec * 1.45 + i * 1.7) * 15;
        const blink = 0.32 + 0.68 * Math.pow(0.5 + 0.5 * Math.sin(tSec * 2.8 + i * 1.9), 2);
        const r = 9.5 + blink * 3.5;
        ctx.globalAlpha = blink;
        ctx.drawImage(glow, fx - r, fy - r, r * 2, r * 2);
      }
      ctx.restore();
    } else if (scene === 'morning') {
      for (let i = 0; i < 3; i++) {
        const f = 0.25 + i * 0.26;
        if (curProg < f) continue;
        const [bx, by] = pointAtFrac(f);
        const ang = tSec * 1.7 + i * 2.2;
        const x = bx + Math.cos(ang) * 20;
        const y = by - 16 + Math.sin(ang * 1.6) * 10;
        const wing = Math.sin(tSec * 24 + i) * 0.4;

        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(-Math.sin(ang) * 0.35);
        ctx.fillStyle = 'rgba(255, 252, 240, 0.85)';
        ctx.beginPath();
        ctx.ellipse(-1.5, -3.6, 3.0, 2.0 + wing, -0.4, 0, Math.PI * 2);
        ctx.ellipse(2.0, -3.4, 2.8, 1.9 - wing, 0.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#f0ba46';
        ctx.strokeStyle = '#4a3824';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.ellipse(0, 0, 4.4, 2.8, 0, 0, Math.PI * 2);
        ctx.fill(); ctx.stroke();
        ctx.restore();
      }
    } else {
      const palette = ['#f5b952', '#9ad6ce', '#f3c2d8'];
      for (let i = 0; i < 3; i++) {
        const f = 0.24 + i * 0.27;
        if (curProg < f) continue;
        const [bx, by] = pointAtFrac(f);
        const ang = tSec * 1.25 + i * 2.3;
        const x = bx + Math.cos(ang) * 24;
        const y = by - 16 + Math.sin(ang * 1.5) * 12;
        const flap = 0.32 + 0.68 * Math.abs(Math.sin(tSec * 6.8 + i * 1.4));

        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(Math.sin(ang) * 0.35);
        ctx.fillStyle = palette[i];
        ctx.strokeStyle = 'rgba(78, 56, 40, 0.65)';
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        ctx.ellipse(-3.6 * flap, -1.2, 4.2 * flap, 3.2, -0.3, 0, Math.PI * 2);
        ctx.ellipse(3.6 * flap, -1.2, 4.2 * flap, 3.2, 0.3, 0, Math.PI * 2);
        ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#4d3a2b';
        ctx.fillRect(-0.7, -3.2, 1.4, 5.5);
        ctx.restore();
      }
    }
  }

  drawCloudPuff(ctx, cx, cy, rx, ry, alpha) {
    if (alpha <= 0.01) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    const grad = ctx.createRadialGradient(cx, cy - ry * 0.15, rx * 0.12, cx, cy, rx);
    grad.addColorStop(0, '#fffdf6');
    grad.addColorStop(0.58, '#f3efe2');
    grad.addColorStop(1, 'rgba(240, 236, 222, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  drawZoneRibbons(ctx, w, h, zoneLabels, project3D, placedBoxes, isNight) {
    if (!zoneLabels || !zoneLabels.length) return;
    ctx.save();
    ctx.font = '600 10.5px "Batang", "Georgia", serif';
    ctx.textBaseline = 'middle';

    for (const zl of zoneLabels) {
      const [zx, zy] = project3D(zl.lonLat, 0);
      const labelText = '· ' + zl.text + ' ·';
      const tw = ctx.measureText(labelText).width;
      const rw = tw + 16, rh = 18;
      const rx = zx - rw / 2, ry = zy - rh / 2;

      if (rx < 8 || rx + rw > w - 8 || ry < 8 || ry + rh > h - 48) continue;
      if (rx + rw > w - 118 && ry < 48) continue;

      let collides = false;
      for (const b of placedBoxes) {
        if (rx < b.x + b.w + 8 && rx + rw + 8 > b.x && ry < b.y + b.h + 8 && ry + rh + 8 > b.y) {
          collides = true;
          break;
        }
      }
      if (collides) continue;
      placedBoxes.push({x: rx, y: ry, w: rw, h: rh});

      ctx.fillStyle = isNight ? 'rgba(28, 38, 58, 0.78)' : 'rgba(251, 245, 228, 0.84)';
      ctx.strokeStyle = isNight ? 'rgba(196, 184, 146, 0.38)' : 'rgba(136, 118, 84, 0.44)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 2]);
      ctx.beginPath();
      ctx.roundRect(rx, ry, rw, rh, 9);
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = isNight ? 'rgba(244, 234, 204, 0.90)' : 'rgba(74, 68, 48, 0.88)';
      ctx.fillText(labelText, rx + 8, ry + rh / 2 + 0.5);
    }
    ctx.textBaseline = 'alphabetic';
    ctx.restore();
  }

  drawStorybookParkTrees(ctx, project3D, xmin, ymin, xmax, ymax, isNight) {
    if (!Number.isFinite(xmin) || !Number.isFinite(ymin)) return;
    ctx.save();
    const dx = Math.max(0.008, xmax - xmin);
    const dy = Math.max(0.008, ymax - ymin);
    for (let i = 0; i < 36; i++) {
      // Deterministic Halton-like scatter across current mountain bounds
      const u = ((i * 0.6180339887) % 1);
      const v = ((i * 0.3819660113 + 0.17) % 1);
      const lon = xmin - dx * 0.06 + u * dx * 1.12;
      const lat = ymin - dy * 0.06 + v * dy * 1.12;
      const [sx, sy, persp] = project3D([lon, lat], 0);
      const s = Math.max(0.65, Math.min(1.25, (persp || 1) * (0.82 + (i % 5) * 0.08)));
      // Soft watercolor hill wash behind every 4th cluster
      if (i % 4 === 0) {
        ctx.fillStyle = isNight ? 'rgba(52, 88, 78, 0.22)' : 'rgba(136, 178, 118, 0.24)';
        ctx.beginPath();
        ctx.ellipse(sx, sy + 2 * s, 26 * s, 11 * s, (i % 3 - 1) * 0.14, 0, Math.PI * 2);
        ctx.fill();
      }
      // Miniature storybook pine tree (trunk + 2 layered crowns)
      ctx.fillStyle = isNight ? 'rgba(62, 46, 34, 0.80)' : 'rgba(108, 74, 44, 0.82)';
      ctx.fillRect(sx - 1.1 * s, sy - 2 * s, 2.2 * s, 4.5 * s);
      ctx.fillStyle = isNight
        ? (i % 2 ? 'rgba(56, 108, 86, 0.86)' : 'rgba(44, 92, 76, 0.86)')
        : (i % 2 ? 'rgba(72, 126, 78, 0.86)' : 'rgba(92, 144, 84, 0.84)');
      ctx.beginPath();
      ctx.moveTo(sx, sy - 11.5 * s);
      ctx.lineTo(sx - 5.2 * s, sy - 3.5 * s);
      ctx.lineTo(sx + 5.2 * s, sy - 3.5 * s);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(sx, sy - 15.2 * s);
      ctx.lineTo(sx - 3.9 * s, sy - 7.8 * s);
      ctx.lineTo(sx + 3.9 * s, sy - 7.8 * s);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  // Storybook Mountain Horizon Sky & Misty Distant Ridges for 3D Tilted Diorama!
  drawStorybookHorizon(ctx, w, h, tiltRatio, scene, isNight) {
    if (tiltRatio <= 0.03) return;
    const skyH = h * (0.28 * tiltRatio + 0.06);
    const sky = ctx.createLinearGradient(0, 0, 0, skyH);
    if (isNight) {
      sky.addColorStop(0.0, '#141f38');
      sky.addColorStop(0.6, '#233252');
      sky.addColorStop(1.0, 'rgba(42, 56, 82, 0)');
    } else if (scene === 'morning') {
      sky.addColorStop(0.0, '#d8ebf2');
      sky.addColorStop(0.55, '#f5efda');
      sky.addColorStop(1.0, 'rgba(238, 230, 204, 0)');
    } else {
      sky.addColorStop(0.0, '#cfe2c8');
      sky.addColorStop(0.58, '#e8e4c8');
      sky.addColorStop(1.0, 'rgba(232, 221, 194, 0)');
    }
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, skyH);

    // Distant watercolor mountain silhouette along the horizon
    ctx.save();
    ctx.globalAlpha = 0.42 * tiltRatio;
    ctx.fillStyle = isNight ? '#2b3c60' : (scene === 'morning' ? '#8fb0b8' : '#86a67e');
    ctx.beginPath();
    ctx.moveTo(0, skyH * 0.82);
    ctx.quadraticCurveTo(w * 0.18, skyH * 0.22, w * 0.38, skyH * 0.62);
    ctx.quadraticCurveTo(w * 0.58, skyH * 0.14, w * 0.80, skyH * 0.58);
    ctx.quadraticCurveTo(w * 0.92, skyH * 0.30, w, skyH * 0.66);
    ctx.lineTo(w, skyH);
    ctx.lineTo(0, skyH);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // Warps a 640x420 ground canvas onto the exact 3D perspective plane matching project3D(lon, lat, 0)!
  drawWarped3DGround(ctx, groundCanvas, w, h, uxCenter, uyCenter, drawW, drawH, tilt, fov, cyOrigin, isNight) {
    if (tilt < 0.015) {
      ctx.drawImage(groundCanvas, w * 0.5 + uxCenter - drawW * 0.5, cyOrigin + uyCenter - drawH * 0.5, drawW, drawH);
      return;
    }
    const sinT = Math.sin(tilt), cosT = Math.cos(tilt);
    const GW = groundCanvas.naturalWidth || groundCanvas.width;
    const GH = groundCanvas.naturalHeight || groundCanvas.height;
    const uxLeft = uxCenter - drawW * 0.5;
    const strips = 84;

    // 3D Wooden/Earthen Diorama Front Cross-Section Slab if bottom edge of board is inside viewport!
    const uyBot = uyCenter + 0.5 * drawH;
    const pBot = fov / Math.max(fov * 0.40, fov - uyBot * sinT);
    const syBot = cyOrigin + uyBot * cosT * pBot;
    if (syBot < h + 12) {
      const slabX = w * 0.5 + uxLeft * pBot;
      const slabW = drawW * pBot;
      ctx.fillStyle = isNight ? '#1f2b42' : '#9c825d';
      ctx.fillRect(slabX, syBot - 1, slabW, 9);
      ctx.strokeStyle = isNight ? 'rgba(180, 170, 140, 0.3)' : 'rgba(84, 66, 44, 0.45)';
      ctx.lineWidth = 1;
      ctx.strokeRect(slabX, syBot - 1, slabW, 9);
    }

    for (let s = 0; s < strips; s++) {
      const f0 = s / strips, f1 = (s + 1) / strips;
      const uy0 = uyCenter + (f0 - 0.5) * drawH;
      const uy1 = uyCenter + (f1 - 0.5) * drawH;
      const p0 = fov / Math.max(fov * 0.40, fov - uy0 * sinT);
      const p1 = fov / Math.max(fov * 0.40, fov - uy1 * sinT);
      const sy0 = cyOrigin + uy0 * cosT * p0;
      const sy1 = cyOrigin + uy1 * cosT * p1;
      if (sy1 < -2 || sy0 > h + 2) continue;
      const pMid = (p0 + p1) * 0.5;
      const sx0 = w * 0.5 + uxLeft * pMid;
      const sw = drawW * pMid;
      const ty0 = f0 * GH;
      const th = Math.min(GH - ty0, (GH / strips) + 0.6);
      ctx.drawImage(groundCanvas, 0, ty0, GW, th, sx0, sy0, sw, Math.max(0.9, sy1 - sy0 + 0.95));
    }
  }

  drawLandedMap(ctx, w, h, extraScale = 1, camPan = null, tSec = 0, buildStaticCache = false, tiltOverride = null) {
    this.refreshActiveRoute();
    const scene = document.documentElement.dataset.scene || 'forest';
    const isNight = scene === 'night';
    const tilt = tiltOverride !== null ? tiltOverride : this.viewTilt;
    const tiltRatio = Math.min(1, tilt / 0.72);
    const sinT = Math.sin(tilt), cosT = Math.cos(tilt);
    const fov = Math.max(w, h) * 1.42;
    const cyOrigin = h * (0.50 + 0.055 * tiltRatio);

    ctx.fillStyle = isNight ? '#1c2840' : '#e5d9bc';
    ctx.fillRect(0, 0, w, h);

    const villageMode = this.isVillageMode();
    this.bounds ||= this.extent(villageMode ? (this.route.length ? this.route : this.rawRoute) : (this.lines.length ? this.lines.flat() : this.route));
    const [xmin, ymin, xmax, ymax] = this.bounds;
    const lon = (xmin + xmax) / 2, lat = (ymin + ymax) / 2;
    const panX = this.offset[0] + (camPan ? camPan[0] : 0);
    const panY = this.offset[1] + (camPan ? camPan[1] : 0);

    let flatOffset;
    let pixelsPerMeter;
    let activeTile = null;
    let parkTile = null;
    let tileSpec = null;
    let mapScale2D = 1;
    let centerWx = 0, centerWy = 0;

    if (villageMode) {
      tileSpec = this.computeTileSpec();
      const baseZ = tileSpec.zoom;
      const minWx = mercX(xmin, baseZ), maxWx = mercX(xmax, baseZ);
      const minWy = mercY(ymax, baseZ), maxWy = mercY(ymin, baseZ);
      const fitScale = Math.min(
        (w - 76) / Math.max(40, maxWx - minWx),
        (h - 92) / Math.max(40, maxWy - minWy)
      );
      // Slightly zoom 1.06x in 3D diorama so perspective fills the frame generously!
      mapScale2D = fitScale * this.zoom * extraScale * (1 + 0.06 * tiltRatio);
      centerWx = (minWx + maxWx) / 2;
      centerWy = (minWy + maxWy) / 2;

      flatOffset = ([x, y]) => [
        panX + (mercX(x, baseZ) - centerWx) * mapScale2D,
        panY + (mercY(y, baseZ) - centerWy) * mapScale2D
      ];
      const metersPerBasePx = (156543.03392 * Math.cos(lat * Math.PI / 180)) / Math.pow(2, baseZ);
      pixelsPerMeter = mapScale2D / metersPerBasePx;
      activeTile = STORYBOOK_ASSETS.getGoogleTile(tileSpec.lat, tileSpec.lon, baseZ, this.rawRoute.length ? this.rawRoute : this.route);
      if (this.parkBaseMode === 'terrain' || this.parkBaseMode === 'hybrid') {
        parkTile = STORYBOOK_ASSETS.getParkTile(tileSpec.lat, tileSpec.lon, baseZ, this.parkBaseMode);
      }
    } else {
      const pSpec = this.computeParkTileSpec();
      const baseZ = pSpec.zoom;
      const minWx = mercX(xmin, baseZ), maxWx = mercX(xmax, baseZ);
      const minWy = mercY(ymax, baseZ), maxWy = mercY(ymin, baseZ);
      const fitScale = Math.min(
        (w - 52) / Math.max(24, maxWx - minWx),
        (h - 66) / Math.max(24, maxWy - minWy)
      );
      mapScale2D = fitScale * this.zoom * extraScale * (1 + 0.05 * tiltRatio);
      centerWx = (minWx + maxWx) / 2;
      centerWy = (minWy + maxWy) / 2;
      flatOffset = ([x, y]) => [
        panX + (mercX(x, baseZ) - centerWx) * mapScale2D,
        panY + (mercY(y, baseZ) - centerWy) * mapScale2D
      ];
      const metersPerBasePx = (156543.03392 * Math.cos(lat * Math.PI / 180)) / Math.pow(2, baseZ);
      pixelsPerMeter = mapScale2D / metersPerBasePx;
      const fetchMode = this.parkBaseMode === 'hybrid' ? 'hybrid' : 'terrain';
      parkTile = STORYBOOK_ASSETS.getParkTile(pSpec.lat, pSpec.lon, baseZ, fetchMode);
    }

    // Exact 3D Diorama Projector: returns [sx, sy, persp]
    const project3D = (lonLat, uzPx = 0) => {
      const [ux, uy] = flatOffset(lonLat);
      if (tilt < 0.015) return [w * 0.5 + ux, cyOrigin + uy, 1];
      const depth = Math.max(fov * 0.40, fov - uy * sinT);
      const persp = fov / depth;
      return [
        w * 0.5 + ux * persp,
        cyOrigin + (uy * cosT - uzPx * sinT) * persp,
        persp
      ];
    };

    // Project active route & raw GPS route into 3D screen space
    let projected = [];
    let segs = [0];
    let totalPx = 0;
    const curProg = Math.min(1, this.routeProgress);
    if (this.route.length) {
      projected = this.route.map(pt => {
        const [sx, sy, pScale] = project3D(pt, 0);
        return [sx, sy, pt[2] !== false, pScale];
      });
      for (let i = 1; i < projected.length; i++) {
        const d = projected[i][2] ? Math.hypot(projected[i][0] - projected[i - 1][0], projected[i][1] - projected[i - 1][1]) : 0;
        totalPx += d;
        segs.push(totalPx);
      }
    }

    const pointAlongRoute = frac => {
      if (!projected.length) return [w / 2, h / 2];
      const target = Math.max(0, Math.min(1, frac)) * totalPx;
      let idx = 1;
      while (idx < segs.length - 1 && segs[idx] < target) idx++;
      const span = Math.max(1, segs[idx] - segs[idx - 1]);
      const t = (target - segs[idx - 1]) / span;
      return [
        projected[idx - 1][0] + (projected[idx][0] - projected[idx - 1][0]) * t,
        projected[idx - 1][1] + (projected[idx][1] - projected[idx - 1][1]) * t
      ];
    };

    // 1. Render 3D Warped Ground Canvas (or Park Contour Ground)
    const villageRealMap = villageMode && this.parkBaseMode !== 'storybook' && Boolean(parkTile && parkTile.ready && !parkTile.failed);
    const villageStorybook = villageMode && !villageRealMap;
    if (villageRealMap) {
      this.updateParkCaption();
      const tWx = mercX(parkTile.lon, parkTile.zoom);
      const tWy = mercY(parkTile.lat, parkTile.zoom);
      const zFactor = Math.pow(2, tileSpec.zoom - parkTile.zoom);
      const drawW = parkTile.w * zFactor * mapScale2D;
      const drawH = parkTile.h * zFactor * mapScale2D;
      const uxCenter = panX + (tWx * zFactor - centerWx) * mapScale2D;
      const uyCenter = panY + (tWy * zFactor - centerWy) * mapScale2D;
      const groundImg = isNight ? parkTile.getNightCanvas() : parkTile.img;
      this.drawWarped3DGround(ctx, groundImg, w, h, uxCenter, uyCenter, drawW, drawH, tilt, fov, cyOrigin, isNight);
    } else if (villageMode && activeTile && activeTile.fairy) {
      const fairy = activeTile.fairy;
      this.updateParkCaption();
      const baseZ = tileSpec.zoom;
      const tWx = mercX(activeTile.lon, activeTile.zoom);
      const tWy = mercY(activeTile.lat, activeTile.zoom);
      const zFactor = Math.pow(2, baseZ - activeTile.zoom);
      const drawW = activeTile.w * zFactor * mapScale2D;
      const drawH = activeTile.h * zFactor * mapScale2D;
      const uxCenter = panX + (tWx * zFactor - centerWx) * mapScale2D;
      const uyCenter = panY + (tWy * zFactor - centerWy) * mapScale2D;

      const rKey = this.route.length
        ? (this.route.length + ':' + this.route[0][0].toFixed(4) + ':' + this.route.at(-1)[0].toFixed(4))
        : 'empty';
      if (fairy.settledCacheKey !== rKey || !fairy.settledCanvas) {
        fairy.settledCanvas = fairy.buildSettledComposite(this.route, STORYBOOK_ASSETS.paperTile);
        fairy.settledCacheKey = rKey;
      }

      let groundToDraw = fairy.settledCanvas;
      if (projected.length && curProg < 0.998) {
        // Progressive ground watercolor bloom during 1.8s intro brush stroke!
        this.progGroundCanvas ||= document.createElement('canvas');
        if (this.progGroundCanvas.width !== 640 || this.progGroundCanvas.height !== 420) {
          this.progGroundCanvas.width = 640;
          this.progGroundCanvas.height = 420;
        }
        const pgCtx = this.progGroundCanvas.getContext('2d');
        pgCtx.globalCompositeOperation = 'source-over';
        pgCtx.drawImage(fairy.sketchCanvas, 0, 0);

        if (curProg > 0.01) {
          this.progMaskCanvas ||= document.createElement('canvas');
          if (this.progMaskCanvas.width !== 320 || this.progMaskCanvas.height !== 210) {
            this.progMaskCanvas.width = 320;
            this.progMaskCanvas.height = 210;
          }
          const pmCtx = this.progMaskCanvas.getContext('2d');
          pmCtx.setTransform(0.5, 0, 0, 0.5, 0, 0);
          pmCtx.globalCompositeOperation = 'source-over';
          pmCtx.clearRect(0, 0, 640, 420);

          const cWxT = mercX(activeTile.lon, activeTile.zoom);
          const cWyT = mercY(activeTile.lat, activeTile.zoom);
          const maxIdx = Math.max(1, Math.floor(curProg * (this.route.length - 1)));
          const steps = 12;
          for (let k = 0; k <= steps; k++) {
            const ri = Math.min(maxIdx, Math.round((k / steps) * maxIdx));
            const [rlon, rlat] = this.route[ri];
            const bx = 320 + (mercX(rlon, activeTile.zoom) - cWxT);
            const by = 210 + (mercY(rlat, activeTile.zoom) - cWyT);
            const rg = pmCtx.createRadialGradient(bx, by, 18, bx, by, 114);
            rg.addColorStop(0.0, 'rgba(255,255,255,1)');
            rg.addColorStop(0.55, 'rgba(255,255,255,0.92)');
            rg.addColorStop(1.0, 'rgba(255,255,255,0)');
            pmCtx.fillStyle = rg;
            pmCtx.beginPath();
            pmCtx.arc(bx, by, 114, 0, Math.PI * 2);
            pmCtx.fill();
          }
          pmCtx.globalCompositeOperation = 'source-in';
          pmCtx.drawImage(fairy.settledCanvas, 0, 0);
          pmCtx.globalCompositeOperation = 'source-over';
          pgCtx.drawImage(this.progMaskCanvas, 0, 0, 640, 420);
        }
        groundToDraw = this.progGroundCanvas;
      }

      this.drawWarped3DGround(ctx, groundToDraw, w, h, uxCenter, uyCenter, drawW, drawH, tilt, fov, cyOrigin, isNight);
    } else {
      // Mountain Park: Real Terrain / Real Hybrid Satellite OR Storybook Contour Ground
      const hasRealParkMap = Boolean(parkTile && parkTile.ready && !parkTile.failed);
      if (hasRealParkMap) {
        const tWx = mercX(parkTile.lon, parkTile.zoom);
        const tWy = mercY(parkTile.lat, parkTile.zoom);
        const drawW = parkTile.w * mapScale2D;
        const drawH = parkTile.h * mapScale2D;
        const uxCenter = panX + (tWx - centerWx) * mapScale2D;
        const uyCenter = panY + (tWy - centerWy) * mapScale2D;
        const groundImg = this.parkBaseMode === 'storybook'
          ? parkTile.getStorybookCanvas(STORYBOOK_ASSETS.paperTile, isNight)
          : (isNight ? parkTile.getNightCanvas() : parkTile.img);
        this.drawWarped3DGround(ctx, groundImg, w, h, uxCenter, uyCenter, drawW, drawH, tilt, fov, cyOrigin, isNight);
        if (this.parkBaseMode === 'storybook') {
          this.drawStorybookParkTrees(ctx, project3D, xmin, ymin, xmax, ymax, isNight);
        }
      } else {
        const ringCenter = this.bounds ? [(xmin + xmax) / 2, (ymin + ymax) / 2] : this.mountain.center;
        const [cx, cy] = project3D(ringCenter, 0);
        const squash = 1 - 0.36 * tiltRatio;
        for (let ring = 4; ring >= 1; ring--) {
          const elev = (5 - ring) * 6 * tiltRatio;
          ctx.save();
          ctx.beginPath();
          ctx.ellipse(cx, cy - elev, ring * 58 * this.zoom * extraScale, ring * 42 * squash * this.zoom * extraScale, -0.18, 0, Math.PI * 2);
          ctx.fillStyle = isNight
            ? (ring % 2 ? 'rgba(64, 98, 86, 0.32)' : 'rgba(48, 78, 70, 0.26)')
            : (ring % 2 ? 'rgba(154, 194, 134, 0.32)' : 'rgba(132, 176, 114, 0.25)');
          ctx.strokeStyle = isNight ? 'rgba(142, 196, 170, 0.30)' : 'rgba(96, 132, 84, 0.34)';
          ctx.lineWidth = 1;
          ctx.setLineDash([6, 5]);
          ctx.fill(); ctx.stroke();
          ctx.restore();
        }
        this.paperPat ||= ctx.createPattern(STORYBOOK_ASSETS.paperTile, 'repeat');
        if (this.paperPat) { ctx.fillStyle = this.paperPat; ctx.fillRect(0, 0, w, h); }
        if (this.parkBaseMode === 'storybook') {
          this.drawStorybookParkTrees(ctx, project3D, xmin, ymin, xmax, ymax, isNight);
        }
      }

      const cov = this.ensureTrailCoverage();
      if (this.lines.length && this.showAllTrails) {
        const isSat = hasRealParkMap && this.parkBaseMode === 'hybrid';
        ctx.lineJoin = ctx.lineCap = 'round';
        ctx.beginPath();
        for (const line of this.lines) {
          line.forEach((point, i) => {
            const [sx, sy] = project3D(point, 0);
            if (i) ctx.lineTo(sx, sy); else ctx.moveTo(sx, sy);
          });
        }
        ctx.strokeStyle = isSat
          ? 'rgba(255, 250, 224, 0.90)'
          : (isNight ? 'rgba(18, 28, 44, 0.78)' : 'rgba(255, 252, 242, 0.86)');
        ctx.lineWidth = isSat ? 4.4 : 4.2;
        ctx.stroke();
        ctx.strokeStyle = isSat
          ? '#249e63'
          : (isNight ? '#79d6a3' : '#2f6a4b');
        ctx.lineWidth = 2.2;
        ctx.stroke();
      }

      // Highlight user's historically walked trail segments on this mountain!
      if (this.lines.length && cov && cov.walkedKm > 0.02) {
        ctx.save();
        ctx.lineJoin = ctx.lineCap = 'round';
        ctx.beginPath();
        for (let l = 0; l < this.lines.length; l++) {
          const line = this.lines[l];
          const mask = cov.segMask[l];
          if (!mask) continue;
          for (let i = 1; i < line.length; i++) {
            if (!mask[i - 1]) continue;
            const [x0, y0] = project3D(line[i - 1], 0);
            const [x1, y1] = project3D(line[i], 0);
            ctx.moveTo(x0, y0);
            ctx.lineTo(x1, y1);
          }
        }
        ctx.strokeStyle = isNight ? 'rgba(255, 238, 166, 0.92)' : 'rgba(255, 250, 228, 0.95)';
        ctx.lineWidth = 5.6;
        ctx.stroke();
        ctx.strokeStyle = isNight ? '#ffb14a' : '#df642c';
        ctx.lineWidth = 3.1;
        ctx.stroke();
        ctx.restore();
      }
    }

    // 2. Storybook Horizon Sky Mist at Top of 3D Diorama
    this.drawStorybookHorizon(ctx, w, h, tiltRatio, scene, isNight);

    // 3. Draw Raw GPS Drift Trace (subtle dashed line + dots) & Snapped 3D Floral Route ON the ground before upright 3D buildings!
    const placedBoxes = [];
    let anchors = [];
    if (projected.length && curProg > 0) {
      const limit = totalPx * curProg;
      let tip = projected[0];
      const computed = this.computeMemoryAnchors(projected, segs, totalPx, villageMode);
      anchors = computed.anchors;
      const peakRange = computed.peakRange;

      // Subtle Raw Uncorrected GPS Drift Comparison Trace when GPS Snap is active!
      if (this.gpsSnap && this.rawRoute.length >= 3 && curProg >= 0.15) {
        const rawMaxIdx = Math.max(2, Math.floor(curProg * (this.rawRoute.length - 1)));
        ctx.save();
        ctx.strokeStyle = isNight ? 'rgba(180, 214, 255, 0.44)' : 'rgba(116, 92, 76, 0.42)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([3, 4]);
        ctx.beginPath();
        for (let i = 0; i <= rawMaxIdx; i++) {
          const [rx, ry] = project3D(this.rawRoute[i], 0);
          if (i === 0 || this.rawRoute[i][2] === false) ctx.moveTo(rx, ry);
          else ctx.lineTo(rx, ry);
        }
        ctx.stroke();
        ctx.setLineDash([]);
        // Tiny raw fix dots every 5th GPS point so user can see raw pocket-GPS scatter!
        ctx.fillStyle = isNight ? 'rgba(190, 222, 255, 0.58)' : 'rgba(138, 84, 62, 0.52)';
        for (let i = 0; i <= rawMaxIdx; i += 5) {
          const [rx, ry] = project3D(this.rawRoute[i], 0);
          ctx.beginPath();
          ctx.arc(rx, ry, 1.8, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      this.drawTrailWildflowers(ctx, projected, segs, totalPx, curProg, tSec, buildStaticCache);

      ctx.lineJoin = ctx.lineCap = 'round';
      const traceRange = (startPx, endPx, yShift = 0) => {
        const end = traceRouteRange(ctx, projected, segs, startPx, endPx, yShift);
        if (yShift === 0) tip = end;
      };

      // Subtle 3D ribbon bevel under-edge when tilted!
      if (tiltRatio > 0.1) {
        traceRange(0, limit, 2.0 * tiltRatio);
        ctx.strokeStyle = 'rgba(84, 52, 28, 0.34)';
        ctx.lineWidth = 8.5;
        ctx.stroke();
      }

      traceRange(0, limit);
      ctx.strokeStyle = isNight ? 'rgba(255, 232, 148, 0.42)' : 'rgba(255, 252, 238, 0.94)';
      ctx.lineWidth = isNight ? 11 : 9;
      ctx.stroke();

      if (peakRange && curProg > peakRange[0]) {
        traceRange(totalPx * peakRange[0], Math.min(limit, totalPx * peakRange[1]));
        ctx.strokeStyle = 'rgba(255, 204, 68, 0.85)';
        ctx.lineWidth = 11.5;
        ctx.stroke();
      }

      traceRange(0, limit);
      ctx.strokeStyle = 'rgba(244, 178, 62, 0.72)';
      ctx.lineWidth = 6.5;
      ctx.stroke();

      traceRange(0, limit);
      ctx.strokeStyle = isNight ? '#ff9d42' : '#c84f22';
      ctx.lineWidth = 4.0;
      ctx.stroke();

      if (curProg < 0.999) {
        ctx.fillStyle = 'rgba(255, 236, 140, 0.52)';
        ctx.beginPath();
        ctx.arc(tip[0], tip[1], 12, 0, Math.PI * 2);
        ctx.fill();

        ctx.beginPath();
        ctx.arc(tip[0], tip[1], 5, 0, Math.PI * 2);
        ctx.fillStyle = '#ffe88a';
        ctx.strokeStyle = '#b9481e';
        ctx.lineWidth = 2;
        ctx.fill();
        ctx.stroke();
      }
    }

    // 4. Draw Upright 3D Vector Cottages, 3D Pines & Broadleaf Groves (sorted back-to-front in 3D!)
    if (villageStorybook && activeTile?.fairy?.sceneryList) {
      const list = activeTile.fairy.sceneryList;
      const objScaleBase = Math.min(1.38, Math.max(0.76, mapScale2D));
      for (let i = 0; i < list.length; i++) {
        const it = list[i];
        const elevPx = it.elev * tiltRatio * 0.55;
        const [sx, sy, persp] = project3D(it.lonLat, elevPx);
        if (sx < -24 || sx > w + 24 || sy < -24 || sy > h + 24) continue;
        // Determine whether this 3D object has been awakened by the walked watercolor bloom!
        let vibrant = (it.bloom || 0) > 0.32;
        if (vibrant && curProg < 0.998 && projected.length) {
          const [tipX, tipY] = pointAlongRoute(curProg);
          // Progressive check along drawn segments
          vibrant = false;
          for (let s = 0; s <= 8; s++) {
            const [bx, by] = pointAlongRoute((s / 8) * curProg);
            if ((sx - bx) * (sx - bx) + (sy - by) * (sy - by) < 110 * 110) { vibrant = true; break; }
          }
          void tipX; void tipY;
        }
        this.draw3DSceneryItem(ctx, it, sx, sy, objScaleBase * persp, vibrant, tiltRatio);
      }
    }

    // 5. Atmospheric Mood Glaze + Night Cottage Lantern Lights
    const cottageWinsScreen = [];
    const realParkActive = villageRealMap || (!villageMode && parkTile && parkTile.ready && !parkTile.failed);
    if (isNight) {
      if (!realParkActive) {
        ctx.fillStyle = 'rgba(16, 26, 50, 0.44)';
        ctx.fillRect(0, 0, w, h);
      }

      if (villageStorybook && activeTile?.fairy?.cottageWindows && projected.length) {
        const wins = activeTile.fairy.cottageWindows;
        for (let i = 0; i < wins.length; i++) {
          const [wx, wy] = project3D(wins[i], 3 * tiltRatio);
          if (wx < 0 || wx > w || wy < 0 || wy > h) continue;
          let near = false;
          for (let s = 0; s <= 5; s++) {
            const [rx, ry] = pointAlongRoute((s / 5) * curProg);
            if ((wx - rx) * (wx - rx) + (wy - ry) * (wy - ry) < 105 * 105) { near = true; break; }
          }
          if (near) cottageWinsScreen.push([wx, wy, i]);
        }
        if (!buildStaticCache) {
          this.drawNightCottageGlows(ctx, cottageWinsScreen, tSec);
        }
      }
    } else {
      const beam = ctx.createLinearGradient(0, 0, w * 0.68, h * 0.70);
      beam.addColorStop(0, scene === 'morning' ? 'rgba(255, 252, 226, 0.17)' : 'rgba(255, 228, 152, 0.17)');
      beam.addColorStop(1, 'rgba(255, 238, 185, 0)');
      ctx.fillStyle = beam;
      ctx.fillRect(0, 0, w, h);
    }

    // 6. Pop-Up Book Miniatures & Callouts (always crisp above scenery & glaze!)
    if (projected.length && curProg > 0) {
      if (this.showStamps) {
        const miniMode = buildStaticCache ? 'staticOnly' : 'full';
        for (const anchor of anchors) {
          this.drawPopupMiniature(ctx, w, h, anchor, curProg, placedBoxes, tSec, isNight, miniMode);
        }
      }
      if (!buildStaticCache) {
        this.drawLivingCompanions(ctx, projected, segs, totalPx, curProg, tSec, scene);
      }
    }

    if (villageStorybook && activeTile?.fairy?.zoneLabels) {
      this.drawZoneRibbons(ctx, w, h, activeTile.fairy.zoneLabels, project3D, placedBoxes, isNight);
    } else if (!villageMode && this.mountain?.landmarks) {
      this.drawMountainLandmarks(ctx, w, h, this.mountain.landmarks, project3D, placedBoxes, isNight, tiltRatio);
      this.drawTrailCoverageBadge(ctx, w, isNight, parkTile);
    }

    ctx.strokeStyle = 'rgba(108, 92, 64, 0.36)';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, w - 2, h - 2);

    const targetMeters = 58 / Math.max(0.01, pixelsPerMeter);
    const power = 10 ** Math.floor(Math.log10(targetMeters));
    const meters = (targetMeters / power >= 5 ? 5 : targetMeters / power >= 2 ? 2 : 1) * power;
    const barLen = Math.min(68, Math.max(26, meters * pixelsPerMeter));
    const modeTag = tiltRatio > 0.2 ? '3D · ↑북' : '2D · ↑북';
    const label = (meters >= 1000 ? meters / 1000 + ' km' : meters + ' m') + ' · ' + modeTag;
    ctx.save();
    ctx.font = '650 11px system-ui';
    const boxW = Math.max(barLen + 18, ctx.measureText(label).width + 18);
    const boxX = w - boxW - 10, boxY = 10;
    ctx.fillStyle = isNight ? 'rgba(28, 38, 58, 0.88)' : 'rgba(255, 251, 240, 0.90)';
    ctx.strokeStyle = 'rgba(138, 120, 88, 0.48)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(boxX, boxY, boxW, 30, 9);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = isNight ? '#fff6dc' : '#294636';
    ctx.fillText(label, boxX + 9, boxY + 14);
    ctx.fillRect(boxX + 9, boxY + 21, barLen, 2.2);
    ctx.restore();

    if (buildStaticCache) {
      this.cachedOverlay = {projected, segs, totalPx, anchors, cottageWinsScreen, project3D};
    } else {
      this.drawCoursePreview(ctx, project3D);
      this.drawMyLocation(ctx, project3D);
    }
  }

  drawMyLocation(ctx, project) {
    if (!this.liveVillage || !this.myLocation) return;
    const [x, y] = project(this.myLocation, 0);
    const glow = ctx.createRadialGradient(x, y, 2, x, y, 14);
    glow.addColorStop(0, '#ff1536');
    glow.addColorStop(1, 'rgba(255,0,40,0)');
    ctx.save();
    ctx.fillStyle = glow;
    ctx.fillRect(x - 14, y - 14, 28, 28);
    ctx.beginPath();
    ctx.arc(x, y, 4, 0, Math.PI * 2);
    ctx.fillStyle = '#ff1230';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'white';
    ctx.stroke();
    ctx.restore();
  }

  drawNightCottageGlows(ctx, cottageWinsScreen, tSec) {
    if (!cottageWinsScreen || !cottageWinsScreen.length) return;
    const glow = STORYBOOK_ASSETS.glowSprite;
    ctx.save();
    for (let k = 0; k < cottageWinsScreen.length; k++) {
      const [wx, wy, idx] = cottageWinsScreen[k];
      const flick = 0.65 + 0.35 * Math.sin(tSec * 2.4 + idx * 1.7);
      ctx.globalAlpha = 0.58 * flick;
      ctx.drawImage(glow, wx - 7, wy - 8, 14, 14);
    }
    ctx.restore();
  }

  drawSettledFastFrame(ctx, w, h, dpr, tSec) {
    this.refreshActiveRoute();
    const scene = document.documentElement.dataset.scene || 'forest';
    const isNight = scene === 'night';
    const villageMode = this.isVillageMode();
    let tileReadyKey = 'none';
    if (villageMode) {
      const spec = this.computeTileSpec();
      const t = STORYBOOK_ASSETS.getGoogleTile(spec.lat, spec.lon, spec.zoom, this.rawRoute.length ? this.rawRoute : this.route);
      const pt = (this.parkBaseMode === 'terrain' || this.parkBaseMode === 'hybrid')
        ? STORYBOOK_ASSETS.getParkTile(spec.lat, spec.lon, spec.zoom, this.parkBaseMode)
        : null;
      const fairyKey = t && t.fairy ? (t.lon + ',' + t.lat + ',' + t.zoom + ',' + (t.hasPaperWash ? 1 : 0)) : 'pending';
      const ptKey = pt ? (pt.ready ? 'ok' : pt.failed ? 'err' : 'load') : 'sb';
      tileReadyKey = ['vlg', this.parkBaseMode, fairyKey, ptKey].join(':');
    } else {
      const pSpec = this.computeParkTileSpec();
      const fetchMode = this.parkBaseMode === 'hybrid' ? 'hybrid' : 'terrain';
      const pt = STORYBOOK_ASSETS.getParkTile(pSpec.lat, pSpec.lon, pSpec.zoom, fetchMode);
      tileReadyKey = [
        'mtn', this.lines.length, this.parkBaseMode,
        pSpec.lat, pSpec.lon, pSpec.zoom,
        this.showAllTrails ? 1 : 0,
        this.walkedPoints.length,
        pt ? (pt.ready ? 'ok' : pt.failed ? 'err' : 'load') : 'sb'
      ].join(':');
    }

    const targetW = Math.round(w * dpr), targetH = Math.round(h * dpr);
    const sKey = [
      targetW, targetH,
      this.zoom.toFixed(4), this.offset[0].toFixed(1), this.offset[1].toFixed(1),
      this.bounds ? this.bounds.map(v => v.toFixed(4)).join(',') : 'full',
      (this.badge && !this.badge.hidden) ? 1 : 0,
      this.viewTilt.toFixed(3),
      this.gpsSnap ? 1 : 0,
      scene, this.showStamps ? 1 : 0,
      this.mountain?.name || '',
      this.route.length,
      this.route[0]?.[0] || 0,
      this.route.at(-1)?.[0] || 0,
      tileReadyKey
    ].join('|');

    if (this.staticViewKey !== sKey || !this.staticViewCanvas) {
      this.staticViewCanvas ||= document.createElement('canvas');
      if (this.staticViewCanvas.width !== targetW || this.staticViewCanvas.height !== targetH) {
        this.staticViewCanvas.width = targetW;
        this.staticViewCanvas.height = targetH;
      }
      const sctx = this.staticViewCanvas.getContext('2d', {alpha: false});
      sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.drawLandedMap(sctx, w, h, 1, null, tSec, true, null);
      this.staticViewKey = sKey;
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.staticViewCanvas, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const ov = this.cachedOverlay;
    if (!ov) return;

    if (isNight && ov.cottageWinsScreen.length) {
      this.drawNightCottageGlows(ctx, ov.cottageWinsScreen, tSec);
    }

    if (this.showStamps && ov.anchors.length) {
      for (let i = 0; i < ov.anchors.length; i++) {
        const a = ov.anchors[i];
        if (a.kind === 'boundary' || a.kind === 'end') {
          this.drawPopupMiniature(ctx, w, h, a, 1, null, tSec, isNight, 'dynamicOnly');
          this.drawAnchorCalloutPill(ctx, a.pt[0], a.pt[1], a, isNight);
        }
      }
    }

    if (ov.projected.length) {
      this.drawLivingCompanions(ctx, ov.projected, ov.segs, ov.totalPx, 1, tSec, scene);
    }
    this.drawCoursePreview(ctx, ov.project3D);
    this.drawMyLocation(ctx, ov.project3D);
  }

  computeFollowPan(w, h, prog, camScale, followWeight) {
    if (!this.route.length || followWeight <= 0.001) return [0, 0];
    const villageMode = this.isVillageMode();
    this.bounds ||= this.extent(villageMode ? this.route : (this.lines.length ? this.lines.flat() : this.route));
    const [xmin, ymin, xmax, ymax] = this.bounds;
    const idx = Math.min(this.route.length - 1, Math.max(0, Math.floor(prog * (this.route.length - 1))));
    const nextIdx = Math.min(this.route.length - 1, idx + 1);
    const frac = prog * (this.route.length - 1) - idx;
    const rx = this.route[idx][0] + (this.route[nextIdx][0] - this.route[idx][0]) * frac;
    const ry = this.route[idx][1] + (this.route[nextIdx][1] - this.route[idx][1]) * frac;

    const baseZ = villageMode
      ? this.computeTileSpec().zoom
      : this.computeParkTileSpec().zoom;
    const minWx = mercX(xmin, baseZ), maxWx = mercX(xmax, baseZ);
    const minWy = mercY(ymax, baseZ), maxWy = mercY(ymin, baseZ);
    const fitScale = Math.min(
      (w - (villageMode ? 76 : 52)) / Math.max(24, maxWx - minWx),
      (h - (villageMode ? 92 : 66)) / Math.max(24, maxWy - minWy)
    );
    const scale = fitScale * this.zoom * camScale;
    const dx = (mercX(rx, baseZ) - (minWx + maxWx) / 2) * scale;
    const dy = (mercY(ry, baseZ) - (minWy + maxWy) / 2) * scale;
    return [-dx * 0.52 * followWeight, -dy * 0.52 * followWeight];
  }

  drawMountainLandmarks(ctx, w, h, landmarks, project3D, placedBoxes, isNight, tiltRatio) {
    if (!landmarks || !landmarks.length) return;
    ctx.save();
    ctx.font = '700 11px system-ui, sans-serif';
    for (let i = 0; i < landmarks.length; i++) {
      const lm = landmarks[i];
      const isPeak = lm.kind === 'peak';
      const isGate = lm.kind === 'gate';
      const stemH = (isPeak ? 15 : 11) + 4 * tiltRatio;
      const [sx, sy] = project3D(lm.lonLat, 0);
      if (sx < 14 || sx > w - 14 || sy < 24 || sy > h - 18) continue;

      const icon = isPeak ? '▲ ' : (isGate ? '⚑ ' : '• ');
      const text = icon + lm.label;
      const tw = ctx.measureText(text).width;
      const pw = tw + 13, ph = 20;
      let bx = Math.max(8, Math.min(w - pw - 8, sx - pw * 0.5));
      let by = sy - stemH - ph;

      // Avoid overlapping previously placed route callouts or neighboring pins!
      let collided = false;
      if (placedBoxes) {
        for (let k = 0; k < placedBoxes.length; k++) {
          const b = placedBoxes[k];
          if (bx < b[2] + 4 && bx + pw > b[0] - 4 && by < b[3] + 4 && by + ph > b[1] - 4) {
            if (!isPeak) { collided = true; break; }
            by = Math.max(44, b[1] - ph - 5);
          }
        }
      }
      if (collided) continue;
      if (placedBoxes) placedBoxes.push([bx, by, bx + pw, by + ph]);

      // Ground pin dot + miniature wooden/brass post
      ctx.strokeStyle = isPeak ? '#c8892b' : (isNight ? '#b5c8dc' : '#5e452b');
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx, by + ph);
      ctx.stroke();

      ctx.fillStyle = isPeak ? '#f4b942' : (isGate ? '#4d8b63' : '#d88b4b');
      ctx.strokeStyle = '#fff9e6';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(sx, sy, isPeak ? 4.2 : 3.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Storybook signpost pill
      ctx.fillStyle = isPeak
        ? (isNight ? 'rgba(54, 42, 22, 0.94)' : 'rgba(255, 245, 212, 0.96)')
        : (isNight ? 'rgba(24, 35, 52, 0.91)' : 'rgba(252, 248, 236, 0.93)');
      ctx.strokeStyle = isPeak
        ? (isNight ? '#f0c76e' : '#b87d24')
        : (isNight ? 'rgba(182, 206, 224, 0.62)' : 'rgba(115, 84, 48, 0.62)');
      ctx.lineWidth = isPeak ? 1.5 : 1.1;
      ctx.beginPath();
      ctx.roundRect(bx, by, pw, ph, 7);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = isPeak
        ? (isNight ? '#ffe6a3' : '#5c360c')
        : (isNight ? '#eef5ff' : '#2a3d31');
      ctx.fillText(text, bx + 6.5, by + 13.8);
    }
    ctx.restore();
  }

  drawTrailCoverageBadge(ctx, w, isNight, parkTile) {
    const cov = this.coverageStats || this.ensureTrailCoverage();
    if (!cov || !this.mountain) return;
    const badgeHidden = !this.badge || this.badge.hidden;
    const boxX = 10;
    const boxY = badgeHidden ? 10 : 42;
    const loadingSuffix = (parkTile && !parkTile.ready && !parkTile.failed) ? ' · 지도 불러오는 중…' : '';
    const text = cov.walkedKm >= 0.05
      ? (this.mountain.name + ' 탐방로 ' + cov.percent + '% 걸음 (' + cov.walkedKm.toFixed(1) + '/' + cov.totalKm.toFixed(1) + 'km)' + loadingSuffix)
      : (this.mountain.name + ' 탐방로 ' + cov.percent + '% 걸음 · 총 ' + cov.totalKm.toFixed(1) + 'km' + loadingSuffix);

    ctx.save();
    ctx.font = '650 11px system-ui, sans-serif';
    const boxW = Math.min(w - 130, ctx.measureText(text).width + 18);
    if (boxW < 96) { ctx.restore(); return; }
    ctx.fillStyle = isNight ? 'rgba(24, 34, 52, 0.88)' : 'rgba(255, 250, 238, 0.92)';
    ctx.strokeStyle = cov.percent > 0
      ? (isNight ? 'rgba(244, 198, 104, 0.72)' : 'rgba(196, 118, 52, 0.65)')
      : 'rgba(138, 120, 88, 0.48)';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.roundRect(boxX, boxY, boxW, 25, 8);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = isNight ? '#fff5da' : '#352616';
    ctx.fillText(text, boxX + 9, boxY + 16.2, boxW - 16);
    ctx.restore();
  }

  drawZoomingArt(ctx, img, w, h, fx, fy, scale, alpha) {
    if (!img || alpha <= 0.01) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    const imgAspect = img.naturalWidth / img.naturalHeight;
    const boxAspect = w / h;
    let baseW = w, baseH = h;
    if (boxAspect > imgAspect) baseH = w / imgAspect;
    else baseW = h * imgAspect;
    const dw = baseW * scale;
    const dh = baseH * scale;
    const shiftWeight = Math.min(1, Math.max(0, (scale - 1) / 1.35));
    const focusX = 0.5 + (fx - 0.5) * shiftWeight;
    const focusY = 0.5 + (fy - 0.5) * shiftWeight;
    const x = w / 2 - dw * focusX;
    const y = h / 2 - dh * focusY;
    ctx.drawImage(img, x, y, dw, dh);
    ctx.restore();
  }

  drawIntroOverlay(ctx, w, h, tSec) {
    const sec = this.introState.sec || 0;
    const easeInOutSine = x => -(Math.cos(Math.PI * x) - 1) / 2;
    const easeInOutQuad = x => x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
    const easeInOutCubic = x => x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
    const easeOutCubic = x => 1 - Math.pow(1 - x, 3);
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

    this.routeProgress = sec < 3.95 ? 0 : clamp((sec - 3.95) / 1.80, 0, 1);

    if (sec >= 3.15) {
      let mapScale, followWeight, introTilt;
      const targetEndTilt = this.is3D ? 0.72 : 0.0;
      if (sec < 3.95) {
        const g = easeOutCubic(clamp((sec - 3.15) / 0.80, 0, 1));
        mapScale = 0.58 + (1.30 - 0.58) * g;
        followWeight = g;
        introTilt = 0.25 + (0.82 - 0.25) * g; // Sweeps into dramatic 47° Google Earth 3D pitch!
      } else if (sec < 5.75) {
        mapScale = 1.30;
        followWeight = 1.0;
        introTilt = 0.82;
      } else {
        const settle = easeInOutCubic(clamp((sec - 5.75) / 0.72, 0, 1));
        mapScale = 1.30 - 0.30 * settle;
        followWeight = 1.0 - settle;
        introTilt = 0.82 + (targetEndTilt - 0.82) * settle;
      }
      const pan = this.computeFollowPan(w, h, this.routeProgress, mapScale, followWeight);
      this.drawLandedMap(ctx, w, h, mapScale, pan, tSec, false, introTilt);
    }

    if (sec < 2.08) {
      const spaceAlpha = sec < 1.50 ? 1 : 1 - easeInOutSine(clamp((sec - 1.50) / 0.56, 0, 1));
      ctx.save();
      ctx.globalAlpha = spaceAlpha;

      const sky = ctx.createLinearGradient(0, 0, 0, h);
      sky.addColorStop(0, '#12192e');
      sky.addColorStop(0.55, '#1d2947');
      sky.addColorStop(1, '#2b3b5c');
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, h);

      for (const st of this.introState.stars) {
        const tw = 0.45 + 0.55 * Math.sin(sec * 3.1 + st.twinkle);
        ctx.fillStyle = 'rgba(255, 248, 222, ' + (tw * 0.88).toFixed(2) + ')';
        ctx.fillRect(st.x * w, st.y * h, st.r * 1.4, st.r * 1.4);
      }

      const spinP = easeInOutSine(clamp(sec / 1.18, 0, 1));
      const uCenter = 0.55 + (0.844 - 0.55) * spinP;
      const vCenter = 0.41 + (0.318 - 0.41) * spinP;

      const zoomP = easeInOutQuad(clamp((sec - 0.98) / 1.08, 0, 1));
      const baseR = Math.min(w, h) * (0.34 + 0.06 * spinP);
      const drawR = baseR * Math.pow(4.8, zoomP);

      const halo = ctx.createRadialGradient(w / 2, h / 2, drawR * 0.86, w / 2, h / 2, drawR * 1.24);
      halo.addColorStop(0, 'rgba(155, 208, 248, 0.45)');
      halo.addColorStop(0.5, 'rgba(130, 185, 238, 0.18)');
      halo.addColorStop(1, 'rgba(130, 185, 238, 0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(w / 2, h / 2, drawR * 1.24, 0, Math.PI * 2);
      ctx.fill();

      const globe = STORYBOOK_ASSETS.renderGlobe(uCenter, vCenter, sec * 0.011);
      if (globe) {
        const scale = drawR / globe.radius;
        const dw = globe.size * scale;
        ctx.drawImage(globe.canvas, w / 2 - dw / 2, h / 2 - dw / 2, dw, dw);
      }

      if (sec > 0.82 && sec < 1.80) {
        const pinAlpha = Math.sin(clamp((sec - 0.82) / 0.98, 0, 1) * Math.PI);
        const pulse = 6 + ((sec - 0.82) * 24) % 22;
        ctx.strokeStyle = 'rgba(255, 236, 158, ' + (pinAlpha * 0.85).toFixed(2) + ')';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(w / 2, h / 2, pulse, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = 'rgba(255, 224, 112, ' + pinAlpha.toFixed(2) + ')';
        ctx.beginPath();
        ctx.arc(w / 2, h / 2, 4.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    if (sec >= 1.42 && sec < 2.98) {
      const p = clamp((sec - 1.42) / 1.54, 0, 1);
      const fadeIn = easeInOutSine(clamp((sec - 1.42) / 0.50, 0, 1));
      const fadeOut = 1 - easeInOutSine(clamp((sec - 2.42) / 0.54, 0, 1));
      const alpha = Math.min(fadeIn, fadeOut);
      const [fx, fy] = this.currentPeninsulaFocus();
      const scale = 1.0 + 1.48 * easeInOutQuad(p);
      this.drawZoomingArt(ctx, STORYBOOK_ASSETS.peninsulaImg, w, h, fx, fy, scale, alpha);

      if (alpha > 0.25 && sec < 2.65) {
        const shiftWeight = Math.min(1, Math.max(0, (scale - 1) / 1.35));
        const rx = w / 2 + (fx - 0.5) * w * (1 - shiftWeight) * 0.85;
        const ry = h / 2 + (fy - 0.5) * h * (1 - shiftWeight) * 0.85;
        const ringAlpha = alpha * 0.78;
        ctx.save();
        ctx.strokeStyle = 'rgba(255, 238, 168, ' + ringAlpha.toFixed(2) + ')';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(rx, ry, 10 + ((sec * 18) % 16), 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = 'rgba(218, 92, 42, ' + ringAlpha.toFixed(2) + ')';
        ctx.beginPath();
        ctx.arc(rx, ry, 4.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      const highCloud = Math.sin(p * Math.PI) * 0.55;
      this.drawCloudPuff(ctx, w * (0.18 - 0.22 * p), h * (0.24 - 0.16 * p), w * 0.42, h * 0.22, highCloud);
      this.drawCloudPuff(ctx, w * (0.82 + 0.22 * p), h * (0.74 + 0.16 * p), w * 0.44, h * 0.24, highCloud);
    }

    if (sec >= 2.38 && sec < 3.98) {
      const p = clamp((sec - 2.38) / 1.56, 0, 1);
      const fadeIn = easeInOutSine(clamp((sec - 2.38) / 0.52, 0, 1));
      const fadeOut = 1 - easeInOutCubic(clamp((sec - 3.25) / 0.68, 0, 1));
      const alpha = Math.min(fadeIn, fadeOut);
      const scale = 0.96 + 1.26 * easeInOutQuad(p);
      this.drawZoomingArt(ctx, STORYBOOK_ASSETS.aerialImg, w, h, 0.50, 0.50, scale, alpha);

      const cloudBell = Math.sin(clamp((sec - 2.30) / 1.64, 0, 1) * Math.PI);
      const spread = easeInOutCubic(p);
      const puffs = [
        [-0.22, -0.16, 0.46, 0.28, 1.55],
        [ 0.22, -0.15, 0.48, 0.30, 1.65],
        [-0.24,  0.19, 0.50, 0.30, 1.75],
        [ 0.24,  0.20, 0.48, 0.29, 1.70]
      ];
      for (let i = 0; i < puffs.length; i++) {
        const [ox, oy, rxF, ryF, speed] = puffs[i];
        const drift = 0.85 + spread * speed;
        this.drawCloudPuff(
          ctx,
          w / 2 + ox * w * drift,
          h / 2 + oy * h * drift,
          Math.max(w, h) * rxF * (0.88 + 0.34 * spread),
          Math.max(w, h) * ryF * (0.88 + 0.34 * spread),
          cloudBell * 0.72
        );
      }
    }
  }

  draw(nowMs) {
    if (!this.mountain) return;
    const {canvas, ctx} = this;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const targetW = Math.round(w * dpr), targetH = Math.round(h * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
      this.staticViewKey = '';
    }
    const tSec = (nowMs !== undefined ? nowMs : performance.now()) * 0.001;

    if (this.introState) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.drawIntroOverlay(ctx, w, h, tSec);
    } else if (this.pointers.size > 0 || this.tiltRaf) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.drawLandedMap(ctx, w, h, 1, null, tSec, false, null);
    } else {
      this.drawSettledFastFrame(ctx, w, h, dpr, tSec);
    }
  }
}

