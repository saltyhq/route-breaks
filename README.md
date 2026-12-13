# Route Breaks

**v4 (peak season):** day/night theme that flips at sunrise/sunset, hero timer with *to go* / *done* stop counts, breaks spaced from the first stop (default 45 min after start) across a 12 h shift (10/11/12 h and 30/45/60 min in Settings), nearby deli / pizza / gas / grocery that opens itself 30 min before each break (OpenStreetMap via Overpass, Nominatim fallback), a clean RainViewer rain radar (last ~50 min loop) with a RainViewer | Windy switch (saved in localStorage; the old IEM NEXRAD feed was removed) with Open-Meteo Now / +15 / +30 and a heavy-rain banner. Basemap: Esri Canvas gray (light/dark). The radar, nearby list and weather need signal; the break clock works offline. Heavy-rain alerts only fire while the app is open (iOS gives web apps no background push).

Glanceable break clock for a delivery route. One dark screen, huge countdown, three breaks split evenly by time and by stops. Built as a single static folder: no build step, no framework, works offline after the first load, and can be added to an iPhone Home Screen.

Light blue and dark blue theme. The big next-break countdown stays a clear light blue (night) or deep navy (day).

## Use it

1. Enter stops and a start time, then tap **Set**.
   - Two fields, numeric keypad: `200` and `730`
   - Or one field: `200 7:30` or `187 730`
2. Times from **5:00–11:59** are AM. Anything else is PM unless you type `am` or `pm`. `1730` is 5:30 PM. `400` is 4:00 PM.
3. The shift is **12 hours** (peak) with the first stop **45 minutes** after the start time; change both in Settings. Reopening the app restores the last route, the stop counter, and the form link.
4. Three breaks divide the shift into four equal time legs. Stops use the same split: each of the first three legs is `ceil(stops / 4)`, and the last leg is the remainder.
   - `200` at `7:30` → breaks at **10:00, 12:30, 3:00**, end **5:30 PM**, after stops **50 / 100 / 150**
   - `187` at `730` → after stops **47 / 94 / 141**, then **46** to finish
5. Tap **+** or **−** for the stop you just finished. The line under it says whether you are ahead or behind an even pace. You can also type the stop number.
6. **Van Mileage Form** opens the DSP daily van mileage / odometer form. Change the link in Settings, or tap **Use DSP mileage form** to put the default back.
7. **Add break alerts** downloads `route-breaks.ics` (or opens the share sheet). It has one event per break plus shift end. Each event alerts **10 minutes before** and **at the time**, on the phone’s clock. iOS Calendar shows those banners over Maps and music. The web app itself cannot post notifications while it is closed.
8. **Keep screen on** (Settings) uses the Screen Wake Lock while Breaks is open and visible. The tab title shows the countdown and updates once a minute.

Optional preview clock: add `?at=12:10` to freeze “now” so you can see a mid-route countdown. `?stops=200&start=7:30&stop=100` loads that route.

## Install on iPhone

Use **Safari**. Other browsers on iOS will not install a standalone app.

1. Deploy the folder to any **HTTPS** address (or use a computer on the same Wi-Fi with a trusted certificate). Local `http://` is not enough for an iPhone install.
2. Open the site in Safari.
3. Tap **Share** → **Add to Home Screen** → **Add**.
4. Open **Breaks** from the Home Screen. It runs full screen, including on an iPhone 16 Pro Max (440×956 pt).
5. The first open needs a network so the app can cache itself. After that it loads with no signal. Calendar alerts still fire from the Calendar app when Breaks is closed.
6. When you add alerts, open the `.ics` file and allow the events. Turn on notifications for the **Calendar** app if banners do not appear.

## Run locally

From this folder:

```bash
python3 -m http.server 8741 --bind 0.0.0.0
```

Open `http://127.0.0.1:8741/`. A service worker needs `http://localhost` or HTTPS. Opening `index.html` as a file will not cache or install.

Check the break math:

```bash
node test/plan.test.js
```

## Deploy

Copy this folder to any static HTTPS host. There is no build.

Paths are relative (`./index.html`, `./sw.js`, manifest `start_url` / `scope`), so the same folder works at the root of a domain or on a subpath such as GitHub Pages (`https://user.github.io/repo/`).

- **GitHub Pages:** push the folder as the Pages root (or the project site root). Do not set a custom base path in the files.
- **Netlify, Cloudflare Pages, Render static site, S3:** publish this directory. No build command. No rewrite rules required.
- Serve `index.html` for the folder URL. The service worker caches the app shell cache-first.

When you change HTML, CSS, JS, or icons, bump `CACHE` at the top of `sw.js` (for example `route-breaks-v2`). Phones keep the previous cache until that name changes.

## Files

| File | Role |
| --- | --- |
| `index.html` | The screen |
| `styles.css` | Dark layout, safe areas, 440px phone column |
| `app.js` | Input, countdown, storage, wake lock, `.ics` download |
| `break-plan.js` | Stop/time math and calendar text (no DOM) |
| `sw.js` | Offline cache |
| `manifest.webmanifest` | Home Screen install |
| `apple-touch-icon.png` | 180×180 iOS icon |
| `test/plan.test.js` | `200 7:30` and `187 730` |

## v12

- Landscape layout: two columns, everything fits one screen. -/+ sits far from Reset and Van Mileage Form.
- Food tab (restaurants, fast food, cafes, delis, bakeries) next to Gas and Grocery, with a menu button on each food row.
- Nearby refreshes every 10 minutes (or after moving about half a mile) and ranks by real road drive time (OSRM). "~" means a straight-line estimate.
- Collapsible Nearby, Radar and Route & settings, state remembered. Rain Now/+15/+30 stays visible while Radar is collapsed.
- Done / Left / Packages tracking updates on every tap. Stats menu graphs stops and packages per shift (stored on the phone only).
