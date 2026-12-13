# Starship Lander

## Play online

**Starship Launch Game 2** is a free rocket launch and landing game you can play in your web browser (desktop or mobile) or on Android. Launch Starship to orbit, deploy Starlink, catch the booster on the launch tower, land the ship and race the clock on the global leaderboard.

- ▶ **Play free in your browser:** https://crackerjax3.github.io/Starship-Game/
- 📖 **How to play (controls, tips, FAQ):** https://crackerjax3.github.io/Starship-Game/how-to-play/
- 🤖 **Android app on Google Play:** https://play.google.com/store/apps/details?id=com.crackerjax3.starshiplander
- 👤 **More by Jackson Yuen:** https://jaxyuen.com/

Suggested GitHub repo description: *Free browser rocket landing game – launch Starship to orbit, deploy Starlink, catch the booster and land the ship. Unofficial fan game (Vite + Canvas, Capacitor for Android).*

Unofficial fan game. Not affiliated with SpaceX.

## About

A Lunar Lander-style game where you launch a Starship to orbit, deploy Starlink satellites, and bring both the booster and the upper stage back to be caught on the launch tower. Attempt the landing flip maneuver, race the clock, and climb the global leaderboard.

Created by **Jackson Yuen** ([SUBOTIX](https://github.com/CrackerJax3)).

> Unofficial fan game. Not affiliated with, endorsed by, or connected to SpaceX. SpaceX and Starship are trademarks of Space Exploration Technologies Corp.

<img src="docs/screenshot.png" alt="Screenshot showing the Starship launching" title="Starship Lander" width="640">

## Features

- Booster and Starship separation
- Starlink deployment checkpoint and booster-catch checkpoint
- Land both stages to win
- Global leaderboard with best times and flight counts
- Android app (Capacitor) with AdMob ads and a one-time "remove ads" purchase

## Run it

```sh
npm i
npm run dev
```

Android build:

```sh
npm run build
npx cap sync android
cd android && ./gradlew bundleRelease
```

## Setup notes

- **Leaderboard rules:** paste `firestore.rules` into Firebase console, Firestore Database, Rules. It rejects junk names and impossible times. Keep `MIN_TIME_MS` in `leaderboard.js` and the 10000 in the rules in sync.
- **Analytics:** create a Measurement Protocol API secret in GA4 (Admin, Data streams, your stream) and set `API_SECRET` in `analytics.js`. Until then analytics does nothing.
- **Ads:** set `USE_TEST_ADS = true` in `admob.js` while developing.
- **SEO / web build:** `vite.config.js` builds two pages, the game (`index.html`) and a static `how-to-play/index.html`. Share image `public/og-image.jpg` (1200x630, source in `docs/og-card.html`), icons + `public/manifest.webmanifest`, `public/sitemap.xml` (submit `https://crackerjax3.github.io/Starship-Game/sitemap.xml` in Google Search Console; a project site can't serve a root `robots.txt`). Links marked `class="web-only"` (Play store) are hidden inside the Capacitor app. `tests/seo.test.js` checks the tags.

## Origins

The project began from an open-source Starship lander prototype by Matt-DESTROYER (a Replit bounty project). The game as it stands today is largely original work.

## Todo

- Use state transitions for stages; clean up add/remove EventListeners
- Extract input/control from the ship class
- Add instructions for mobile/touch
- Cosmetic purchases and a web-portal build
- iOS build
