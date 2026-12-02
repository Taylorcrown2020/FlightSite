// City and airport search for the From and To fields.
// Type a city ("Dallas", "Forney TX", "paris france"), an airport name
// ("heathrow") or a code ("DFW") and get back the closest airports.
// Runs entirely on this server from data/places.json, so it is instant and
// never uses Ignav credits. Airports: OurAirports. Cities: GeoNames.

const fs = require("fs");
const path = require("path");

const STATES = {
  AL: "alabama", AK: "alaska", AZ: "arizona", AR: "arkansas", CA: "california", CO: "colorado", CT: "connecticut",
  DE: "delaware", DC: "district of columbia", FL: "florida", GA: "georgia", HI: "hawaii", ID: "idaho", IL: "illinois",
  IN: "indiana", IA: "iowa", KS: "kansas", KY: "kentucky", LA: "louisiana", ME: "maine", MD: "maryland",
  MA: "massachusetts", MI: "michigan", MN: "minnesota", MS: "mississippi", MO: "missouri", MT: "montana",
  NE: "nebraska", NV: "nevada", NH: "new hampshire", NJ: "new jersey", NM: "new mexico", NY: "new york",
  NC: "north carolina", ND: "north dakota", OH: "ohio", OK: "oklahoma", OR: "oregon", PA: "pennsylvania",
  RI: "rhode island", SC: "south carolina", SD: "south dakota", TN: "tennessee", TX: "texas", UT: "utah",
  VT: "vermont", VA: "virginia", WA: "washington", WV: "west virginia", WI: "wisconsin", WY: "wyoming", PR: "puerto rico",
};

// How far we look for airports around a city, by airport size (miles).
const REACH = [110, 75, 40]; // large, medium, small
const SIZE_PENALTY = [0, 18, 45]; // a big airport a bit farther away usually beats a tiny one

function norm(s) {
  return String(s || "")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\bsaint\b/g, "st").replace(/\bst\./g, "st").replace(/\bft\.?\s/g, "fort ")
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

let DB = null;
function load() {
  if (DB) return DB;
  const raw = JSON.parse(fs.readFileSync(path.join(__dirname, "data", "places.json"), "utf8"));
  const countries = raw.countries || {};
  const airports = raw.airports.map(([code, name, city, region, cc, lat, lon, rank]) => ({
    code, name, city, region, cc, lat, lon, rank,
    key: norm(name), ckey: norm(city), country: countries[cc] || cc,
  }));
  const byCode = new Map(airports.map((a) => [a.code, a]));
  // Cities bucketed by first letter, biggest first, so a prefix scan is quick.
  const buckets = new Map();
  for (const [name, admin, cc, lat, lon, pop] of raw.cities) {
    const key = norm(name);
    if (!key) continue;
    const c = { name, admin, cc, lat, lon, pop, key, country: countries[cc] || cc };
    const b = key[0];
    if (!buckets.has(b)) buckets.set(b, []);
    buckets.get(b).push(c);
  }
  for (const list of buckets.values()) list.sort((a, b) => b.pop - a.pop);
  DB = { airports, byCode, buckets, countries };
  return DB;
}

