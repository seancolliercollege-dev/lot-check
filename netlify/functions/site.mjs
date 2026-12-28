// Address or "lat, lon" -> slope (USGS) and flood zone (FEMA). Free services, no keys.
const getJson = async (url) => {
  const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error('Service error ' + r.status);
  return r.json();
};
export default async (req) => {
  const q = (new URL(req.url).searchParams.get('q') || '').trim().slice(0, 200);
  const json = (b, status = 200) => Response.json(b, { status });
  if (!q) return json({ error: 'Enter an address.' }, 400);
  try {
    let lat, lon, label, zip = '';
    const c = q.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
    if (c) { lat = +c[1]; lon = +c[2]; label = q; }
    else {
      const g = await getJson('https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?benchmark=Public_AR_Current&format=json&address=' + encodeURIComponent(q));
      const m = g.result?.addressMatches?.[0];
      if (!m) return json({ error: 'Address not found. For vacant land, enter "latitude, longitude" from a map app.' }, 404);
      ({ x: lon, y: lat } = m.coordinates);
      label = m.matchedAddress; zip = m.addressComponents?.zip || '';
    }
    const elevation = async (y, x) => {
      const d = await getJson(`https://epqs.nationalmap.gov/v1/json?x=${x}&y=${y}&units=Feet&wkid=4326`);
      const v = parseFloat(d.value);
      if (!Number.isFinite(v) || v < -1000) throw new Error('No elevation data here');
      return v;
    };
    // Points 50 ft north, south, east and west: each pair is 100 ft apart.
    const dy = 50 / 364000, dx = 50 / (364000 * Math.cos(lat * Math.PI / 180));
    const slope = Promise.all([elevation(lat + dy, lon), elevation(lat - dy, lon), elevation(lat, lon + dx), elevation(lat, lon - dx)])
      .then(([n, s, e, w]) => Math.round(Math.hypot(n - s, e - w) * 10) / 10);
    const flood = getJson(`https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28/query?geometry=${lon},${lat}&geometryType=esriGeometryPoint&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=FLD_ZONE,SFHA_TF&returnGeometry=false&f=json`)
      .then((d) => {
        if (d.error) throw new Error('FEMA error');
        const list = d.features || [];
        if (!list.length) return null;
        const hit = list.find((f) => f.attributes.SFHA_TF === 'T') || list[0];
        return { zone: hit.attributes.FLD_ZONE, high: hit.attributes.SFHA_TF === 'T' };
      });
    const [s, f] = await Promise.allSettled([slope, flood]);
    return json({ label, zip, rise: s.status === 'fulfilled' ? s.value : null, flood: f.status === 'fulfilled' ? f.value : null });
  } catch (e) {
    return json({ error: e.message }, 502);
  }
};
export const config = { path: '/api/site' };

