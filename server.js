// Flight Price Checker
// Tiny server: serves the page and forwards searches to the Duffel API
// so your API key never reaches the browser. No npm install needed (Node 18+).

const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = process.env.PORT || 3000;
const DUFFEL_KEY = process.env.DUFFEL_API_KEY || "";
const DUFFEL_BASE = process.env.DUFFEL_BASE || "https://api.duffel.com";
const APP_PIN = process.env.APP_PIN || ""; // optional: require a PIN to search
const DEMO = !DUFFEL_KEY;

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
  return errors;
}

// Turn a Duffel offer into the small shape the page needs.
function simplify(offer) {
  return {
    id: offer.id,
    price: Number(offer.total_amount),
    currency: offer.total_currency,
    airline: offer.owner && offer.owner.name,
    airlineCode: offer.owner && offer.owner.iata_code,
    logo: (offer.owner && (offer.owner.logo_symbol_url || offer.owner.logo_lockup_url)) || null,
    slices: (offer.slices || []).map((s) => {
      const segs = s.segments || [];
      const first = segs[0] || {};
      const last = segs[segs.length - 1] || {};
      return {
        from: s.origin && s.origin.iata_code,
        to: s.destination && s.destination.iata_code,
        departAt: first.departing_at,
        arriveAt: last.arriving_at,
        duration: s.duration,
        stops: Math.max(segs.length - 1, 0),
        via: segs.slice(0, -1).map((g) => g.destination && g.destination.iata_code),
        flights: segs.map(
          (g) => `${(g.marketing_carrier && g.marketing_carrier.iata_code) || ""}${g.marketing_carrier_flight_number || ""}`
        ),
        fareBrand: s.fare_brand_name || null,
      };
    }),
  };
}

async function searchDuffel(q) {
  const slices = [{ origin: q.origin, destination: q.destination, departure_date: q.departDate }];
  if (q.returnDate) slices.push({ origin: q.destination, destination: q.origin, departure_date: q.returnDate });

  const body = {
    data: {
      slices,
      passengers: Array.from({ length: q.adults }, () => ({ type: "adult" })),
      cabin_class: q.cabin,
      ...(q.nonstop ? { max_connections: 0 } : {}),
    },
  };

  const r = await fetch(`${DUFFEL_BASE}/air/offer_requests?return_offers=true&supplier_timeout=20000`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${DUFFEL_KEY}`,
      "Duffel-Version": "v2",
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(body),
  });

  const json = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = (json.errors && json.errors.map((e) => e.message).join(" ")) || `Duffel returned ${r.status}`;
    const err = new Error(msg);
    err.status = r.status;
    throw err;
  }
  const offers = ((json.data && json.data.offers) || []).map(simplify);
  offers.sort((a, b) => a.price - b.price);
  return offers;
}

// Sample results so you can see the page work before you have a key.
function demoOffers(q) {
  const pad = (n) => String(n).padStart(2, "0");
  const t = (h, m) => `${q.departDate}T${pad(h)}:${pad(m)}:00`;
  const mk = (airline, code, price, dep, arr, stops, brand, via) => ({
    id: `demo_${code}_${price}`,
    price,
    currency: "USD",
    airline,
    airlineCode: code,
    slices: [
      {
        from: q.origin, to: q.destination, departAt: dep, arriveAt: arr,
        duration: null, stops, via: via ? [via] : [], flights: [`${code}${100 + Math.round(price) % 900}`], fareBrand: brand,
      },
    ],
  });
  return [
    mk("Spirit Airlines", "NK", 142.4, t(6, 5), t(7, 40), 0, "Spirit Basic", null),
    mk("American Airlines", "AA", 188.9, t(7, 15), t(8, 55), 0, "Basic Economy", null),
    mk("Delta Air Lines", "DL", 231.3, t(9, 30), t(13, 50), 1, "Main Cabin", "ATL"),
    mk("American Airlines", "AA", 246.9, t(12, 0), t(13, 40), 0, "Main Cabin", null),
    mk("United Airlines", "UA", 259.0, t(14, 20), t(18, 5), 1, "Economy", "DEN"),
    mk("Alaska Airlines", "AS", 301.6, t(17, 45), t(19, 20), 0, "Main", null),
  ].map((o) => ({ ...o, price: Math.round(o.price * q.adults * 100) / 100 }));
}

async function handleSearch(req, res) {
  let q;
  try {
    q = JSON.parse(await readBody(req));
  } catch {
    return send(res, 400, { error: "Bad request." });
  }
  if (APP_PIN && q.pin !== APP_PIN) return send(res, 401, { error: "Wrong PIN." });

  const errors = validate(q);
  if (errors.length) return send(res, 400, { error: errors.join(" ") });

  try {
    const offers = DEMO ? demoOffers(q) : await searchDuffel(q);
    send(res, 200, { demo: DEMO, offers: offers.slice(0, 50), searchedAt: new Date().toISOString() });
  } catch (e) {
    console.error("Search failed:", e.message);
    send(res, e.status === 401 ? 500 : 502, {
      error: e.status === 401 ? "The server's Duffel API key was rejected. Check DUFFEL_API_KEY." : `Search failed: ${e.message}`,
    });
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
  if (req.method === "GET" && url.pathname === "/api/config")
    return send(res, 200, { demo: DEMO, pinRequired: !!APP_PIN });

  if (req.method === "GET" || req.method === "HEAD") return serveStatic(url.pathname, res);
  send(res, 404, { error: "Not found" });
});

server.listen(PORT, () => {
  console.log(`Flight Price Checker running at http://localhost:${PORT}`);
  console.log(DEMO ? "DEMO MODE: no DUFFEL_API_KEY set, showing sample fares." : "LIVE MODE: searching real fares via Duffel.");
});
