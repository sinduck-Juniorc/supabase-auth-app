const fs = require('fs');
const assetsDir = 'C:/user kim/tlsej/codex-practice/supabase-auth-app-v3/android/eco-trekking/assets';

function distM(a, b) {
  const latRad = ((a[1] + b[1]) * 0.5 * Math.PI) / 180;
  return 111195 * Math.hypot((a[0] - b[0]) * Math.cos(latRad), a[1] - b[1]);
}

function writeCompactAsset(filePath, data) {
  const copy = { ...data };
  const places = copy.places;
  const previews = copy.previews;
  delete copy.places;
  delete copy.previews;
  const entries = previews.map((r) => {
    const attrs = { ...r };
    const pts = attrs.points;
    delete attrs.points;
    let txt = JSON.stringify(attrs, null, 2);
    if (pts) txt = txt.slice(0, -2) + ',\n  "points": ' + JSON.stringify(pts) + '\n}';
    return txt;
  });
  let out = JSON.stringify(copy).slice(0, -1);
  out += ',\n"places": ' + JSON.stringify(places, null, 2);
  out += ',\n"previews": [\n' + entries.join(',\n') + '\n]}\n';
  fs.writeFileSync(filePath, out, 'utf8');
}

const samePoint = (a, b) => a[0] === b[0] && a[1] === b[1];
let totalReady = 0, totalCourses = 0;

for (const mtn of ['bukhansan', 'jirisan', 'palgongsan', 'mudeungsan', 'naejangsan']) {
  const filePath = `${assetsDir}/${mtn}.json`;
  const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  writeCompactAsset(filePath, data);
  const reParsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  const kb = Math.round(fs.statSync(filePath).size / 1024);

  let mtnOk = 0;
  for (const trail of reParsed.previews) {
    totalCourses++;
    const pts = trail.points || [];
    const end = pts.length - 1;
    const roundTrip = trail.kind === 'loop' || trail.kind === 'outAndBack';
    const valid = end > 0
      && pts.every((p) => Array.isArray(p) && Number.isFinite(p[0]) && Math.abs(p[0]) <= 180 && Number.isFinite(p[1]) && Math.abs(p[1]) <= 90)
      && pts.some((p) => !samePoint(p, pts[0]))
      && (!roundTrip || samePoint(pts[0], pts[end]));
    const status = trail.status === 'pending' ? 'pending' : valid && trail.status !== 'missing' ? 'ready' : 'missing';
    const stopsValid = (trail.stops || []).every((s, idx, arr) =>
      Object.hasOwn(reParsed.places, s.place)
      && Number.isInteger(s.pointIndex)
      && s.pointIndex >= 0 && s.pointIndex <= end
      && (idx === 0 || s.pointIndex >= arr[idx - 1].pointIndex)
    );
    let maxJump = 0;
    for (let i = 1; i < pts.length; i++) {
      const d = distM(pts[i - 1], pts[i]);
      if (d > maxJump) maxJump = d;
    }
    if (status === 'ready' && stopsValid) {
      mtnOk++;
      totalReady++;
    } else {
      console.error('INVALID:', mtn, trail.id, { status, stopsValid, maxJump });
    }
  }
  console.log(`${mtn.padEnd(11)} -> ${mtnOk}/${reParsed.previews.length} ready, ${reParsed.lines.length} lines, ${Object.keys(reParsed.places).length} places, ${kb} KB`);
}
console.log(`ALL 5 MOUNTAINS TOTAL: ${totalReady}/${totalCourses} READY!`);
