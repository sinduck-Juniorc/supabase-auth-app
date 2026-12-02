const https = require('https');
const fs = require('fs');
const scratch = 'C:/Users/tlsej/.gemini/antigravity/brain/37931aa6-ae9b-46ef-aed3-07801012c735/scratch';

function fetchOverpass(host, query) {
  return new Promise((resolve, reject) => {
    const body = 'data=' + encodeURIComponent(query);
    const req = https.request('https://' + host + '/api/interpreter', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(body),
        'User-Agent': 'EcoTrekkingTrailAudit/1.0',
      },
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        if (res.statusCode !== 200) return reject(new Error('HTTP ' + res.statusCode));
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      });
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

(async () => {
  const queries = {
    bukhansan: `[out:json][timeout:30];(way["highway"~"^(path|footway|track|steps|pedestrian|service|unclassified)$"](37.605,126.930,37.705,127.040);node["name"](37.605,126.930,37.705,127.040)["natural"];node["name"](37.605,126.930,37.705,127.040)["historic"];node["name"](37.605,126.930,37.705,127.040)["tourism"];node["name"](37.605,126.930,37.705,127.040)["amenity"="place_of_worship"];);out geom;`,
    mudeungsan: `[out:json][timeout:30];(way["highway"~"^(path|footway|track|steps|pedestrian|service|unclassified)$"](35.095,126.960,35.160,127.035);node["name"](35.095,126.960,35.160,127.035)["natural"];node["name"](35.095,126.960,35.160,127.035)["tourism"];node["name"](35.095,126.960,35.160,127.035)["amenity"="place_of_worship"];);out geom;`,
  };
  for (const [mtn, q] of Object.entries(queries)) {
    const outFile = `${scratch}/osm-${mtn}-wide.json`;
    if (fs.existsSync(outFile)) { console.log(mtn, 'already exists'); continue; }
    for (const host of ['overpass.kumi.systems', 'overpass-api.de']) {
      try {
        const data = await fetchOverpass(host, q);
        fs.writeFileSync(outFile, JSON.stringify(data));
        console.log(mtn, 'OK via', host, 'ways:', data.elements.filter((e) => e.type === 'way').length, 'nodes:', data.elements.filter((e) => e.type === 'node').length);
        break;
      } catch (e) { console.log(mtn, host, e.message); }
    }
  }
})();
