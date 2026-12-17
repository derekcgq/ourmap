# ourmap · 一起去的地图

A private, bilingual map of places to go together. Static page on GitHub Pages; places and photos live in Supabase behind a shared passcode.

- `index.html`, `style.css`, `app.js`: the page
- `config.js`: project address, public key and login name
- `guide.js`: sights and local food used for nearby ideas
- `vendor/`: MapLibre GL and supabase-js, bundled so the page needs no CDN

Map © OpenStreetMap contributors, OpenMapTiles, OpenFreeMap. Place search by Nominatim. Descriptions and default pictures from Wikipedia.

"Ask AI" opens the reader's own Claude with the question filled in, so the page itself has no AI cost. Two optional Supabase Edge Functions (`ourmap-photos`, `ourmap-ask`) stay idle unless a key is added; both only answer signed-in members and have daily limits.

Photo galleries come from reviewed images on Wikimedia Commons, credited on each photo.

Never commit the passcode, or any Supabase secret key, to this repo.
