const fs = require('fs');
const path = require('path');

// Exact GRS80 / WGS84 Transverse Mercator inverse (EPSG:5186 -> EPSG:4326)
const a = 6378137.0;
const f = 1 / 298.257222101;
const e2 = 2 * f - f * f;
const ep2 = e2 / (1 - e2);
const k0 = 1.0;
const lon0 = 127.0 * Math.PI / 180;
const lat0 = 38.0 * Math.PI / 180;
const FE = 200000.0;
const FN = 500000.0;

function meridianArc(phi) {
  const e4 = e2 * e2, e6 = e4 * e2, e8 = e4 * e4;
  return a * (
    (1 - e2 / 4 - 3 * e4 / 64 - 5 * e6 / 256 - 175 * e8 / 16384) * phi
    - (3 * e2 / 8 + 3 * e4 / 32 + 45 * e6 / 1024 + 105 * e8 / 4096) * Math.sin(2 * phi)
    + (15 * e4 / 256 + 45 * e6 / 1024 + 525 * e8 / 16384) * Math.sin(4 * phi)
    - (35 * e6 / 3072 + 175 * e8 / 12288) * Math.sin(6 * phi)
    + (315 * e8 / 131072) * Math.sin(8 * phi)
  );
}
const M0 = meridianArc(lat0);

function tmToLonLat(x, y) {
  const M = M0 + (y - FN) / k0;
  const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
  const mu = M / (a * (1 - e2 / 4 - 3 * e2 * e2 / 64 - 5 * e2 * e2 * e2 / 256));
  const phi1 = mu
    + (3 * e1 / 2 - 27 * Math.pow(e1, 3) / 32) * Math.sin(2 * mu)
    + (21 * e1 * e1 / 16 - 55 * Math.pow(e1, 4) / 32) * Math.sin(4 * mu)
    + (151 * Math.pow(e1, 3) / 96) * Math.sin(6 * mu)
    + (1097 * Math.pow(e1, 4) / 512) * Math.sin(8 * mu);
  const sin1 = Math.sin(phi1), cos1 = Math.cos(phi1), tan1 = Math.tan(phi1);
  const N1 = a / Math.sqrt(1 - e2 * sin1 * sin1);
  const R1 = a * (1 - e2) / Math.pow(1 - e2 * sin1 * sin1, 1.5);
  const T1 = tan1 * tan1;
  const C1 = ep2 * cos1 * cos1;
  const D = (x - FE) / (N1 * k0);
  const lat = phi1 - (N1 * tan1 / R1) * (
    D * D / 2
    - (5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * ep2) * Math.pow(D, 4) / 24
    + (61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * ep2 - 3 * C1 * C1) * Math.pow(D, 6) / 720
  );
  const lon = lon0 + (
    D
    - (1 + 2 * T1 + C1) * Math.pow(D, 3) / 6
    + (5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * ep2 + 24 * T1 * T1) * Math.pow(D, 5) / 120
  ) / cos1;
  return [lon * 180 / Math.PI, lat * 180 / Math.PI];
}

const shpDir = 'C:/Users/tlsej/.gemini/antigravity/brain/37931aa6-ae9b-46ef-aed3-07801012c735/scratch/knps_shp';
const files = fs.readdirSync(shpDir);
const shpBuf = fs.readFileSync(path.join(shpDir, files.find(f => f.endsWith('.shp'))));
const dbfBuf = fs.readFileSync(path.join(shpDir, files.find(f => f.endsWith('.dbf'))));
const dec = new TextDecoder('euc-kr');

