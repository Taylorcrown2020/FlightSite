// FareScout
// Tiny server: serves the site and forwards searches to the Ignav flight
// prices API so your API key never reaches the browser. No npm install needed (Node 18+).

const http = require("http");
const fs = require("fs");
const path = require("path");
const places = require("./places");

const PORT = process.env.PORT || 3000;
const IGNAV_KEY = process.env.IGNAV_API_KEY || "";
const IGNAV_BASE = process.env.IGNAV_BASE || "https://ignav.com/api";
const MARKET = (process.env.IGNAV_MARKET || "US").toUpperCase();
// Include fares sold by travel sites (OTAs), not only airlines. Usually cheaper.
const THIRD_PARTY = process.env.IGNAV_THIRD_PARTY !== "false";
const APP_PIN = process.env.APP_PIN || ""; // optional: require a PIN to search
const CACHE_MINUTES = Number(process.env.CACHE_MINUTES || 10); // repeat searches are free for this long
const DEMO = !IGNAV_KEY;

const PUBLIC_DIR = path.join(__dirname, "public");

function send(res, status, body, type = "application/json") {
  res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (c) => {
      data += c;
      if (data.length > 1e5) reject(new Error("Request too large"));
    });
    req.on("end", () => resolve(data));
    req.on("error", reject);
  });
}

const IATA = /^[A-Z]{3}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const CABINS = ["economy", "premium_economy", "business", "first"];

function validate(q) {
  const errors = [];
  q.origin = String(q.origin || "").trim().toUpperCase();
  q.destination = String(q.destination || "").trim().toUpperCase();
  if (!IATA.test(q.origin)) errors.push("From must be a 3 letter airport code (like DFW).");
  if (!IATA.test(q.destination)) errors.push("To must be a 3 letter airport code (like LAX).");
  if (!DATE.test(q.departDate || "")) errors.push("Pick a departure date.");
  if (q.returnDate && !DATE.test(q.returnDate)) errors.push("Return date is not valid.");
  if (q.returnDate && q.returnDate < q.departDate) errors.push("Return date is before the departure date.");
  q.adults = Math.min(Math.max(parseInt(q.adults, 10) || 1, 1), 9);
  if (!CABINS.includes(q.cabin)) q.cabin = "economy";
  q.nonstop = !!q.nonstop;
  q.carryOn = !!q.carryOn;
  return errors;
}

// Small in-memory cache so the same search (or a page refresh) doesn't
// spend another API request. Cleared on restart.
const cache = new Map();
function cacheGet(key) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_MINUTES * 60000) { cache.delete(key); return null; }
  return hit.value;
}
function cacheSet(key, value) {
  cache.set(key, { at: Date.now(), value });
  if (cache.size > 500) cache.delete(cache.keys().next().value);
}

async function ignav(pathname, body) {
  let r;
  try {
    r = await fetch(`${IGNAV_BASE}${pathname}`, {
      method: "POST",
      headers: { "X-Api-Key": IGNAV_KEY, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60000),
    });
  } catch (e) {
    const err = new Error(e.name === "TimeoutError" ? "The fare search took too long. Please try again." : "Could not reach the fare service.");
    err.status = 504;
    throw err;
  }
  const json = await r.json().catch(() => ({}));
  if (!r.ok) {
    const detail = json.error || {};
    const err = new Error(detail.message || `Ignav returned ${r.status}`);
    err.status = r.status;
    err.code = detail.code;
    throw err;
  }
  return json;
}

const minsToIso = (m) => (m == null ? null : `PT${Math.floor(m / 60)}H${m % 60}M`);

// Turn one Ignav leg (outbound or inbound) into the shape the page draws.
function legToSlice(leg) {
  const segs = (leg && leg.segments) || [];
  const first = segs[0] || {};
  const last = segs[segs.length - 1] || {};
  return {
    from: first.departure_airport,
    to: last.arrival_airport,
    departAt: first.departure_time_local,
    arriveAt: last.arrival_time_local,
    duration: minsToIso(leg && leg.duration_minutes),
    stops: Math.max(segs.length - 1, 0),
    via: segs.slice(0, -1).map((g) => g.arrival_airport),
    flights: segs.map((g) => `${g.marketing_carrier_code || ""}${g.flight_number || ""}`),
    carrier: (leg && leg.carrier) || first.operating_carrier_name || null,
    fareBrand: null,
  };
}

function simplify(it) {
  const slices = [legToSlice(it.outbound)];
  if (it.inbound) slices.push(legToSlice(it.inbound));
  const names = slices.map((s) => s.carrier).filter(Boolean).filter((n, i, a) => a.indexOf(n) === i);
  const firstSeg = (it.outbound && it.outbound.segments && it.outbound.segments[0]) || {};
  return {
    id: it.ignav_id,
    price: Number(it.price && it.price.amount),
    currency: (it.price && it.price.currency) || "USD",
    verified: !it.price || it.price.status !== "unverified",
    airline: names.join(" + ") || firstSeg.marketing_carrier_code || "Airline",
    airlineCode: firstSeg.marketing_carrier_code || null,
    mixed: !!it.has_mixed_carriers,
    bags: it.bags || null, // { carry_on, checked } included per traveler, when known
    bagFees: (it.baggage_pricing && it.baggage_pricing.status) || null,
    slices,
  };
}

