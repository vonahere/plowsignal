# PlowSignal

Snow and ice outlook by US zip code, for snow contractors. Plain HTML, CSS and JavaScript: no build step.

- **Run:** open `index.html` in a browser, or host the folder on any static host.
- **Local server (Windows, nothing to install):** `powershell -ExecutionPolicy Bypass -File tools/serve.ps1`, then open http://localhost:8080
- **Test:** open `tests/index.html`.

## Data

| What | Source |
|---|---|
| Traditional models: NBM, HRRR, RRFS, GFS, ECMWF IFS, GEM, ICON | Open-Meteo |
| AI models: AIFS (ECMWF), AIGFS (NOAA), WeatherNext 3 (Google, run average) | Open-Meteo |
| Chance of reaching the trigger: ECMWF ENS, GEFS, AIFS ENS, AIGEFS, WeatherNext 2 | Open-Meteo ensemble API |
| Alerts, official snow and ice amounts | National Weather Service |
| Zip lookup | Zippopotam.us |

## Before a commercial launch

Open-Meteo's free API is for non-commercial use. A commercial site needs a paid plan, and its key must stay on a server: point the URLs in `js/config.js` at a small proxy that adds it.

## How it works

`js/engine.js` holds the forecast math, `js/app.js` loads data and draws the page, and `js/config.js` lists the models. A model counts toward a total only if it covers the whole time frame.
