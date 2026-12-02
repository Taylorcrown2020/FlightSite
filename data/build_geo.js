// Builds data/places.json for FareScout's city and airport search.
// Airports: OurAirports (public domain). Cities: GeoNames via all-the-cities (CC BY 4.0).
const fs = require("fs");
function parseCSV(text) {
  const rows = []; let row = [], f = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(f); f = ""; }
    else if (c === "\n") { row.push(f); rows.push(row); row = []; f = ""; }
    else if (c !== "\r") f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  const head = rows.shift();
  return rows.filter((r) => r.length === head.length).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}
const countries = {};
for (const c of parseCSV(fs.readFileSync("countries.csv", "utf8"))) countries[c.code] = c.name;
const RANK = { large_airport: 0, medium_airport: 1, small_airport: 2 };
const airports = parseCSV(fs.readFileSync("airports.csv", "utf8"))
  .filter((r) => /^[A-Z]{3}$/.test(r.iata_code) && r.scheduled_service === "yes" && r.type in RANK)
  .map((r) => [
    r.iata_code,
    r.name.replace(/\s+Airport$/i, "").trim(),
    (r.municipality || "").split(/\s*[(,]/)[0].trim(),
    r.iso_region.split("-")[1] || "",
    r.iso_country,
    +(+r.latitude_deg).toFixed(4),
    +(+r.longitude_deg).toFixed(4),
    RANK[r.type],
  ]);
const seen = new Set();
const uniq = airports.filter((a) => (seen.has(a[0]) ? false : (seen.add(a[0]), true)));
const cities = require("all-the-cities")
  .filter((c) => c.population >= (c.country === "US" ? 1000 : 5000) || /^PPLC/.test(c.featureCode))
  .map((c) => [c.name, c.country === "US" ? c.adminCode : "", c.country, +c.loc.coordinates[1].toFixed(3), +c.loc.coordinates[0].toFixed(3), c.population]);
fs.writeFileSync(require("path").join(__dirname, "places.json"), JSON.stringify({ airports: uniq, cities, countries }));
console.log("airports", uniq.length, "cities", cities.length);