async function searchIgnav(q) {
  const body = {
    origin: q.origin,
    destination: q.destination,
    departure_date: q.departDate,
    adults: q.adults,
    cabin_class: q.cabin,
    market: MARKET,
    allow_third_party: THIRD_PARTY,
  };
  if (q.returnDate) body.return_date = q.returnDate;
  if (q.nonstop) body.max_stops = 0;
  if (q.carryOn) body.carry_on_bags = q.adults; // price in one carry on per traveler

  const key = JSON.stringify(body);
  const cached = cacheGet(key);
  if (cached) return cached;

  const json = await ignav(q.returnDate ? "/fares/round-trip" : "/fares/one-way", body);
  const offers = (json.itineraries || [])
    .map(simplify)
    .filter((o) => o.id && o.price > 0);
  offers.sort((a, b) => a.price - b.price);
  cacheSet(key, offers);
  return offers;
}

// Booking links for one result: airline and travel site pages to buy it on.
async function bookingLinks(id) {
  const key = "book:" + id;
  const cached = cacheGet(key);
  if (cached) return cached;
  let json;
  try {
    json = await ignav("/fares/booking-links", { ignav_id: id });
  } catch (e) {
    if (e.status === 404) return []; // no links for this one; Ignav doesn't charge for it
    throw e;
  }
  const out = [];
  const seen = new Set();
  for (const opt of json.booking_options || []) {
    const legs = Array.isArray(opt.legs) ? opt.legs : [];
    for (const l of opt.links || []) {
      if (!/^https?:\/\//i.test(l.url || "") || seen.has(l.url)) continue;
      seen.add(l.url);
      out.push({
        provider: l.provider_name,
        type: l.provider_type || null, // airline | third_party
        exact: l.specificity === "exact_flight",
        fare: l.fare_name || null,
        price: l.price ? Number(l.price.amount) : null,
        currency: (l.price && l.price.currency) || null,
        covers: legs.length === 1 ? legs[0] : null, // "outbound" or "inbound" when a link only buys one direction
        url: l.url,
      });
    }
  }
  out.sort((a, b) => (a.price == null) - (b.price == null) || (a.price || 0) - (b.price || 0));
  cacheSet(key, out);
  return out;
}

function friendlyError(e) {
  if (e.status === 401 || e.status === 403) return { status: 500, error: "The server's Ignav API key was rejected. Check IGNAV_API_KEY in your settings." };
  if (e.status === 402) return { status: 503, error: "The fare service account is out of credits. Add credits in your Ignav dashboard." };
  if (e.status === 429) return { status: 503, error: "Too many searches at once. Wait a few seconds and try again." };
  if (e.status === 400) return { status: 400, error: e.message };
  return { status: e.status === 504 ? 504 : 502, error: `Search failed: ${e.message}` };
}

// Sample results so you can see the page work before you have a key.
function demoOffers(q) {
  const pad = (n) => String(n).padStart(2, "0");
  const at = (d, h, m) => `${d}T${pad(h)}:${pad(m)}:00`;
  const leg = (code, name, d, from, to, dh, dm, ah, am, stops, via) => ({
    from, to, departAt: at(d, dh, dm), arriveAt: at(d, ah, am),
    duration: null, stops, via: via ? [via] : [], flights: [`${code}${100 + ((dh * 37 + dm) % 900)}`], carrier: name, fareBrand: null,
  });
  const mk = (name, code, price, dh, dm, ah, am, stops, via, carryOn) => {
    const slices = [leg(code, name, q.departDate, q.origin, q.destination, dh, dm, ah, am, stops, via)];
    if (q.returnDate) slices.push(leg(code, name, q.returnDate, q.destination, q.origin, (dh + 9) % 24, dm, (ah + 9) % 24, am, stops, via));
    const legs = slices.length;
    const bagFee = q.carryOn && carryOn === 0 ? 35 * legs : 0;
    return {
      id: `demo_${code}_${dh}${dm}`,
      price: Math.round((price * (legs === 2 ? 1.8 : 1) + bagFee) * q.adults * 100) / 100,
      currency: "USD", verified: true, airline: name, airlineCode: code, mixed: false,
      bags: { carry_on: carryOn, checked: 0 }, bagFees: bagFee ? "estimated" : null, slices,
    };
  };
  const list = [
    mk("Spirit Airlines", "NK", 142.4, 6, 5, 7, 40, 0, null, 0),
    mk("American Airlines", "AA", 188.9, 7, 15, 8, 55, 0, null, 1),
    mk("Delta Air Lines", "DL", 231.3, 9, 30, 13, 50, 1, "ATL", 1),
    mk("American Airlines", "AA", 246.9, 12, 0, 13, 40, 0, null, 1),
    mk("United Airlines", "UA", 259.0, 14, 20, 18, 5, 1, "DEN", 1),
    mk("Alaska Airlines", "AS", 301.6, 17, 45, 19, 20, 0, null, 1),
  ];
  return list.filter((o) => !q.nonstop || o.slices.every((s) => s.stops === 0)).sort((a, b) => a.price - b.price);
}

function demoLinks(q) {
  const o = String(q.origin || "").toUpperCase(), d = String(q.destination || "").toUpperCase();
  return [
    { provider: "Google Flights", type: "third_party", exact: false, fare: null, price: null, currency: null, covers: null,
      url: `https://www.google.com/travel/flights?q=${encodeURIComponent(`Flights from ${o} to ${d}`)}` },
    { provider: "Kayak", type: "third_party", exact: false, fare: null, price: null, currency: null, covers: null,
      url: `https://www.kayak.com/flights/${o}-${d}` },
  ];
}

async function readJson(req) {
  try { return JSON.parse(await readBody(req)); } catch { return null; }
}

async function handleSearch(req, res) {
  const q = await readJson(req);
  if (!q) return send(res, 400, { error: "Bad request." });
  if (APP_PIN && q.pin !== APP_PIN) return send(res, 401, { error: "Wrong PIN." });

  const errors = validate(q);
  if (errors.length) return send(res, 400, { error: errors.join(" ") });

  try {
    const offers = DEMO ? demoOffers(q) : await searchIgnav(q);
    send(res, 200, { demo: DEMO, offers: offers.slice(0, 60), searchedAt: new Date().toISOString() });
  } catch (e) {
    console.error("Search failed:", e.status, e.code || "", e.message);
    const f = friendlyError(e);
    send(res, f.status, { error: f.error });
  }
}

async function handleBook(req, res) {
  const b = await readJson(req);
  if (!b) return send(res, 400, { error: "Bad request." });
  if (APP_PIN && b.pin !== APP_PIN) return send(res, 401, { error: "Wrong PIN." });
  const id = String(b.id || "");
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(id)) return send(res, 400, { error: "Unknown fare." });

  try {
    const links = DEMO || id.startsWith("demo_") ? demoLinks(b) : await bookingLinks(id);
    send(res, 200, { demo: DEMO, links: links.slice(0, 12) });
  } catch (e) {
    console.error("Booking links failed:", e.status, e.code || "", e.message);
    const f = friendlyError(e);
    send(res, f.status, { error: f.error.replace("Search failed", "Could not load booking links") });
  }
}

