# FareScout

A flight price site. People search live fares from airlines and travel sites (through the Ignav flight prices API), press Book to see who sells each fare, and can add any price they were quoted (a travel site, an agent, a company booking tool) to see right away if there is a cheaper flight.

"FareScout" is a placeholder name. Search the files in `public/` for `Fare<em>Scout</em>` and `FareScout` to rename it.

## Pages

| Page | What it is |
|---|---|
| `index.html` | Home: video panel with sticker photos, airline logo carousel, showcases, destination slider, traveler cards, guides |
| `flights.html` | The search. Results show on this page, and the address bar always holds the search so it can be shared |
| `airlines.html` | Airlines we search, with logos, plus a note on Southwest |
| `how-it-works.html` | Steps, how to read results, what the site does and does not do |
| `travel-tips.html` | Guides: why prices differ, direct airline fares (NDC), basic economy, when to check, booking for work |
| `business.html` | For work travel and travel teams |
| `about.html` | About the site |
| `help.html` | FAQ |

Links like `flights.html?destination=ORD` prefill the search. A full link such as `flights.html?origin=DFW&destination=LAX&depart=2026-12-14&return=2026-12-17&quote=245` runs the search as soon as the page opens.

## Try it now (sample data, no key needed)

```
node server.js
```

Open http://localhost:3000. With no API key set it runs in demo mode with made up fares.

## Turn on real prices

1. Sign up at https://ignav.com and copy your API key. No card or ID check is needed. You get 1,000 free requests, then it is pay as you go.
2. Run it with the key:

```
IGNAV_API_KEY=your_key_here node server.js
```

What uses a request: each new search is one request, and each time someone presses **Book** on a fare is one more. The same search repeated within 10 minutes is served from memory and costs nothing. Lookups where no booking link exists are not charged.

Prices are the total for everyone in the search, taxes included. Tick **Include a carry on bag** and Ignav adds the estimated bag fee to fares that charge for one, so a cheap fare without a carry on doesn't look better than it is.

## Put it online (Render)

Push this folder to GitHub. In your Render service go to **Environment**, delete `DUFFEL_API_KEY` if it is still there, add `IGNAV_API_KEY` with your key, and save. Render redeploys on its own. Add `APP_PIN` too if you want to stop strangers from spending your search credits.

## City and airport search

The From and To fields take a city, a town, an airport name or a code. Type "Dallas", "Forney TX", "heathrow" or "DFW" and pick from the list; for a town without an airport it shows the closest ones with the distance. This runs on your own server from `data/places.json` (`places.js` does the matching), so it is instant and never uses Ignav credits.

* Airports: OurAirports (public domain), only airports with scheduled flights.
* Cities: GeoNames (CC BY 4.0), every US town over 1,000 people and towns over 5,000 elsewhere. The footer credits both.

To refresh the data, download `airports.csv` and `countries.csv` from github.com/davidmegginson/ourairports-data into a folder, run `npm install all-the-cities` there, copy in `data/build_geo.js`, and run `node build_geo.js`. You only need to do this once in a while.

## Airline logos

The logo strips and the Airlines page use real logo files in `public/assets/logos/`: a color version (`AA.png`) and a white version for the dark hero (`AA-w.png`). If one ever fails to load, the page falls back to a hosted copy, then to the airline name.

## Photos, video and logos

* **Photos** load from Unsplash (free to use, including commercially, no attribution required). The site credits Unsplash in the footer anyway. If you would rather host them yourself, download each one and swap the `images.unsplash.com` address for your own file.
* **Home hero.** The glowing light ribbons are drawn live in the browser, so there is no file to host. The floating screens on the right rotate through seven scenes; change how long each one stays with `data-hold` (in milliseconds) on each `lx-scene` in `index.html`. Two scenes play free Mixkit clips inside the card (flying above the clouds, and a plane landing). Each `<video>` there has a `data-hd` and `data-sd` address; phones get the smaller one. To host the clips yourself, download them into `public/assets/travel/` and point those two addresses at your files.
* **Airline logos in search results** load from a public airline logo library (assets.duffel.com), since results can show any airline. If one fails, the airline code shows instead.

## Settings

| Variable | What it does |
|---|---|
| `IGNAV_API_KEY` | Your Ignav key. Missing means demo mode. |
| `IGNAV_THIRD_PARTY` | `true` by default, which includes fares sold by travel sites like Expedia (often cheaper). Set `false` for airline sites only. |
| `IGNAV_MARKET` | Country for prices and currency. Default `US`. |
| `CACHE_MINUTES` | How long a repeat search is free. Default `10`. |
| `APP_PIN` | Optional. If set, the search asks for this PIN. |
| `PORT` | Port to listen on (Render sets this). |