// Parse DBF
const numRecords = dbfBuf.readUInt32LE(4);
const headerLen = dbfBuf.readUInt16LE(8);
const recordLen = dbfBuf.readUInt16LE(10);
const fields = [];
for (let pos = 32; pos < headerLen - 1 && dbfBuf[pos] !== 0x0d; pos += 32) {
  let end = pos;
  while (end < pos + 11 && dbfBuf[end] !== 0) end++;
  const name = dec.decode(dbfBuf.subarray(pos, end)).trim();
  const len = dbfBuf[pos + 16];
  fields.push({ name, len });
}
const records = [];
let rPos = headerLen;
for (let i = 0; i < numRecords; i++) {
  let cPos = rPos + 1;
  const obj = {};
  for (const fld of fields) {
    obj[fld.name] = dec.decode(dbfBuf.subarray(cPos, cPos + fld.len)).trim();
    cPos += fld.len;
  }
  records.push(obj);
  rPos += recordLen;
}

// Parse SHP (Polyline type 3 / 13 / 23)
let sPos = 100;
const shapes = [];
while (sPos < shpBuf.length) {
  const contentLen = shpBuf.readInt32BE(sPos + 4) * 2;
  const body = sPos + 8;
  const shapeType = shpBuf.readInt32LE(body);
  if (shapeType === 0) {
    shapes.push([]);
  } else {
    const numParts = shpBuf.readInt32LE(body + 36);
    const numPoints = shpBuf.readInt32LE(body + 40);
    const parts = [];
    for (let p = 0; p < numParts; p++) parts.push(shpBuf.readInt32LE(body + 44 + p * 4));
    parts.push(numPoints);
    const ptsStart = body + 44 + numParts * 4;
    const polyParts = [];
    for (let p = 0; p < numParts; p++) {
      const seg = [];
      for (let k = parts[p]; k < parts[p + 1]; k++) {
        const x = shpBuf.readDoubleLE(ptsStart + k * 16);
        const y = shpBuf.readDoubleLE(ptsStart + k * 16 + 8);
        seg.push(tmToLonLat(x, y));
      }
      polyParts.push(seg);
    }
    shapes.push(polyParts);
  }
  sPos += 8 + contentLen;
}

// Verify accuracy against pyproj output in knps-jirisan-network.json!
const jiriRef = JSON.parse(fs.readFileSync('C:/user kim/tlsej/codex-practice/supabase-auth-app-v3/.local-test/android-mvp/knps-jirisan-network.json', 'utf8'));
const ref0 = jiriRef[0];
const idx0 = records.findIndex(r => r.ID_CD === ref0.id);
const ourPt = shapes[idx0][0][0];
const refPt = ref0.parts[0][0];
const errM = Math.hypot((ourPt[0] - refPt[0]) * 91000, (ourPt[1] - refPt[1]) * 111195);
console.log('Projection verification vs pyproj:', errM.toFixed(6), 'meters! Fields:', fields.map(f => f.name));

const boxes = {
  bukhansan: [126.90, 37.58, 127.08, 37.74],
  palgongsan: [128.52, 35.94, 128.82, 36.10],
  mudeungsan: [126.92, 35.05, 127.10, 35.22],
  naejangsan: [126.78, 35.40, 126.98, 35.58],
};

for (const [mtn, [x0, y0, x1, y1]] of Object.entries(boxes)) {
  const matched = [];
  for (let i = 0; i < records.length; i++) {
    if (records[i]['시설명'] !== '탐방로') continue;
    const pts = shapes[i].flat();
    if (!pts.length) continue;
    const [lon, lat] = pts[0];
    if (lon >= x0 && lon <= x1 && lat >= y0 && lat <= y1) {
      matched.push({
        id: records[i].ID_CD,
        park: records[i]['공원명'] || '',
        label: records[i]['탐방로명'] || records[i]['비고'] || records[i]['명칭'] || '',
        attrs: records[i],
        parts: shapes[i],
      });
    }
  }
  const outPath = path.join('C:/Users/tlsej/.gemini/antigravity/brain/37931aa6-ae9b-46ef-aed3-07801012c735/scratch', `knps-${mtn}.json`);
  fs.writeFileSync(outPath, JSON.stringify(matched, null, 2));
  console.log(mtn, '-> trails:', matched.length, 'vertices:', matched.reduce((s, m) => s + m.parts.flat().length, 0), 'sample attrs:', matched[0] ? matched[0].attrs : 'NONE');
}
