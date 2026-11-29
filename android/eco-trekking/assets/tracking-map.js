const mountains = [
  {name:'일상 산책', file:'village', visits:0, center:[127.0415,37.5443], kind:'village', pen:[0.47,0.25]},
  {name:'북한산', file:'bukhansan', visits:7533114, center:[126.977,37.658], pen:[0.46,0.22]},
  {name:'지리산', file:'jirisan', visits:3227019, center:[127.677,35.337], pen:[0.50,0.64]},
  {name:'팔공산', file:'palgongsan', visits:3000235, center:[128.695,36.016], pen:[0.60,0.50]},
  {name:'무등산', file:'mudeungsan', visits:2485851, center:[126.988,35.134], pen:[0.41,0.69]},
  {name:'내장산', file:'naejangsan', visits:2206914, center:[126.893,35.480], pen:[0.42,0.57]}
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
  const RW = 960, RH = 630;
  const scaleR = RW / GW;

  // 1. Grid-level semantic analysis (640x420)
  const work = document.createElement('canvas');
  work.width = GW; work.height = GH;
  const wctx = work.getContext('2d', {willReadFrequently: true});
  wctx.drawImage(srcImg, 0, 0, GW, GH);
  const rgba = wctx.getImageData(0, 0, GW, GH).data;

  // Raw semantic codes:
  // 0 = natural raw, 1 = major road, 2 = local road, 3 = park/forest, 4 = school/plaza, 5 = water, 6 = built
  const rawType = new Uint8Array(GW * GH);
  const habIntegral = new Int32Array((GW + 1) * (GH + 1));

  for (let y = 0; y < GH; y++) {
    let rowSum = 0;
    for (let x = 0; x < GW; x++) {
      const idx = y * GW + x;
      const p = idx * 4;
      const r = rgba[p], g = rgba[p + 1], b = rgba[p + 2];
      const inWatermark = (x < 82 && y > GH - 30) || (x > GW - 180 && y > GH - 22);
      let t = 0;
      if (!inWatermark) {
        if (b > r + 20 && b > 160) {
          t = 5; // water (#66BEE0)
        } else if (r > 175 && g > 102 && b < 152 && (r - b) > 46) {
          t = 1; // major highway / arterial road (#DF9B46 / #EEBE78 + stroke)
        } else if (r > 228 && g > 220 && b > 200) {
          t = 2; // local street (#FFFFFF / #E2D8C3)
        } else if (g > 210 && r > 176 && b < 154 && g >= r) {
          t = 4; // school / meadow plaza (#C8E67A)
        } else if (g > 158 && r < 136 && b < 120) {
          t = 3; // official park / deep forest (#72BF60)
        } else if (r > 222 && g > 180 && g < 222 && b < 184) {
          t = 6; // built village (#F2C99B)
        }
      }
      rawType[idx] = t;
      const isHab = (t === 2 || t === 6) ? 1 : 0;
      rowSum += isHab;
      habIntegral[(y + 1) * (GW + 1) + (x + 1)] = habIntegral[y * (GW + 1) + (x + 1)] + rowSum;
    }
  }

  // Mark corridor around walked paths so local streets directly walked on stay crisp footpaths
  const nearWalk = new Uint8Array(GW * GH);
  const nearWalkLabelAvoid = new Uint8Array(GW * GH);
  if (walkLonLats && walkLonLats.length && tileMeta) {
    const cWx = mercX(tileMeta.lon, tileMeta.zoom);
    const cWy = mercY(tileMeta.lat, tileMeta.zoom);
    for (let i = 0; i < walkLonLats.length; i += 2) {
      const [lon, lat] = walkLonLats[i];
      const px = Math.round(GW / 2 + (mercX(lon, tileMeta.zoom) - cWx));
      const py = Math.round(GH / 2 + (mercY(lat, tileMeta.zoom) - cWy));
      for (let dy = -34; dy <= 34; dy++) {
        const ny = py + dy;
        if (ny < 0 || ny >= GH) continue;
        for (let dx = -34; dx <= 34; dx++) {
          const nx = px + dx;
          if (nx < 0 || nx >= GW) continue;
          const d2 = dx * dx + dy * dy;
          if (d2 <= 169) nearWalk[ny * GW + nx] = 1;
          if (d2 <= 1156) nearWalkLabelAvoid[ny * GW + nx] = 1;
        }
      }
    }
  }

  function boxHabDensity(cx, cy, rad) {
    const x0 = Math.max(0, cx - rad), y0 = Math.max(0, cy - rad);
    const x1 = Math.min(GW, cx + rad + 1), y1 = Math.min(GH, cy + rad + 1);
    const sum = habIntegral[y1 * (GW + 1) + x1] - habIntegral[y0 * (GW + 1) + x1]
              - habIntegral[y1 * (GW + 1) + x0] + habIntegral[y0 * (GW + 1) + x0];
    return sum / Math.max(1, (x1 - x0) * (y1 - y0));
  }

  // Macro Zone Classification:
  // 10 = Major Storybook Road, 11 = Walked Local Lane,
  // 20 = Forest Hill Zone, 21 = Village Cottage Zone, 22 = Meadow & Garden Zone, 23 = School Lawn Zone, 24 = Stream
  const zone = new Uint8Array(GW * GH);
  for (let y = 0; y < GH; y++) {
    for (let x = 0; x < GW; x++) {
      const idx = y * GW + x;
      const t = rawType[idx];
      if (t === 5) { zone[idx] = 24; continue; }
      if (t === 1) { zone[idx] = 10; continue; }
      if (t === 2 && nearWalk[idx]) { zone[idx] = 11; continue; }
      if (t === 4) { zone[idx] = 23; continue; }
      if (t === 3) { zone[idx] = 20; continue; }

      const dens = boxHabDensity(x, y, 30);
      if (t === 6 || dens >= 0.052) {
        zone[idx] = 21; // Cozy Storybook Village District
      } else if (dens >= 0.016) {
        zone[idx] = 22; // Pastoral Meadow & Wildflower Garden District
      } else {
        zone[idx] = 20; // Pine & Broadleaf Forest Hill District
      }
    }
  }

  // 2-pass Chamfer Distance to nearest Kept Road (10, 11) or Stream (24)
  const distRoad = new Uint16Array(GW * GH);
  const INF = 9999;
  for (let i = 0; i < GW * GH; i++) {
    const z = zone[i];
    distRoad[i] = (z === 10 || z === 11 || z === 24) ? 0 : INF;
  }
  for (let y = 0; y < GH; y++) {
    for (let x = 0; x < GW; x++) {
      const i = y * GW + x;
      let d = distRoad[i];
      if (d === 0) continue;
      if (x > 0) d = Math.min(d, distRoad[i - 1] + 3);
      if (y > 0) {
        d = Math.min(d, distRoad[i - GW] + 3);
        if (x > 0) d = Math.min(d, distRoad[i - GW - 1] + 4);
        if (x < GW - 1) d = Math.min(d, distRoad[i - GW + 1] + 4);
      }
      distRoad[i] = d;
    }
  }
  for (let y = GH - 1; y >= 0; y--) {
    for (let x = GW - 1; x >= 0; x--) {
      const i = y * GW + x;
      let d = distRoad[i];
      if (d === 0) continue;
      if (x < GW - 1) d = Math.min(d, distRoad[i + 1] + 3);
      if (y < GH - 1) {
        d = Math.min(d, distRoad[i + GW] + 3);
        if (x < GW - 1) d = Math.min(d, distRoad[i + GW + 1] + 4);
        if (x > 0) d = Math.min(d, distRoad[i + GW - 1] + 4);
      }
      distRoad[i] = d;
    }
  }

  // Detect Zone-to-Zone transitions for soft watercolor wet-edge borders
  const zoneEdge = new Uint8Array(GW * GH);
  for (let y = 2; y < GH - 2; y++) {
    for (let x = 2; x < GW - 2; x++) {
      const i = y * GW + x;
      const z = zone[i];
      if (z < 20) continue;
      if (zone[i - 2] !== z || zone[i + 2] !== z || zone[i - GW * 2] !== z || zone[i + GW * 2] !== z) {
        zoneEdge[i] = 1;
      }
    }
  }

  // Sample srcImg at full 960x630 so major roads & streams keep silky-smooth sub-pixel vector anti-aliasing!
  const hiSrc = document.createElement('canvas');
  hiSrc.width = RW; hiSrc.height = RH;
  const hsCtx = hiSrc.getContext('2d', {willReadFrequently: true});
  hsCtx.drawImage(srcImg, 0, 0, RW, RH);
  const hiRgba = hsCtx.getImageData(0, 0, RW, RH).data;

  function renderHiBaseLayer(vibrant) {
    const c = document.createElement('canvas');
    c.width = RW; c.height = RH;
    const g = c.getContext('2d');
    const imgData = g.createImageData(RW, RH);
    const out = imgData.data;

    for (let ry = 0; ry < RH; ry++) {
      const gy = Math.min(GH - 1, (ry / scaleR) | 0);
      for (let rx = 0; rx < RW; rx++) {
        const gx = Math.min(GW - 1, (rx / scaleR) | 0);
        const gi = gy * GW + gx;
        const hi = (ry * RW + rx) * 4;
        const sr = hiRgba[hi], sg = hiRgba[hi + 1], sb = hiRgba[hi + 2];

        const inWatermark = (gx < 82 && gy > GH - 30) || (gx > GW - 180 && gy > GH - 22);
        const z = zone[gi];
        const dr = distRoad[gi] / 3.0;

        // Organic painterly wash modulation
        const mott = Math.sin(rx * 0.055 + Math.cos(ry * 0.048) * 1.7) * Math.cos(ry * 0.06 - rx * 0.025);
        const grain = (((rx * 73 + ry * 37) & 15) / 15 - 0.5);

        // Compute zone ground color first (so anti-aliased road edges blend seamlessly into the zone!)
        let zr, zg, zb;
        if (z === 20 || (z < 20 && boxHabDensity(gx, gy, 24) < 0.018)) {
          // Forest Hill Zone
          if (vibrant) { zr = 144 + mott * 14 + grain * 4; zg = 188 + mott * 14 + grain * 4; zb = 114 + mott * 10; }
          else { zr = 216 + mott * 6; zg = 226 + mott * 6; zb = 202 + mott * 5; }
        } else if (z === 23) {
          // School / Clover Meadow Plaza
          if (vibrant) { zr = 184 + mott * 10; zg = 218 + mott * 10; zb = 132 + mott * 8; }
          else { zr = 224 + mott * 5; zg = 233 + mott * 5; zb = 207 + mott * 4; }
        } else if (z === 21) {
          // Cozy Village Cottage Zone
          if (vibrant) { zr = 225 + mott * 9 + grain * 4; zg = 217 + mott * 8 + grain * 3; zb = 173 + mott * 7; }
          else { zr = 239 + mott * 4; zg = 231 + mott * 4; zb = 211 + mott * 4; }
          if (rawType[gi] === 2) { zr += vibrant ? 8 : 4; zg += vibrant ? 7 : 3; zb += vibrant ? 5 : 3; }
        } else {
          // Pastoral Meadow & Garden Zone
          if (vibrant) { zr = 197 + mott * 11 + grain * 3; zg = 217 + mott * 11 + grain * 3; zb = 146 + mott * 8; }
          else { zr = 232 + mott * 5; zg = 233 + mott * 5; zb = 209 + mott * 4; }
          if (rawType[gi] === 2) { zr += vibrant ? 7 : 3; zg += vibrant ? 6 : 3; zb += vibrant ? 4 : 2; }
        }

        // Wet-on-dry watercolor border pooling along zone edges
        if (z >= 20 && ((dr > 0 && dr <= 2.5) || zoneEdge[gi])) {
          const wEdge = vibrant ? 0.17 : 0.11;
          zr = zr * (1 - wEdge) + 96 * wEdge;
          zg = zg * (1 - wEdge) + 120 * wEdge;
          zb = zb * (1 - wEdge) + 78 * wEdge;
        }

        let r = zr, gr = zg, b = zb;

        if (!inWatermark) {
          // Sub-pixel smooth Water blend
          if (sb > sr + 16 && sb > 150) {
            const wAmt = Math.min(1, (sb - sr - 12) / 48);
            const rip = Math.sin((rx + ry * 0.65) * 0.24) * (vibrant ? 10 : 5);
            const wr = (vibrant ? 104 : 184) + rip;
            const wg = (vibrant ? 185 : 213) + rip;
            const wb = (vibrant ? 215 : 225) + rip * 0.7;
            r = r * (1 - wAmt) + wr * wAmt;
            gr = gr * (1 - wAmt) + wg * wAmt;
            b = b * (1 - wAmt) + wb * wAmt;
          } else if (sr > 165 && (sr - sb) > 36 && sg < 215) {
            // Sub-pixel smooth Major Road blend (warm sunlit sandstone road + soft sepia edge!)
            const roadAmt = Math.min(1, (sr - sb - 32) / 42);
            const lum = (sr * 0.35 + sg * 0.5 + sb * 0.15);
            const borderT = Math.max(0, Math.min(1, (192 - lum) / 48)) * 0.62;
            const fillR = vibrant ? 247 : 248;
            const fillG = vibrant ? 233 : 241;
            const fillB = vibrant ? 198 : 224;
            const edgeR = vibrant ? 156 : 186;
            const edgeG = vibrant ? 124 : 168;
            const edgeB = vibrant ? 84  : 140;
            const rr = fillR * (1 - borderT) + edgeR * borderT + mott * 3;
            const rg = fillG * (1 - borderT) + edgeG * borderT + mott * 2;
            const rb = fillB * (1 - borderT) + edgeB * borderT + mott * 2;
            r = r * (1 - roadAmt) + rr * roadAmt;
            gr = gr * (1 - roadAmt) + rg * roadAmt;
            b = b * (1 - roadAmt) + rb * roadAmt;
          } else if (nearWalk[gi] && sr > 226 && sg > 218 && sb > 198) {
            // Walked Local Footpath (smooth ivory earthen lane)
            const laneAmt = Math.min(1, (sb - 196) / 36);
            const lr = vibrant ? 248 : 247;
            const lg = vibrant ? 236 : 241;
            const lb = vibrant ? 206 : 226;
            r = r * (1 - laneAmt) + lr * laneAmt;
            gr = gr * (1 - laneAmt) + lg * laneAmt;
            b = b * (1 - laneAmt) + lb * laneAmt;
          }
        }

        out[hi]     = Math.max(0, Math.min(255, r | 0));
        out[hi + 1] = Math.max(0, Math.min(255, gr | 0));
        out[hi + 2] = Math.max(0, Math.min(255, b | 0));
        out[hi + 3] = 255;
      }
    }
    g.putImageData(imgData, 0, 0);

    // Blend genuine cold-press watercolor paper & wet botanical wash texture!
    if (paperWashImg && paperWashImg.complete && paperWashImg.naturalWidth) {
      g.save();
      g.globalAlpha = vibrant ? 0.24 : 0.30;
      g.globalCompositeOperation = 'multiply';
      const pat = g.createPattern(paperWashImg, 'repeat');
      if (pat) {
        g.fillStyle = pat;
        g.fillRect(0, 0, RW, RH);
      }
      g.restore();
    }
    return c;
  }

  const sketchCanvas = renderHiBaseLayer(false);
  const vibrantCanvas = renderHiBaseLayer(true);
  const cottageWindows = []; // {lonLat} for night lantern glow!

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

  // Deterministically populate hand-painted Fairy-Tale Scenery strictly inside safe Zone Interiors!
  function populateScenery(targetCanvas, vibrant, collectLights) {
    const ctx = targetCanvas.getContext('2d');
    ctx.save();
    ctx.scale(scaleR, scaleR);

    // A. Soft Rolling Hillside Contour Brushstrokes in Forest Zones
    for (let y = 20; y < GH - 30; y += 26) {
      for (let x = 22; x < GW - 22; x += 34) {
        const idx = y * GW + x;
        if (zone[idx] !== 20 || distRoad[idx] < 30) continue;
        ctx.strokeStyle = vibrant ? 'rgba(92, 138, 76, 0.28)' : 'rgba(148, 166, 134, 0.20)';
        ctx.lineWidth = 1.4;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(x - 11, y + 3);
        ctx.quadraticCurveTo(x, y - 4, x + 11, y + 3);
        ctx.stroke();
      }
    }

    // B. Storybook Hedgerow & Low Mossy Stone-Wall Beads along Zone Borders
    for (let y = 8; y < GH - 26; y += 6) {
      for (let x = 8; x < GW - 8; x += 6) {
        const jx = x + ((y * 17) % 5) - 2;
        const jy = y + ((x * 13) % 5) - 2;
        if (jx < 4 || jx >= GW - 4 || jy < 4 || jy >= GH - 26) continue;
        const idx = jy * GW + jx;
        const z = zone[idx];
        const dr = distRoad[idx] / 3.0;
        if (z >= 20 && dr >= 2.2 && dr <= 3.7 && ((jx + jy) % 2 === 0)) {
          if (z === 23) {
            // Wooden post / neat hedge around School Meadow
            ctx.fillStyle = vibrant ? 'rgba(112, 154, 84, 0.68)' : 'rgba(154, 170, 138, 0.34)';
            ctx.beginPath();
            ctx.arc(jx, jy, 1.9, 0, Math.PI * 2);
            ctx.fill();
          } else if (z === 21 || z === 22) {
            ctx.fillStyle = vibrant ? 'rgba(118, 156, 88, 0.56)' : 'rgba(158, 172, 140, 0.30)';
            ctx.beginPath();
            ctx.arc(jx, jy, 1.8, 0, Math.PI * 2);
            ctx.fill();
          } else if (z === 20) {
            ctx.fillStyle = vibrant ? 'rgba(84, 130, 72, 0.52)' : 'rgba(146, 164, 132, 0.26)';
            ctx.beginPath();
            ctx.arc(jx, jy, 2.2, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    }

    // C. Collect Interior Scenery Items (Forests denser at cell=16, Villages/Meadows at cell=19)
    const items = [];
    const step = 17;
    for (let gy = 12; gy < GH - 28; gy += step) {
      for (let gx = 12; gx < GW - 12; gx += step) {
        const seed = Math.abs((gx * 73856093) ^ (gy * 19349663));
        const ox = ((seed & 255) / 255 - 0.5) * 10.5;
        const oy = (((seed >> 8) & 255) / 255 - 0.5) * 10.5;
        const x = Math.round(gx + ox);
        const y = Math.round(gy + oy);
        if (x < 10 || x >= GW - 10 || y < 10 || y >= GH - 28) continue;
        const idx = y * GW + x;
        const z = zone[idx];
        const dr = distRoad[idx] / 3.0;
        if (dr < 7.2) continue;

        if (zone[(y - 4) * GW + x] !== z || zone[(y + 4) * GW + x] !== z ||
            zone[y * GW + (x - 4)] !== z || zone[y * GW + (x + 4)] !== z) continue;

        items.push({x, y, z, dr, seed});
      }
    }
    items.sort((a, b) => a.y - b.y);

    const roofColors = ['#cd6a46', '#678296', '#bf884e', '#c97b58', '#6f8e6c'];
    for (const it of items) {
      const {x, y, z, dr, seed} = it;
      if (z === 20) {
        const s = 0.86 + (seed % 5) * 0.11;
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(s, s);
        if (vibrant) {
          ctx.fillStyle = 'rgba(48, 78, 42, 0.21)';
          ctx.beginPath();
          ctx.ellipse(1.4, 3.8, 7.6, 3.0, 0, 0, Math.PI * 2);
          ctx.fill();

          if (seed % 3 === 0) {
            // Layered Storybook Pine
            ctx.fillStyle = '#6c4b2f';
            ctx.fillRect(-1.1, 0, 2.2, 4.2);
            const tiers = [[0, -1.8, 6.8, '#477949'], [0, -6.0, 5.4, '#5c9154'], [0, -9.6, 3.8, '#80b66a']];
            for (const [tx, ty, tw, col] of tiers) {
              ctx.fillStyle = col;
              ctx.strokeStyle = 'rgba(40, 66, 36, 0.44)';
              ctx.lineWidth = 0.75;
              ctx.beginPath();
              ctx.moveTo(tx - tw, ty + 3.5);
              ctx.quadraticCurveTo(tx, ty - 4.2, tx + tw, ty + 3.5);
              ctx.closePath();
              ctx.fill();
              ctx.stroke();
            }
          } else {
            // Sunlit Watercolor Oak / Broadleaf Cluster
            ctx.fillStyle = '#6e4e32';
            ctx.fillRect(-1.0, -1, 2.0, 4.5);
            const puffs = [
              [-3.5, -2.4, 4.5, '#51834d'],
              [ 3.3, -2.1, 4.2, '#649657'],
              [ 0.0, -5.2, 5.1, '#84b76b'],
              [ 1.3, -6.3, 3.1, '#b2d789']
            ];
            for (const [px, py, pr, col] of puffs) {
              ctx.fillStyle = col;
              ctx.strokeStyle = 'rgba(44, 70, 40, 0.36)';
              ctx.lineWidth = 0.7;
              ctx.beginPath();
              ctx.arc(px, py, pr, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
            }
          }
        } else {
          // Outer Zone: Distinct Sepia-Sage Storybook Sketch Pines & Oaks
          if (seed % 3 === 0) {
            ctx.fillStyle = 'rgba(136, 164, 124, 0.52)';
            ctx.strokeStyle = 'rgba(96, 118, 86, 0.48)';
            ctx.lineWidth = 0.75;
            ctx.beginPath();
            ctx.moveTo(-5.2, 2.0); ctx.quadraticCurveTo(0, -4.5, 5.2, 2.0); ctx.closePath();
            ctx.fill(); ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(-3.8, -2.0); ctx.quadraticCurveTo(0, -8.2, 3.8, -2.0); ctx.closePath();
            ctx.fill(); ctx.stroke();
          } else {
            ctx.fillStyle = 'rgba(146, 172, 134, 0.50)';
            ctx.strokeStyle = 'rgba(102, 122, 92, 0.46)';
            ctx.lineWidth = 0.75;
            ctx.beginPath();
            ctx.arc(-2.5, -2.0, 3.8, 0, Math.PI * 2);
            ctx.arc(2.5, -1.8, 3.6, 0, Math.PI * 2);
            ctx.arc(0, -4.6, 4.3, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          }
        }
        ctx.restore();
      } else if (z === 21) {
        // Airy Pastoral Village: ~52% of slots are cottages, remaining slots become garden orchards/hedges!
        if (dr < 9.2) continue;
        if ((seed % 9) >= 5) {
          // Small pastoral garden tree / flower bush between cottages for breathing room
          ctx.save();
          ctx.translate(x, y);
          ctx.fillStyle = vibrant ? 'rgba(124, 170, 98, 0.78)' : 'rgba(158, 178, 142, 0.36)';
          ctx.strokeStyle = vibrant ? 'rgba(64, 96, 52, 0.42)' : 'rgba(122, 140, 108, 0.30)';
          ctx.lineWidth = 0.65;
          ctx.beginPath();
          ctx.arc(-1.4, -1.4, 2.7, 0, Math.PI * 2);
          ctx.arc(1.6, -1.0, 2.3, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.restore();
          continue;
        }
        const s = 0.84 + (seed % 4) * 0.07;
        const roofCol = roofColors[seed % roofColors.length];
        if (collectLights) cottageWindows.push(gxGyToLonLat(x, y));

        ctx.save();
        ctx.translate(x, y);
        ctx.scale(s, s);
        if (vibrant) {
          // Cozy clover garden patch
          ctx.fillStyle = 'rgba(154, 192, 116, 0.50)';
          ctx.beginPath();
          ctx.ellipse(0, 2.2, 9.6, 4.5, 0, 0, Math.PI * 2);
          ctx.fill();

          // Ground shadow
          ctx.fillStyle = 'rgba(64, 52, 36, 0.18)';
          ctx.beginPath();
          ctx.ellipse(1.2, 2.8, 6.8, 2.5, 0, 0, Math.PI * 2);
          ctx.fill();

          // Tiny chimney on half the cottages
          if (seed % 2 === 0) {
            ctx.fillStyle = '#9c775c';
            ctx.fillRect(2.2, -8.5, 2.0, 4.2);
          }

          // Warm cream plaster cottage body
          ctx.fillStyle = '#fbf1da';
          ctx.strokeStyle = '#6b523b';
          ctx.lineWidth = 0.85;
          ctx.beginPath();
          ctx.roundRect(-5.2, -4.2, 10.4, 6.6, 1.2);
          ctx.fill();
          ctx.stroke();

          // Pitched fairy-tale roof
          ctx.fillStyle = roofCol;
          ctx.beginPath();
          ctx.moveTo(-6.6, -3.6);
          ctx.lineTo(0, -9.2);
          ctx.lineTo(6.6, -3.6);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();

          // Warm windows & tiny wooden door
          ctx.fillStyle = '#f4cf76';
          ctx.fillRect(-3.3, -2.2, 2.0, 2.0);
          ctx.fillRect(1.3, -2.2, 2.0, 2.0);
          ctx.fillStyle = '#825534';
          ctx.fillRect(-0.8, -0.8, 1.6, 3.1);

          // Yard tree beside cottage
          const tx = (seed % 2 === 0) ? 7.2 : -7.2;
          ctx.fillStyle = '#74a761';
          ctx.strokeStyle = 'rgba(50, 76, 44, 0.42)';
          ctx.lineWidth = 0.65;
          ctx.beginPath();
          ctx.arc(tx, -2.2, 3.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        } else {
          // Outer Zone: Serene Ink-Wash Cottage Silhouette
          ctx.fillStyle = 'rgba(247, 240, 225, 0.62)';
          ctx.strokeStyle = 'rgba(148, 132, 108, 0.38)';
          ctx.lineWidth = 0.7;
          ctx.beginPath();
          ctx.roundRect(-4.6, -3.8, 9.2, 5.8, 1);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = 'rgba(198, 178, 150, 0.44)';
          ctx.beginPath();
          ctx.moveTo(-5.8, -3.3);
          ctx.lineTo(0, -7.9);
          ctx.lineTo(5.8, -3.3);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        }
        ctx.restore();
      } else if (z === 22) {
        // Pastoral Meadow: Clover Grass Tufts, Wildflowers & Occasional Orchard Tree
        ctx.save();
        ctx.translate(x, y);
        if (seed % 5 === 0) {
          ctx.fillStyle = vibrant ? '#78aa62' : 'rgba(156, 176, 140, 0.32)';
          ctx.strokeStyle = vibrant ? 'rgba(50, 78, 44, 0.4)' : 'rgba(118, 136, 106, 0.28)';
          ctx.lineWidth = 0.7;
          ctx.beginPath();
          ctx.arc(0, -2.5, 3.8, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        } else if (seed % 2 === 0) {
          ctx.strokeStyle = vibrant ? 'rgba(96, 142, 72, 0.62)' : 'rgba(150, 166, 130, 0.32)';
          ctx.lineWidth = 0.85;
          ctx.beginPath();
          ctx.moveTo(-2, 1); ctx.lineTo(-3, -2);
          ctx.moveTo(0, 1); ctx.lineTo(0.4, -2.5);
          ctx.moveTo(2, 1); ctx.lineTo(3, -1.8);
          ctx.stroke();
          if (vibrant) {
            ctx.fillStyle = (seed % 4 === 0) ? '#fff6d1' : '#f4bac6';
            ctx.beginPath();
            ctx.arc(-1.6, -2.3, 1.3, 0, Math.PI * 2);
            ctx.arc(2.2, -1.7, 1.1, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.restore();
      } else if (z === 23) {
        // School / Lawn Plaza: Shade Trees & Flower Ring
        if (seed % 3 === 0) {
          ctx.save();
          ctx.translate(x, y);
          ctx.fillStyle = vibrant ? '#82b66a' : 'rgba(158, 180, 142, 0.32)';
          ctx.strokeStyle = vibrant ? 'rgba(54, 84, 46, 0.40)' : 'rgba(120, 140, 108, 0.28)';
          ctx.lineWidth = 0.7;
          ctx.beginPath();
          ctx.arc(0, -2.4, 3.6, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.restore();
        }
      }
    }

    // D. Preserve clean subtle Google attribution in bottom-left corner
    ctx.font = '600 11px system-ui, sans-serif';
    ctx.fillStyle = vibrant ? 'rgba(72, 68, 56, 0.55)' : 'rgba(92, 86, 72, 0.50)';
    ctx.fillText('Google', 10, GH - 9);

    ctx.restore();
  }

  populateScenery(sketchCanvas, false, false);
  populateScenery(vibrantCanvas, true, true);

  // Automatic collision-free Storybook District Ribbons (#2 동화풍 구역 표식)
  function findBestZoneAnchor(targetZone, xMinF, xMaxF, yMinF, yMaxF) {
    let bestX = -1, bestY = -1, bestScore = -1;
    const x0 = Math.floor(GW * xMinF), x1 = Math.floor(GW * xMaxF);
    const y0 = Math.floor(GH * yMinF), y1 = Math.floor(GH * yMaxF);
    for (let y = y0; y <= y1; y += 10) {
      for (let x = x0; x <= x1; x += 10) {
        const idx = y * GW + x;
        if (zone[idx] !== targetZone) continue;
        const dr = distRoad[idx];
        if (dr < 36) continue;
        if (nearWalkLabelAvoid[idx]) continue;
        let same = 0;
        for (let dy = -18; dy <= 18; dy += 9) {
          for (let dx = -18; dx <= 18; dx += 9) {
            const nx = Math.min(GW - 1, Math.max(0, x + dx));
            const ny = Math.min(GH - 1, Math.max(0, y + dy));
            if (zone[ny * GW + nx] === targetZone) same++;
          }
        }
        const score = same * 12 + Math.min(90, dr);
        if (score > bestScore) {
          bestScore = score;
          bestX = x;
          bestY = y;
        }
      }
    }
    return bestX >= 0 ? gxGyToLonLat(bestX, bestY) : null;
  }

  const zoneLabels = [];
  // Keep yMinF >= 0.24 and yMaxF <= 0.80 so ribbons sit squarely inside the fitted route viewport!
  const forestPt = findBestZoneAnchor(20, 0.08, 0.28, 0.24, 0.44) || findBestZoneAnchor(20, 0.56, 0.72, 0.22, 0.38);
  if (forestPt) zoneLabels.push({lonLat: forestPt, text: '솔바람 숲언덕', kind: 'forest'});

  const villagePt = findBestZoneAnchor(21, 0.30, 0.54, 0.22, 0.39);
  if (villagePt) zoneLabels.push({lonLat: villagePt, text: '오솔길 지붕마을', kind: 'village'});

  const schoolPt = findBestZoneAnchor(23, 0.64, 0.84, 0.22, 0.40);
  if (schoolPt) zoneLabels.push({lonLat: schoolPt, text: '배움터 잔디뜰', kind: 'school'});

  const meadowPt = findBestZoneAnchor(22, 0.22, 0.68, 0.62, 0.79) || findBestZoneAnchor(21, 0.24, 0.66, 0.64, 0.79);
  if (meadowPt) zoneLabels.push({lonLat: meadowPt, text: '들꽃 정원마을', kind: 'meadow'});

  return {sketchCanvas, vibrantCanvas, zoneLabels, cottageWindows};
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

  const R = 148;
  const SIZE = R * 2 + 4;
  const globeCanvas = document.createElement('canvas');
  globeCanvas.width = SIZE;
  globeCanvas.height = SIZE;
  const globeCtx = globeCanvas.getContext('2d');
  const globeImgData = globeCtx.createImageData(SIZE, SIZE);
  const outBuf = new Uint32Array(globeImgData.data.buffer);

  const diskIdx = [], diskXs = [], diskYs = [], diskZs = [], diskEdge = [];
  const half = SIZE / 2;
  for (let py = 0; py < SIZE; py++) {
    const dy = (py + 0.5 - half) / R;
    for (let px = 0; px < SIZE; px++) {
      const dx = (px + 0.5 - half) / R;
      const r2 = dx * dx + dy * dy;
      if (r2 > 1.0) continue;
      const r = Math.sqrt(r2);
      const edge = r > 0.975 ? Math.max(0, (1.0 - r) / 0.025) : 1.0;
      diskIdx.push(py * SIZE + px);
      diskXs.push(dx);
      diskYs.push(-dy);
      diskZs.push(Math.sqrt(Math.max(0, 1.0 - r2)));
      diskEdge.push(edge);
    }
  }

  const paperTile = document.createElement('canvas');
  paperTile.width = 96;
  paperTile.height = 96;
  const pctx = paperTile.getContext('2d');
  for (let i = 0; i < 520; i++) {
    const x = (i * 53) % 96;
    const y = (i * 31 + 17) % 96;
    pctx.fillStyle = i % 2 ? 'rgba(118,96,64,0.048)' : 'rgba(255,250,235,0.06)';
    pctx.fillRect(x, y, (i % 3) + 1, 1);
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
    const invPi = 1 / Math.PI;
    const wMask = worldW - 1;
    const hMax = worldH - 1;
    const n = diskIdx.length;

    for (let i = 0; i < n; i++) {
      const xs = diskXs[i], ys = diskYs[i], zs = diskZs[i];
      const X = xs * Rx + ys * Ux + zs * Fx;
      const Y = ys * Uy + zs * Fy;
      const Z = xs * Rz + ys * Uz + zs * Fz;

      let u = Math.atan2(X, Z) * invTwoPi + 0.5;
      if (u < 0) u += 1; else if (u >= 1) u -= 1;
      const clampedY = Y < -1 ? -1 : Y > 1 ? 1 : Y;
      const v = 0.5 - Math.asin(clampedY) * invPi;

      const tx = ((u * worldW) | 0) & wMask;
      const ty = Math.min(hMax, Math.max(0, (v * worldH) | 0));
      const abgr = worldPixels[ty * worldW + tx];

      let r = abgr & 255;
      let g = (abgr >> 8) & 255;
      let b = (abgr >> 16) & 255;

      const wisp = Math.sin((u + cloudShift) * 25.1 + Math.sin(v * 14.0) * 1.4) *
                   Math.cos((v - cloudShift * 0.3) * 18.8 + u * 9.4);
      if (wisp > 0.52) {
        const cw = Math.min(0.46, (wisp - 0.52) * 0.95);
        r = r + (252 - r) * cw;
        g = g + (250 - g) * cw;
        b = b + (244 - b) * cw;
      }

      const sun = xs * 0.40 + ys * 0.28 + zs * 0.87;
      const shade = 0.44 + 0.62 * (sun > 0 ? sun : 0);
      r = Math.min(255, r * shade * 1.03);
      g = Math.min(255, g * shade * 1.01);
      b = Math.min(255, b * (shade * 0.95 + 0.08));

      const rim = Math.pow(1 - zs, 2.7);
      r = r + (192 - r) * rim * 0.62;
      g = g + (224 - g) * rim * 0.68;
      b = b + (248 - b) * rim * 0.74;

      const alpha = (diskEdge[i] * 255) | 0;
      outBuf[diskIdx[i]] = (alpha << 24) | ((b | 0) << 16) | ((g | 0) << 8) | (r | 0);
    }
    globeCtx.putImageData(globeImgData, 0, 0);
    return {canvas: globeCanvas, radius: R, size: SIZE};
  }

  return {
    get peninsulaImg() { return peninsulaImg.complete && peninsulaImg.naturalWidth ? peninsulaImg : null; },
    get aerialImg() { return aerialImg.complete && aerialImg.naturalWidth ? aerialImg : null; },
    getGoogleTile,
    paperTile,
    renderGlobe,
    onReady(fn) { listeners.add(fn); return () => listeners.delete(fn); }
  };
})();

class TrekkingMap {
  constructor(canvas, caption, badge) {
    this.canvas = canvas;
    this.caption = caption;
    this.badge = badge || null;
    this.ctx = canvas.getContext('2d');
    this.route = [];
    this.lines = [];
    this.recordMeta = null;
    this.showStamps = true;
    this.pointers = new Map();
    this.zoom = 1;
    this.offset = [0, 0];
    this.routeProgress = 1;
    this.introRaf = 0;
    this.ambientRaf = 0;
    this.lastAmbientMs = 0;
    this.introState = null;
    this.autoFitPending = false;
    this.unsubAssets = STORYBOOK_ASSETS.onReady(() => this.draw());
    this.observer = new ResizeObserver(() => this.draw());
    this.observer.observe(canvas);
    this.sceneObserver = new MutationObserver(() => this.draw());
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
      this.draw();
    });
    for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      canvas.addEventListener(event, e => this.pointers.delete(e.pointerId));
    }
    this.startAmbient();
  }

  startAmbient() {
    if (this.ambientRaf || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const loop = now => {
      if (!this.canvas.isConnected) { this.ambientRaf = 0; return; }
      if (!this.introState && now - this.lastAmbientMs >= 38) {
        this.lastAmbientMs = now;
        this.draw();
      }
      this.ambientRaf = requestAnimationFrame(loop);
    };
    this.ambientRaf = requestAnimationFrame(loop);
  }

  // Returns true if '일상 산책' is chosen OR if a recorded walk (e.g. from v0.1.0) is > 9km away from the selected national park
  isVillageMode() {
    if (!this.mountain) return false;
    if (this.mountain.kind === 'village') return true;
    if (this.route.length >= 2) {
      const ext = this.extent(this.route);
      const rLon = (ext[0] + ext[2]) / 2;
      const rLat = (ext[1] + ext[3]) / 2;
      const d = Math.hypot(rLon - this.mountain.center[0], rLat - this.mountain.center[1]);
      if (d > 0.08) return true;
    }
    return false;
  }

  computeTileSpec() {
    if (this.route.length >= 2) {
      const [xmin, ymin, xmax, ymax] = this.extent(this.route);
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
    const [lon, lat] = this.mountain?.center || mountains[0].center;
    return {lat, lon, zoom: 16};
  }

  currentPeninsulaFocus() {
    if (this.route.length >= 2) {
      const [xmin, ymin, xmax, ymax] = this.extent(this.route);
      const lon = (xmin + xmax) / 2, lat = (ymin + ymax) / 2;
      const fx = Math.max(0.28, Math.min(0.72, 0.46 + (lon - 126.98) * 0.068));
      const fy = Math.max(0.18, Math.min(0.80, 0.22 + (37.66 - lat) * 0.182));
      return [fx, fy];
    }
    return this.mountain?.pen || [0.47, 0.25];
  }

  async select(mountain) {
    if (this.mountain === mountain) return;
    this.mountain = mountain;
    this.lines = [];
    this.bounds = null;
    this.fit();
    if (mountain.kind === 'village') {
      this.caption.textContent = 'Google Maps API (©2026 TMap) · 구역별 동화 풍경 & 발걸음 수채화 번짐';
      this.draw();
      return;
    }
    this.caption.textContent = '등산로를 불러오는 중';
    try {
      const response = await fetch(mountain.file + '.json');
      if (!response.ok) throw new Error('trail data missing');
      const data = await response.json();
      if (this.mountain !== mountain || !this.canvas.isConnected) return;
      this.lines = data.lines;
      this.bounds = this.autoFitPending && this.route.length ? this.extent(this.route) : null;
      this.caption.textContent = data.source;
      this.draw();
    } catch {
      if (this.mountain !== mountain) return;
      this.caption.textContent = '기본 등산로 데이터 없음 · GPS 경로 표시 가능';
      this.draw();
    }
  }

  dispose() {
    this.stopIntro(false);
    if (this.ambientRaf) cancelAnimationFrame(this.ambientRaf);
    this.ambientRaf = 0;
    this.sceneObserver?.disconnect();
    this.unsubAssets?.();
    this.observer.disconnect();
  }

  setRoute(route, autoFit = false, meta = null) {
    this.route = route;
    if (meta) this.recordMeta = meta;
    if (autoFit) this.autoFitPending = true;
    if (this.autoFitPending && route.length) {
      this.bounds = this.extent(route);
    } else if (!this.lines.length && this.zoom === 1 && this.offset.every(x => x === 0)) {
      this.bounds = null;
    }
    this.draw();
  }

  fitRoute() {
    this.stopIntro(false);
    this.routeProgress = 1;
    if (!this.route.length) return;
    this.bounds = this.extent(this.route);
    this.zoom = 1;
    this.offset = [0, 0];
    this.draw();
  }

  fit() {
    this.stopIntro(false);
    this.routeProgress = 1;
    this.autoFitPending = false;
    this.bounds = null;
    this.zoom = 1;
    this.offset = [0, 0];
    this.draw();
  }

  playIntro(force = false) {
    if (!force && matchMedia('(prefers-reduced-motion: reduce)').matches) {
      if (this.route.length) this.bounds = this.extent(this.route);
      this.routeProgress = 1;
      this.draw();
      return;
    }
    this.stopIntro(false);
    if (this.route.length) this.bounds = this.extent(this.route);
    this.zoom = 1;
    this.offset = [0, 0];
    this.routeProgress = 0;
    const start = performance.now();
    const duration = 6500;
    const stars = Array.from({length: 44}, (_, i) => ({
      x: ((i * 73 + 19) % 100) / 100,
      y: ((i * 41 + 7) % 100) / 100,
      r: (i % 5 === 0) ? 2.1 : 1.1 + (i % 3) * 0.35,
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
        this.badge.textContent = sec < 1.40
          ? '우주 궤도에서 한반도를 찾는 중 · 터치하면 바로 도착'
          : sec < 2.65
            ? '한반도 상공으로 내려가는 중 · 터치하면 바로 도착'
            : sec < 3.90
              ? '구름 아래 동화 마을로 활공 중 · 터치하면 바로 도착'
              : sec < 5.75
                ? '일정한 발걸음으로 동화 마을 색채를 피워내는 중'
                : '오늘의 산책 그림일기 완성';
      }
      if (elapsed >= duration) {
        this.stopIntro(true);
        return;
      }
      this.draw();
      this.introRaf = requestAnimationFrame(tick);
    };
    this.draw();
    this.introRaf = requestAnimationFrame(tick);
  }

  stopIntro(redraw = true) {
    if (this.introRaf) cancelAnimationFrame(this.introRaf);
    this.introRaf = 0;
    this.introState = null;
    this.routeProgress = 1;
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
    this.draw();
  }

  extent(points) {
    const [lon, lat] = this.mountain ? this.mountain.center : mountains[0].center;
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
    const totalMeters = this.recordMeta?.meters || 0;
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
      anchors.push({
        kind: 'turn',
        pt: projected[bestTurnIdx],
        progress: tFrac,
        title: (village ? '모퉁이 전환 · ' : '갈림길 전환 · ') + kmStr,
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

  drawPopupMiniature(ctx, w, h, anchor, curProgress, placedBoxes, tSec, isNight) {
    if (curProgress < anchor.progress) return;
    const rawAge = this.introState ? (curProgress - anchor.progress) / 0.14 : 1;
    const scale = this.introState ? popSpring(Math.min(1, rawAge)) : 1;
    const alpha = Math.min(1, rawAge * 2.2 + (this.introState ? 0 : 1));
    const [x, y] = anchor.pt;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(x, y);
    ctx.scale(scale, scale);

    ctx.fillStyle = 'rgba(38, 48, 36, 0.24)';
    ctx.beginPath();
    ctx.ellipse(1, 3, 14, 5.2, 0, 0, Math.PI * 2);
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
      const sway = Math.sin(tSec * 1.9) * 1.4;
      ctx.fillStyle = '#7ea865';
      ctx.beginPath();
      ctx.ellipse(0, 1, 14, 5, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = '#68482e';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(-5, 1); ctx.lineTo(-5 + sway * 0.4, -11);
      ctx.moveTo(4, 1); ctx.lineTo(4 + sway * 0.4, -13);
      ctx.stroke();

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
    } else if (anchor.kind === 'turn') {
      ctx.fillStyle = '#fbf1da';
      ctx.strokeStyle = '#6c523b';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.roundRect(-12, -14, 20, 15, 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#c85c37';
      ctx.beginPath();
      ctx.moveTo(-14.5, -13);
      ctx.lineTo(-2, -23);
      ctx.lineTo(10.5, -13);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#fff9eb';
      ctx.beginPath();
      ctx.arc(-2, -17, 2.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = isNight ? '#ffe07d' : '#9ec6d8';
      ctx.fillRect(-8.5, -9.5, 4.2, 4.5);
      ctx.fillRect(0.5, -9.5, 4.2, 4.5);

      ctx.strokeStyle = '#5a3d24';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(12, 2); ctx.lineTo(12, -12);
      ctx.stroke();
      ctx.fillStyle = '#f2ce78';
      ctx.strokeStyle = '#5a3d24';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(8, -12); ctx.lineTo(17, -12); ctx.lineTo(19.5, -9.5); ctx.lineTo(17, -7); ctx.lineTo(8, -7);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else if (anchor.kind === 'end') {
      for (let k = 0; k < 3; k++) {
        const phase = (tSec * 0.48 + k / 3) % 1;
        const sx = 7 + Math.sin(phase * 5 + k) * 3.5 + phase * 4;
        const sy = -22 - phase * 16;
        const sr = 2.4 + phase * 3.8;
        ctx.fillStyle = 'rgba(255, 252, 244, ' + ((1 - phase) * 0.72).toFixed(3) + ')';
        ctx.beginPath();
        ctx.arc(sx, sy, sr, 0, Math.PI * 2);
        ctx.fill();
      }

      const pulse = 0.85 + 0.15 * Math.sin(tSec * 3.2);
      const aura = ctx.createRadialGradient(0, -9, 3, 0, -9, isNight ? 28 : 20);
      aura.addColorStop(0, 'rgba(255, 220, 115, ' + ((isNight ? 0.72 : 0.42) * pulse).toFixed(3) + ')');
      aura.addColorStop(1, 'rgba(255, 220, 115, 0)');
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(0, -9, isNight ? 28 : 20, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#8d6b56';
      ctx.strokeStyle = '#4e392b';
      ctx.lineWidth = 1.2;
      ctx.fillRect(4.5, -22, 4.5, 9);
      ctx.strokeRect(4.5, -22, 4.5, 9);

      ctx.fillStyle = '#f8eed6';
      ctx.strokeStyle = '#5a4330';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.roundRect(-12, -14, 24, 15, 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#556978';
      ctx.beginPath();
      ctx.moveTo(-15, -13);
      ctx.lineTo(0, -24);
      ctx.lineTo(15, -13);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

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
    placedBoxes.push({x: bx, y: by, w: pillW, h: pillH});

    ctx.strokeStyle = isNight ? 'rgba(255, 238, 190, 0.55)' : 'rgba(104, 86, 60, 0.55)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x, y - 8);
    ctx.lineTo(bx + pillW / 2, by + pillH / 2);
    ctx.stroke();

    ctx.shadowColor = 'rgba(20, 30, 22, 0.26)';
    ctx.shadowBlur = 6;
    ctx.shadowOffsetY = 2;
    ctx.fillStyle = isNight ? 'rgba(34, 44, 66, 0.92)' : 'rgba(255, 251, 240, 0.95)';
    ctx.strokeStyle = anchor.kind === 'turn' ? '#d48846' : anchor.kind === 'end' ? '#d96b38' : '#7fa374';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.roundRect(bx, by, pillW, pillH, 10.5);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.stroke();

    ctx.fillStyle = isNight ? '#fff7e0' : '#243a2c';
    ctx.textBaseline = 'middle';
    ctx.fillText(anchor.title, bx + padX, by + pillH / 2 + 0.5);
    ctx.textBaseline = 'alphabetic';
    ctx.restore();
  }

  drawTrailWildflowers(ctx, projected, segs, totalPx, curProg, tSec) {
    if (totalPx < 40 || projected.length < 6) return;
    const colors = ['#f7d056', '#e2b6f2', '#fff9e6', '#f49ca8'];
    const count = 18;
    for (let k = 1; k <= count; k++) {
      const p = k / (count + 1);
      if (curProg < p) break;
      const targetD = p * totalPx;
      let idx = 1;
      while (idx < segs.length - 1 && segs[idx] < targetD) idx++;
      const x0 = projected[idx - 1][0], y0 = projected[idx - 1][1];
      const x1 = projected[idx][0], y1 = projected[idx][1];
      const span = Math.max(1, segs[idx] - segs[idx - 1]);
      const frac = (targetD - segs[idx - 1]) / span;
      const px = x0 + (x1 - x0) * frac;
      const py = y0 + (y1 - y0) * frac;
      const dx = x1 - x0, dy = y1 - y0;
      const len = Math.hypot(dx, dy) || 1;
      const side = (k % 2 === 0 ? 1 : -1) * (9.5 + (k % 3) * 2.2);
      const fx = px + (-dy / len) * side;
      const fy = py + (dx / len) * side;

      const rawAge = this.introState ? (curProg - p) / 0.08 : 1;
      const sc = this.introState ? popSpring(Math.min(1, rawAge)) : 1;
      const sway = Math.sin(tSec * 2.4 + k * 1.3) * 1.1;

      ctx.save();
      ctx.translate(fx + sway * 0.4, fy);
      ctx.scale(sc, sc);
      ctx.fillStyle = '#6da356';
      ctx.beginPath();
      ctx.ellipse(-2.2, 1.2, 2.6, 1.2, -0.5, 0, Math.PI * 2);
      ctx.ellipse(2.2, 1.2, 2.6, 1.2, 0.5, 0, Math.PI * 2);
      ctx.fill();

      if (k % 2 === 1 || k % 3 === 0) {
        const col = colors[k % colors.length];
        ctx.fillStyle = col;
        for (let a = 0; a < 5; a++) {
          const ang = (a * Math.PI * 2) / 5 + sway * 0.08;
          ctx.beginPath();
          ctx.arc(Math.cos(ang) * 2.3, -1.8 + Math.sin(ang) * 2.3, 1.45, 0, Math.PI * 2);
          ctx.fill();
        }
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
      for (let m = 0; m < 4; m++) {
        const f = (tSec * 0.095 + m / 4) % 1;
        const [mx, my] = pointAtFrac(f);
        const fade = Math.sin(f * Math.PI);
        const g = ctx.createRadialGradient(mx, my, 0.5, mx, my, 7);
        g.addColorStop(0, 'rgba(255, 248, 196, ' + (0.85 * fade).toFixed(3) + ')');
        g.addColorStop(1, 'rgba(255, 210, 96, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(mx, my, 7, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    if (curProg < 0.35) return;

    if (scene === 'night') {
      for (let i = 0; i < 6; i++) {
        const baseF = 0.15 + 0.72 * ((i * 0.19 + 0.07) % 1);
        if (curProg < baseF) continue;
        const [bx, by] = pointAtFrac(baseF);
        const fx = bx + Math.sin(tSec * 1.4 + i * 2.1) * 22;
        const fy = by - 10 + Math.cos(tSec * 1.8 + i * 1.7) * 16;
        const blink = 0.35 + 0.65 * Math.pow(0.5 + 0.5 * Math.sin(tSec * 3.3 + i * 1.9), 2);
        const halo = ctx.createRadialGradient(fx, fy, 0.5, fx, fy, 11);
        halo.addColorStop(0, 'rgba(255, 246, 170, ' + blink.toFixed(3) + ')');
        halo.addColorStop(0.45, 'rgba(240, 212, 92, ' + (blink * 0.45).toFixed(3) + ')');
        halo.addColorStop(1, 'rgba(240, 212, 92, 0)');
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(fx, fy, 11, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (scene === 'morning') {
      for (let i = 0; i < 3; i++) {
        const f = 0.25 + i * 0.26;
        if (curProg < f) continue;
        const [bx, by] = pointAtFrac(f);
        const ang = tSec * 1.7 + i * 2.2;
        const x = bx + Math.cos(ang) * 20;
        const y = by - 16 + Math.sin(ang * 1.6) * 10;
        const heading = -Math.sin(ang) * 0.35;
        const wing = Math.sin(tSec * 24 + i) * 0.4;

        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(heading);
        ctx.fillStyle = 'rgba(255, 252, 240, 0.85)';
        ctx.strokeStyle = 'rgba(130, 118, 92, 0.6)';
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.ellipse(-1.5, -3.8, 3.2, 2.2 + wing, -0.4, 0, Math.PI * 2);
        ctx.ellipse(2.0, -3.6, 3.0, 2.0 - wing, 0.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#f0ba46';
        ctx.strokeStyle = '#4a3824';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.ellipse(0, 0, 4.6, 3.0, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.strokeStyle = '#4a3824';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(-1.2, -2.6); ctx.lineTo(-1.2, 2.6);
        ctx.moveTo(1.5, -2.5); ctx.lineTo(1.5, 2.5);
        ctx.stroke();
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
        ctx.fill();
        ctx.stroke();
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

  drawZoneRibbons(ctx, w, h, zoneLabels, project, placedBoxes, isNight) {
    if (!zoneLabels || !zoneLabels.length) return;
    ctx.save();
    ctx.font = '600 10.5px "Batang", "Georgia", serif';
    ctx.textBaseline = 'middle';

    for (const zl of zoneLabels) {
      const [zx, zy] = project(zl.lonLat);
      const labelText = '· ' + zl.text + ' ·';
      const tw = ctx.measureText(labelText).width;
      const rw = tw + 16, rh = 18;
      const rx = zx - rw / 2, ry = zy - rh / 2;

      if (rx < 8 || rx + rw > w - 8 || ry < 8 || ry + rh > h - 48) continue;
      if (rx + rw > w - 108 && ry < 46) continue;

      let collides = false;
      for (const b of placedBoxes) {
        if (rx < b.x + b.w + 8 && rx + rw + 8 > b.x && ry < b.y + b.h + 8 && ry + rh + 8 > b.y) {
          collides = true;
          break;
        }
      }
      if (collides) continue;
      placedBoxes.push({x: rx, y: ry, w: rw, h: rh});

      ctx.fillStyle = isNight ? 'rgba(28, 38, 58, 0.72)' : 'rgba(251, 245, 228, 0.78)';
      ctx.strokeStyle = isNight ? 'rgba(196, 184, 146, 0.36)' : 'rgba(136, 118, 84, 0.44)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 2]);
      ctx.beginPath();
      ctx.roundRect(rx, ry, rw, rh, 9);
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = isNight ? 'rgba(244, 234, 204, 0.88)' : 'rgba(74, 68, 48, 0.86)';
      ctx.fillText(labelText, rx + 8, ry + rh / 2 + 0.5);
    }
    ctx.textBaseline = 'alphabetic';
    ctx.restore();
  }

  drawLandedMap(ctx, w, h, extraScale = 1, camPan = null) {
    const tSec = performance.now() / 1000;
    const scene = document.documentElement.dataset.scene || 'forest';
    const isNight = scene === 'night';
    const dpr = Math.min(3, window.devicePixelRatio || 1);

    const bg = ctx.createRadialGradient(w * 0.48, h * 0.42, 20, w * 0.5, h * 0.5, Math.max(w, h) * 0.78);
    bg.addColorStop(0, '#f3e9ce');
    bg.addColorStop(0.7, '#e7dbc0');
    bg.addColorStop(1, '#d8c8a6');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    const villageMode = this.isVillageMode();
    this.bounds ||= this.extent(villageMode ? this.route : (this.lines.length ? this.lines.flat() : this.route));
    const [xmin, ymin, xmax, ymax] = this.bounds;
    const lon = (xmin + xmax) / 2, lat = (ymin + ymax) / 2;
    const panX = this.offset[0] + (camPan ? camPan[0] : 0);
    const panY = this.offset[1] + (camPan ? camPan[1] : 0);

    let project;
    let pixelsPerMeter;
    let activeTile = null;
    let tileSpec = null;

    if (villageMode) {
      tileSpec = this.computeTileSpec();
      const baseZ = tileSpec.zoom;
      const minWx = mercX(xmin, baseZ), maxWx = mercX(xmax, baseZ);
      const minWy = mercY(ymax, baseZ), maxWy = mercY(ymin, baseZ);
      const fitScale = Math.min(
        (w - 72) / Math.max(40, maxWx - minWx),
        (h - 84) / Math.max(40, maxWy - minWy)
      );
      const scale = fitScale * this.zoom * extraScale;
      const centerWx = (minWx + maxWx) / 2;
      const centerWy = (minWy + maxWy) / 2;

      project = ([x, y]) => [
        w / 2 + panX + (mercX(x, baseZ) - centerWx) * scale,
        h / 2 + panY + (mercY(y, baseZ) - centerWy) * scale
      ];
      const metersPerBasePx = (156543.03392 * Math.cos(lat * Math.PI / 180)) / Math.pow(2, baseZ);
      pixelsPerMeter = scale / metersPerBasePx;
      activeTile = STORYBOOK_ASSETS.getGoogleTile(tileSpec.lat, tileSpec.lon, baseZ, this.route);
    } else {
      const stretch = Math.cos(lat * Math.PI / 180);
      const pixelsPerDegree = Math.min(
        (w - 56) / Math.max(.0015, (xmax - xmin) * stretch),
        (h - 64) / Math.max(.0015, ymax - ymin)
      ) * this.zoom * extraScale;
      project = ([x, y]) => [
        w / 2 + panX + (x - lon) * stretch * pixelsPerDegree,
        h / 2 + panY - (y - lat) * pixelsPerDegree
      ];
      pixelsPerMeter = pixelsPerDegree / 111195;
    }

    let projected = [];
    let segs = [0];
    let totalPx = 0;
    const curProg = Math.min(1, this.routeProgress);
    if (this.route.length) {
      projected = this.route.map(pt => [...project(pt), pt[2] !== false]);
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

    const bloomSamples = [];
    const zoomFactor = Math.min(1.55, Math.max(0.75, this.zoom * extraScale));
    const bloomInner = 48 * zoomFactor;
    const bloomOuter = 122 * zoomFactor;
    if (projected.length && curProg > 0.002 && totalPx > 10) {
      const steps = Math.max(4, Math.ceil(22 * curProg));
      for (let k = 0; k <= steps; k++) {
        const f = (k / steps) * curProg;
        const [bx, by] = pointAlongRoute(f);
        const jx = Math.sin(k * 2.7 + 0.5) * 5 * zoomFactor;
        const jy = Math.cos(k * 3.1 + 1.1) * 5 * zoomFactor;
        bloomSamples.push([bx + jx, by + jy]);
      }
    }

    const bloomWeightAt = (sx, sy) => {
      if (!projected.length) return 0.85;
      if (!bloomSamples.length) return 0;
      let minD2 = Infinity;
      for (let i = 0; i < bloomSamples.length; i++) {
        const dx = sx - bloomSamples[i][0], dy = sy - bloomSamples[i][1];
        const d2 = dx * dx + dy * dy;
        if (d2 < minD2) minD2 = d2;
      }
      const d = Math.sqrt(minD2);
      if (d <= bloomInner) return 1;
      if (d >= bloomOuter) return 0;
      const t = (d - bloomInner) / (bloomOuter - bloomInner);
      return 1 - t * t * (3 - 2 * t);
    };

    if (villageMode) {
      const baseZ = tileSpec.zoom;
      const minWx = mercX(xmin, baseZ), maxWx = mercX(xmax, baseZ);
      const minWy = mercY(ymax, baseZ), maxWy = mercY(ymin, baseZ);
      const fitScale = Math.min(
        (w - 72) / Math.max(40, maxWx - minWx),
        (h - 84) / Math.max(40, maxWy - minWy)
      );
      const scale = fitScale * this.zoom * extraScale;
      const centerWx = (minWx + maxWx) / 2;
      const centerWy = (minWy + maxWy) / 2;

      if (activeTile && activeTile.fairy) {
        if (this.caption && this.mountain?.kind !== 'village') {
          this.caption.textContent = 'Google Maps API (©2026 TMap) · 일상 동네 동화 풍경 자동 매핑';
        }
        const tWx = mercX(activeTile.lon, activeTile.zoom);
        const tWy = mercY(activeTile.lat, activeTile.zoom);
        const zFactor = Math.pow(2, baseZ - activeTile.zoom);
        const drawW = activeTile.w * zFactor * scale;
        const drawH = activeTile.h * zFactor * scale;
        const drawCx = w / 2 + panX + (tWx * zFactor - centerWx) * scale;
        const drawCy = h / 2 + panY + (tWy * zFactor - centerWy) * scale;
        const dx0 = drawCx - drawW / 2, dy0 = drawCy - drawH / 2;

        const sceneFilter = isNight
          ? 'saturate(1.08) brightness(0.78) contrast(1.04)'
          : scene === 'morning'
            ? 'saturate(1.08) contrast(1.02)'
            : 'saturate(1.12) contrast(1.03) sepia(0.05)';

        ctx.save();
        ctx.filter = sceneFilter;
        ctx.drawImage(activeTile.fairy.sketchCanvas, dx0, dy0, drawW, drawH);
        ctx.restore();

        if (!projected.length) {
          ctx.save();
          ctx.globalAlpha = 0.88;
          ctx.filter = sceneFilter;
          ctx.drawImage(activeTile.fairy.vibrantCanvas, dx0, dy0, drawW, drawH);
          ctx.restore();
        } else if (bloomSamples.length > 0) {
          this.bloomCompCanvas ||= document.createElement('canvas');
          const bw = Math.round(w * dpr), bh = Math.round(h * dpr);
          if (this.bloomCompCanvas.width !== bw || this.bloomCompCanvas.height !== bh) {
            this.bloomCompCanvas.width = bw;
            this.bloomCompCanvas.height = bh;
          }
          const bctx = this.bloomCompCanvas.getContext('2d');
          bctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          bctx.globalCompositeOperation = 'source-over';
          bctx.filter = 'none';
          bctx.clearRect(0, 0, w, h);

          for (let i = 0; i < bloomSamples.length; i++) {
            const [bx, by] = bloomSamples[i];
            const rg = bctx.createRadialGradient(bx, by, bloomInner * 0.35, bx, by, bloomOuter);
            rg.addColorStop(0.0, 'rgba(255,255,255,1)');
            rg.addColorStop(0.48, 'rgba(255,255,255,0.95)');
            rg.addColorStop(0.78, 'rgba(255,255,255,0.42)');
            rg.addColorStop(1.0, 'rgba(255,255,255,0)');
            bctx.fillStyle = rg;
            bctx.beginPath();
            bctx.arc(bx, by, bloomOuter, 0, Math.PI * 2);
            bctx.fill();
          }

          bctx.globalCompositeOperation = 'source-in';
          bctx.filter = sceneFilter;
          bctx.drawImage(activeTile.fairy.vibrantCanvas, dx0, dy0, drawW, drawH);
          bctx.filter = 'none';
          bctx.globalCompositeOperation = 'source-over';

          ctx.drawImage(this.bloomCompCanvas, 0, 0, w, h);

          if (curProg > 0.01 && curProg < 0.995) {
            const [tx, ty] = pointAlongRoute(curProg);
            ctx.save();
            ctx.strokeStyle = isNight ? 'rgba(255, 224, 130, 0.30)' : 'rgba(136, 178, 108, 0.32)';
            ctx.lineWidth = 1.6;
            ctx.setLineDash([6, 5]);
            ctx.beginPath();
            ctx.arc(tx, ty, bloomInner * (0.85 + 0.15 * Math.sin(tSec * 5)), 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          }
        }
      } else {
        // Offline / loading graceful storybook meadow contour fallback
        for (let ring = 4; ring >= 1; ring--) {
          ctx.save();
          ctx.beginPath();
          ctx.ellipse(w / 2 + panX, h / 2 + panY, ring * 64 * this.zoom * extraScale, ring * 44 * this.zoom * extraScale, -0.15, 0, Math.PI * 2);
          ctx.fillStyle = ring % 2 ? 'rgba(168, 204, 142, 0.26)' : 'rgba(148, 188, 126, 0.20)';
          ctx.strokeStyle = 'rgba(104, 138, 88, 0.28)';
          ctx.lineWidth = 1;
          ctx.setLineDash([6, 5]);
          ctx.fill();
          ctx.stroke();
          ctx.restore();
        }
      }
    } else {
      const [cx, cy] = project(this.mountain.center);
      for (let ring = 4; ring >= 1; ring--) {
        ctx.save();
        ctx.beginPath();
        ctx.ellipse(cx, cy, ring * 58 * this.zoom * extraScale, ring * 42 * this.zoom * extraScale, -0.22, 0, Math.PI * 2);
        ctx.fillStyle = ring % 2 ? 'rgba(154, 194, 134, 0.30)' : 'rgba(132, 176, 114, 0.24)';
        ctx.strokeStyle = 'rgba(96, 132, 84, 0.32)';
        ctx.lineWidth = 1;
        ctx.setLineDash([6, 5]);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }

      ctx.lineJoin = ctx.lineCap = 'round';
      ctx.beginPath();
      for (const line of this.lines) {
        line.forEach((point, i) => i ? ctx.lineTo(...project(point)) : ctx.moveTo(...project(point)));
      }
      ctx.strokeStyle = 'rgba(255, 252, 242, 0.80)';
      ctx.lineWidth = 4.5;
      ctx.stroke();
      ctx.strokeStyle = '#437255';
      ctx.lineWidth = 2.4;
      ctx.stroke();
    }

    const pat = ctx.createPattern(STORYBOOK_ASSETS.paperTile, 'repeat');
    if (pat) {
      ctx.fillStyle = pat;
      ctx.fillRect(0, 0, w, h);
    }

    if (isNight) {
      ctx.fillStyle = 'rgba(18, 29, 54, 0.36)';
      ctx.fillRect(0, 0, w, h);

      if (villageMode && activeTile?.fairy?.cottageWindows) {
        const wins = activeTile.fairy.cottageWindows;
        for (let i = 0; i < wins.length; i++) {
          const [wx, wy] = project(wins[i]);
          if (wx < -10 || wx > w + 10 || wy < -10 || wy > h + 10) continue;
          const bw = bloomWeightAt(wx, wy);
          if (bw < 0.22) continue;
          const flick = 0.82 + 0.18 * Math.sin(tSec * 2.6 + i * 1.7);
          const alpha = 0.56 * bw * flick;
          const g = ctx.createRadialGradient(wx, wy - 1, 0.5, wx, wy - 1, 8.5);
          g.addColorStop(0, 'rgba(255, 232, 136, ' + alpha.toFixed(3) + ')');
          g.addColorStop(1, 'rgba(255, 198, 82, 0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(wx, wy - 1, 8.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    } else {
      const cloudX = ((tSec * 14) % (w + 260)) - 130;
      const cShadow = ctx.createRadialGradient(cloudX, h * 0.36, 10, cloudX, h * 0.36, w * 0.34);
      cShadow.addColorStop(0, 'rgba(58, 78, 56, 0.08)');
      cShadow.addColorStop(1, 'rgba(58, 78, 56, 0)');
      ctx.fillStyle = cShadow;
      ctx.fillRect(0, 0, w, h);

      ctx.save();
      const beam = ctx.createLinearGradient(0, 0, w * 0.72, h * 0.75);
      beam.addColorStop(0, scene === 'morning' ? 'rgba(255, 252, 224, 0.22)' : 'rgba(255, 228, 152, 0.22)');
      beam.addColorStop(0.55, 'rgba(255, 238, 185, 0.06)');
      beam.addColorStop(1, 'rgba(255, 238, 185, 0)');
      ctx.fillStyle = beam;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }

    const vig = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.36, w / 2, h / 2, Math.max(w, h) * 0.74);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, isNight ? 'rgba(12, 20, 38, 0.44)' : 'rgba(94, 82, 52, 0.24)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, w, h);

    const placedBoxes = [];
    if (projected.length && curProg > 0) {
      const limit = totalPx * curProg;
      let tip = projected[0];
      const {anchors, peakRange} = this.computeMemoryAnchors(projected, segs, totalPx, villageMode);

      this.drawTrailWildflowers(ctx, projected, segs, totalPx, curProg, tSec);

      ctx.lineJoin = ctx.lineCap = 'round';
      const traceRange = (startPx, endPx) => {
        ctx.beginPath();
        let started = false;
        for (let i = 1; i < projected.length; i++) {
          const d0 = segs[i - 1], d1 = segs[i];
          if (!projected[i][2] || d1 <= startPx) continue;
          if (d0 >= endPx) break;
          const a = Math.max(d0, startPx), b = Math.min(d1, endPx);
          const span = d1 - d0;
          const t0 = span > 0 ? (a - d0) / span : 0;
          const t1 = span > 0 ? (b - d0) / span : 1;
          const x0 = projected[i - 1][0] + (projected[i][0] - projected[i - 1][0]) * t0;
          const y0 = projected[i - 1][1] + (projected[i][1] - projected[i - 1][1]) * t0;
          const x1 = projected[i - 1][0] + (projected[i][0] - projected[i - 1][0]) * t1;
          const y1 = projected[i - 1][1] + (projected[i][1] - projected[i - 1][1]) * t1;
          if (!started || a === d0 && !projected[i][2]) {
            ctx.moveTo(x0, y0);
            started = true;
          }
          ctx.lineTo(x1, y1);
          tip = [x1, y1];
        }
      };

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
        const glow = ctx.createRadialGradient(tip[0], tip[1], 1, tip[0], tip[1], 16);
        glow.addColorStop(0, 'rgba(255, 248, 190, 0.98)');
        glow.addColorStop(0.5, 'rgba(248, 182, 64, 0.62)');
        glow.addColorStop(1, 'rgba(248, 182, 64, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(tip[0], tip[1], 16, 0, Math.PI * 2);
        ctx.fill();

        ctx.beginPath();
        ctx.arc(tip[0], tip[1], 5, 0, Math.PI * 2);
        ctx.fillStyle = '#ffe88a';
        ctx.strokeStyle = '#b9481e';
        ctx.lineWidth = 2;
        ctx.fill();
        ctx.stroke();
      }

      if (this.showStamps) {
        for (const anchor of anchors) {
          this.drawPopupMiniature(ctx, w, h, anchor, curProg, placedBoxes, tSec, isNight);
        }
      }

      this.drawLivingCompanions(ctx, projected, segs, totalPx, curProg, tSec, scene);
    }

    if (villageMode && activeTile?.fairy?.zoneLabels) {
      this.drawZoneRibbons(ctx, w, h, activeTile.fairy.zoneLabels, project, placedBoxes, isNight);
    }

    ctx.strokeStyle = 'rgba(108, 92, 64, 0.36)';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, w - 2, h - 2);

    const targetMeters = 58 / Math.max(0.01, pixelsPerMeter);
    const power = 10 ** Math.floor(Math.log10(targetMeters));
    const meters = (targetMeters / power >= 5 ? 5 : targetMeters / power >= 2 ? 2 : 1) * power;
    const barLen = Math.min(68, Math.max(26, meters * pixelsPerMeter));
    const label = (meters >= 1000 ? meters / 1000 + ' km' : meters + ' m') + ' · ↑북';
    ctx.save();
    ctx.font = '650 11px system-ui';
    const boxW = Math.max(barLen + 18, ctx.measureText(label).width + 18);
    const boxX = w - boxW - 10, boxY = 10;
    ctx.fillStyle = isNight ? 'rgba(28, 38, 58, 0.84)' : 'rgba(255, 251, 240, 0.88)';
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

    if (villageMode) {
      const baseZ = this.computeTileSpec().zoom;
      const minWx = mercX(xmin, baseZ), maxWx = mercX(xmax, baseZ);
      const minWy = mercY(ymax, baseZ), maxWy = mercY(ymin, baseZ);
      const fitScale = Math.min(
        (w - 72) / Math.max(40, maxWx - minWx),
        (h - 84) / Math.max(40, maxWy - minWy)
      );
      const scale = fitScale * this.zoom * camScale;
      const dx = (mercX(rx, baseZ) - (minWx + maxWx) / 2) * scale;
      const dy = (mercY(ry, baseZ) - (minWy + maxWy) / 2) * scale;
      return [-dx * 0.52 * followWeight, -dy * 0.52 * followWeight];
    }
    const lon = (xmin + xmax) / 2, lat = (ymin + ymax) / 2;
    const stretch = Math.cos(lat * Math.PI / 180);
    const pixelsPerDegree = Math.min(
      (w - 56) / Math.max(.0015, (xmax - xmin) * stretch),
      (h - 64) / Math.max(.0015, ymax - ymin)
    ) * this.zoom * camScale;
    const dx = (rx - lon) * stretch * pixelsPerDegree;
    const dy = -(ry - lat) * pixelsPerDegree;
    return [-dx * 0.52 * followWeight, -dy * 0.52 * followWeight];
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

  drawIntroOverlay(ctx, w, h) {
    const sec = this.introState.sec || 0;
    const easeInOutSine = x => -(Math.cos(Math.PI * x) - 1) / 2;
    const easeInOutQuad = x => x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
    const easeInOutCubic = x => x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
    const easeOutCubic = x => 1 - Math.pow(1 - x, 3);
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

    this.routeProgress = sec < 3.95 ? 0 : clamp((sec - 3.95) / 1.80, 0, 1);

    if (sec >= 3.15) {
      let mapScale, followWeight;
      if (sec < 3.95) {
        const g = easeOutCubic(clamp((sec - 3.15) / 0.80, 0, 1));
        mapScale = 0.58 + (1.32 - 0.58) * g;
        followWeight = g;
      } else if (sec < 5.75) {
        mapScale = 1.32;
        followWeight = 1.0;
      } else {
        const settle = easeInOutCubic(clamp((sec - 5.75) / 0.72, 0, 1));
        mapScale = 1.32 - 0.32 * settle;
        followWeight = 1.0 - settle;
      }
      const pan = this.computeFollowPan(w, h, this.routeProgress, mapScale, followWeight);
      this.drawLandedMap(ctx, w, h, mapScale, pan);
    } else if (this.isVillageMode()) {
      // Pre-warm static map fetch in background while flying through space/clouds!
      const spec = this.computeTileSpec();
      STORYBOOK_ASSETS.getGoogleTile(spec.lat, spec.lon, spec.zoom, this.route);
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

      ctx.save();
      ctx.translate(w * 0.5, h * 0.45);
      ctx.rotate(-0.38);
      const band = ctx.createLinearGradient(0, -h * 0.28, 0, h * 0.28);
      band.addColorStop(0, 'rgba(180, 196, 235, 0)');
      band.addColorStop(0.5, 'rgba(218, 210, 240, 0.13)');
      band.addColorStop(1, 'rgba(180, 196, 235, 0)');
      ctx.fillStyle = band;
      ctx.fillRect(-w, -h * 0.28, w * 2, h * 0.56);
      ctx.restore();

      for (const st of this.introState.stars) {
        const tw = 0.45 + 0.55 * Math.sin(sec * 3.1 + st.twinkle);
        ctx.fillStyle = 'rgba(255, 248, 222, ' + (tw * 0.88).toFixed(3) + ')';
        ctx.beginPath();
        ctx.arc(st.x * w, st.y * h, st.r, 0, Math.PI * 2);
        ctx.fill();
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
        ctx.strokeStyle = 'rgba(255, 236, 158, ' + (pinAlpha * 0.85).toFixed(3) + ')';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(w / 2, h / 2, pulse, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = 'rgba(255, 224, 112, ' + pinAlpha.toFixed(3) + ')';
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
        ctx.strokeStyle = 'rgba(255, 238, 168, ' + ringAlpha.toFixed(3) + ')';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(rx, ry, 10 + ((sec * 18) % 16), 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = 'rgba(218, 92, 42, ' + ringAlpha.toFixed(3) + ')';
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
        [-0.20, -0.16, 0.46, 0.28, 1.55],
        [ 0.22, -0.15, 0.48, 0.30, 1.65],
        [-0.24,  0.19, 0.50, 0.30, 1.75],
        [ 0.24,  0.20, 0.48, 0.29, 1.70],
        [-0.08,  0.04, 0.38, 0.24, 2.25],
        [ 0.10, -0.05, 0.38, 0.24, 2.30]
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
          cloudBell * (i >= 4 ? 0.52 : 0.74)
        );
      }
    }
  }

  draw() {
    if (!this.mountain) return;
    const {canvas, ctx} = this;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    if (this.introState) {
      this.drawIntroOverlay(ctx, w, h);
    } else {
      this.drawLandedMap(ctx, w, h, 1, null);
    }
  }
}