function miles(lat1, lon1, lat2, lon2) {
  const R = 3958.8, r = Math.PI / 180;
  const dLat = (lat2 - lat1) * r, dLon = (lon2 - lon1) * r;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function airportOut(a, mi) {
  const o = { code: a.code, name: a.name, city: a.city, region: a.cc === "US" ? a.region : "", country: a.country };
  if (mi != null) o.miles = Math.round(mi);
  return o;
}

function nearbyAirports(lat, lon, limit = 3) {
  const { airports } = load();
  const near = [];
  for (const a of airports) {
    const mi = miles(lat, lon, a.lat, a.lon);
    if (mi <= REACH[a.rank]) near.push({ a, mi, score: mi + SIZE_PENALTY[a.rank] });
  }
  if (!near.length) {
    // Nothing close: offer the nearest bigger airports within a long drive.
    for (const a of airports) {
      if (a.rank > 1) continue;
      const mi = miles(lat, lon, a.lat, a.lon);
      if (mi <= 260) near.push({ a, mi, score: mi });
    }
  }
  near.sort((x, y) => x.score - y.score);
  return near.slice(0, limit).map((x) => airportOut(x.a, x.mi));
}

function regionMatches(c, rest) {
  if (!rest) return true;
  if (c.cc === "US") {
    if (rest === c.admin.toLowerCase() || (STATES[c.admin] || "").startsWith(rest)) return true;
    if (["us", "usa", "united states"].some((w) => w.startsWith(rest) || rest === w)) return true;
  }
  return c.cc.toLowerCase() === rest || norm(c.country).startsWith(rest);
}

function findCities(q, limit = 5) {
  const { buckets } = load();
  const words = q.split(" ");
  // Try the whole query as a city name first, then peel words off the end
  // and treat them as a state or country ("dallas tx", "paris france").
  for (let k = words.length; k >= 1; k--) {
    const name = words.slice(0, k).join(" ");
    const rest = words.slice(k).join(" ");
    const list = buckets.get(name[0]) || [];
    const hits = [];
    for (const c of list) {
      if (!c.key.startsWith(name)) continue;
      if (rest && c.key !== name && !c.key.startsWith(name + " ")) continue;
      if (!regionMatches(c, rest)) continue;
      const score = Math.log10(c.pop + 10) + (c.key === name ? 1.2 : 0) + (c.cc === "US" ? 0.5 : 0);
      hits.push({ c, score });
      if (hits.length > 400) break;
    }
    if (!hits.length) continue;
    hits.sort((a, b) => b.score - a.score);
    const out = [], seen = new Set();
    for (const { c } of hits) {
      const id = c.key + "|" + c.admin + "|" + c.cc;
      if (seen.has(id)) continue; // same town listed twice
      seen.add(id);
      out.push(c);
      if (out.length >= limit) break;
    }
    return out;
  }
  return [];
}

function findAirports(q, limit = 5) {
  const { airports, byCode } = load();
  const out = [];
  const up = q.replace(/ /g, "").toUpperCase();
  if (/^[A-Z]{3}$/.test(up) && byCode.has(up)) out.push({ a: byCode.get(up), score: 100 });
  if (q.length >= 3) {
    for (const a of airports) {
      if (a.code === up) continue;
      let s = 0;
      if ((" " + a.key).includes(" " + q)) s = 6 - a.rank;
      else if (a.ckey.startsWith(q)) s = 4 - a.rank;
      if (s) out.push({ a, score: s });
    }
  }
  out.sort((x, y) => y.score - x.score);
  return out.slice(0, limit).map((x) => x.a);
}

function search(text) {
  const q = norm(text).slice(0, 60);
  if (!q) return [];
  const results = [];
  const shown = new Set();
  const airports = findAirports(q);
  const exact = airports[0] && airports[0].code === q.replace(/ /g, "").toUpperCase() ? airports.shift() : null;
  if (exact) { results.push({ kind: "airport", ...airportOut(exact) }); shown.add(exact.code); }

  // A big airport matched by its own name ("heathrow", "o'hare") goes above small towns.
  const strong = airports.filter((a) => a.rank === 0 && (" " + a.key).includes(" " + q));
  function addAirport(a) {
    if (shown.has(a.code)) return;
    shown.add(a.code);
    results.push({ kind: "airport", ...airportOut(a) });
  }
  for (const c of findCities(q, exact ? 3 : 5)) {
    if (c.pop < 20000) strong.forEach(addAirport);
    const near = nearbyAirports(c.lat, c.lon).filter((a) => !shown.has(a.code));
    if (!near.length) continue;
    near.forEach((a) => shown.add(a.code));
    results.push({ kind: "city", name: c.name, region: c.cc === "US" ? c.admin : "", country: c.country, airports: near });
  }
  for (const a of airports) {
    if (results.length >= 9) break;
    addAirport(a);
  }
  return results;
}

function airportByCode(code) {
  const a = load().byCode.get(String(code || "").toUpperCase());
  return a ? airportOut(a) : null;
}

module.exports = { search, airportByCode, load };
