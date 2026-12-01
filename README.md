# FareScout

A flight price site. People search live fares across 300+ airlines (through Duffel) and can add any price they were quoted (a travel site, an agent, a company booking tool) to see right away if there is a cheaper flight.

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

1. Sign up at https://app.duffel.com/join and get a **live** access token (Duffel asks you to verify your account and add payment details first).
2. Run it with the key:

```
DUFFEL_API_KEY=duffel_live_xxx node server.js
```

## Put it online (Render)

Push this folder to GitHub, create a Render **Web Service** with start command `npm start`, and add `DUFFEL_API_KEY`. Add `APP_PIN` too if you want to stop strangers from running searches on your Duffel account.

## Photos, video and logos

* **Photos** load from Unsplash (free to use, including commercially, no attribution required). The site credits Unsplash in the footer anyway. If you would rather host them yourself, download each one and swap the `images.unsplash.com` address for your own file.
* **Hero videos** are five free Mixkit clips that play one after another with a crossfade and loop forever: flying above the clouds, a plane flying through clouds, a daytime takeoff, a plane landing in the distance, and the sky through a plane window. Each clip plays up to 9 seconds (change `data-seconds` on `#heroVideos` in `index.html`). To add, remove or reorder clips, edit the `data-clips` list right there. For production, download the clips into `public/assets/travel/` and point the list at your own files so the site does not depend on Mixkit's servers. Phones get the smaller version of each clip, and a clip that will not load is skipped.
* **Airline logos** are the official files Duffel publishes for its airlines. If one ever fails to load, the page tries `public/assets/logos/<IATA code>.svg`, then shows the airline name.

## Settings

| Variable | What it does |
|---|---|
| `DUFFEL_API_KEY` | Your Duffel token. Missing means demo mode. |
| `APP_PIN` | Optional. If set, the search asks for this PIN. |
| `PORT` | Port to listen on (Render sets this). |
"# FlightSite" 
