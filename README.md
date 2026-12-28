# ourmap · 一起去的地图

A private, bilingual (Chinese and English) map of places to go together. A static page on GitHub Pages; places, notes, photos and videos live in Supabase behind a shared passcode.

## What it does

- Street map with Chinese and English place names; pins coloured by group: been there together, each person's favourites, each person's "been there", want to go together, nearby trips
- Place cards with Wikipedia descriptions, a photo gallery (Wikipedia and reviewed Wikimedia Commons photos), and your own photos and videos, with a full-screen viewer
- Add one place by search or by tapping the map, or paste a whole list; nearby sights and local food for each place
- Search box that also hands a question to the reader's own Claude, at no extra cost
- Our story (故事 tab): every moment in date order with photos; more than one visit per place; each person writes their own memory of the same moment; moments that aren't a place; milestones with a star
- Day counter and countdown to the next 100-day mark or anniversary; an "on this day" card once a day
- Time capsule letters, sealed on the server until the day they open
- Keepsake: the whole story as a printable page, saved as PDF from the print menu
- What's new: a card after opening the map listing what the other person added, a short note while it is open, and a dot on the Story tab
- Email alerts (optional): a short summary every 15 minutes, set per person in settings. Sent through a Gmail account made just for the map: turn on 2-Step Verification, create an app password, then in the Supabase SQL editor run `update ourmap_private.mail set from_email = '<that Gmail>', api_key = '<its app password>';`. Never put the password in this repo.
- Works as a phone app: add it to the Home Screen (manifest.webmanifest, icons/, sw.js). Phone notifications (Web Push) for the other person's changes, turned on per phone in settings; on iPhone they need the Home Screen app and iOS 16.4 or later
- Photos get a small preview copy for faster loading; older photos get theirs gradually
- Backup: settings, then Download a backup, saves a .zip with every photo and video, data.json, and a readable text of the whole story
- Easy place search: results as you type with Singapore first, paste a Google Maps / Apple Maps / Amap link, or "I'm here" for the current spot; a Chinese name is also searched in English
- Translation: names and notes saved in one language get the other filled in; a Translate button under each memory and message (ourmap-tools)
- Messages to each other (💬 at the top) as a conversation: photos, videos, tappable links with YouTube previews, unread count and "read" marks
- One-time welcome message for one person, with an optional YouTube video
- Settings: names, who is using this phone, change passcode, lock

## Files

- `index.html`, `style.css`, `app.js`: the page
- `guide.js`: hand-written sights and local food used for nearby ideas
- `config.js`: project address, public key and login name (public by design; the database rules allow nothing until signed in)
- `vendor/`: MapLibre GL and supabase-js, bundled so the page needs no CDN
- `supabase/migrations/`: the database setup, in order
- `supabase/functions/`: `ourmap-notify` (email summaries), `ourmap-push` (phone notifications), `ourmap-tools` (map links and translation), and two optional services (`ourmap-photos` for Pexels, `ourmap-ask` for in-page AI). Both stay idle unless a key is added, only answer signed-in members, and have daily limits.

## Privacy

Places, notes, photos and videos are not in this repo. Never commit the passcode, a Supabase secret key or any API key here.

## Credits

Map © OpenStreetMap contributors, OpenMapTiles, OpenFreeMap. Place search by Nominatim. Descriptions and photos from Wikipedia and Wikimedia Commons, credited on each photo.
