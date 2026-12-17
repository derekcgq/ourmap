# ourmap · 一起去的地图

A private, bilingual map of places to go together. Static page on GitHub Pages; places and photos live in Supabase behind a shared passcode.

- `index.html`, `style.css`, `app.js`: the page
- `config.js`: project address, public key and login name
- `guide.js`: sights and local food used for nearby ideas
- `vendor/`: MapLibre GL and supabase-js, bundled so the page needs no CDN

Map © OpenStreetMap contributors, OpenMapTiles, OpenFreeMap. Place search by Nominatim. Descriptions and default pictures from Wikipedia.

Two Supabase Edge Functions hold the private keys: `ourmap-photos` (Pexels) and `ourmap-ask` (AI suggestions). Both only answer signed-in members and have daily limits.

Photos provided by [Pexels](https://www.pexels.com) where credited.

Never commit the passcode, or any Supabase secret key, to this repo.