// Serves anything in /public (pages, images, video, fonts). Paths are resolved
// inside PUBLIC_DIR only, so "../" tricks can't read files outside it.
const TYPES = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".webp": "image/webp", ".gif": "image/gif", ".ico": "image/x-icon", ".mp4": "video/mp4", ".webm": "video/webm",
  ".woff2": "font/woff2", ".woff": "font/woff", ".txt": "text/plain; charset=utf-8", ".xml": "application/xml",
};
function serveStatic(pathname, res) {
  let rel;
  try { rel = decodeURIComponent(pathname); } catch { return send(res, 400, "Bad path", "text/plain"); }
  if (rel.endsWith("/")) rel += "index.html";
  const file = path.resolve(PUBLIC_DIR, "." + rel);
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return send(res, 403, "Forbidden", "text/plain");
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, "Not found", "text/plain");
    const type = TYPES[path.extname(file).toLowerCase()] || "application/octet-stream";
    res.writeHead(200, {
      "Content-Type": type,
      "Content-Length": st.size,
      "Cache-Control": type.startsWith("text/html") ? "no-cache" : "public, max-age=86400",
    });
    fs.createReadStream(file).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");

  if (req.method === "POST" && url.pathname === "/api/search") return handleSearch(req, res);
  if (req.method === "POST" && url.pathname === "/api/book") return handleBook(req, res);
  if (req.method === "GET" && url.pathname === "/api/places") {
    // City and airport lookup for the From and To fields. Free: no API calls.
    try {
      const code = url.searchParams.get("code");
      if (code) return send(res, 200, { airport: places.airportByCode(code) });
      return send(res, 200, { results: places.search(url.searchParams.get("q") || "") });
    } catch (e) {
      console.error("Place search failed:", e.message);
      return send(res, 500, { error: "Airport search is unavailable." });
    }
  }
  if (req.method === "GET" && url.pathname === "/api/config")
    return send(res, 200, { demo: DEMO, pinRequired: !!APP_PIN });

  if (req.method === "GET" || req.method === "HEAD") return serveStatic(url.pathname, res);
  send(res, 404, { error: "Not found" });
});

server.listen(PORT, () => {
  setImmediate(() => { try { places.load(); } catch (e) { console.error("Could not load data/places.json:", e.message); } });
  console.log(`FareScout running at http://localhost:${PORT}`);
  console.log(DEMO ? "DEMO MODE: no IGNAV_API_KEY set, showing sample fares." : `LIVE MODE: searching real fares via Ignav (market ${MARKET}${THIRD_PARTY ? ", travel sites included" : ", airlines only"}).`);
});
