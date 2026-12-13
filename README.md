# Westerndle

A daily "-dle" guessing game for **Western University** campus buildings. Every
day there's a new mystery building. Each guess shows how close you are: the
campus zone, the building type, the year it was built, how big it is,
and the distance and compass direction to the answer.

- **Daily mode**: one building per day, 7 guesses, rolling over at midnight London, ON time. It tracks
  your streaks and win %, and shows how everyone else did.
- **📷 Photo mode**: a second daily puzzle that starts on a blurry close-up of
  a building and zooms out with every wrong guess. 5 guesses, with the
  first-letter hint after 3.
- **🔥 Endless mode**: buildings back to back with 3 guesses each and a new
  clue after every miss, no repeats within a run. One miss ends the run; your
  best streak is saved.
- **Clues**: the building's type is shown from the start; its zone unlocks
  after 2 misses, the decade it was built after 4, and its first letter after 5.
- **Map**: the end screen maps the answer and all your guesses.
- **Facts**: after a game, a "Did you know?" card shows facts about the building,
  each with a link to its source (Western's own walking-tour guide). Stories
  students tell that can't be verified are kept apart in a dashed
  "Students say · Not verified" card.
- **Friend challenges**: the shared link carries your score. Whoever opens it
  sees "A friend got Daily #102 in 4/7. Can you beat that?" and, afterwards,
  how they did against you.
- **How to play**: a four-step walkthrough with an example guess, shown on a
  player's first game.
- **Share**: a spoiler-free emoji grid, Wordle-style.

*Fan-made. Not affiliated with or endorsed by Western University.*

## How this was built

Westerndle was built together with [Claude Code](https://claude.com/claude-code),
an AI coding assistant.

## Technical highlights

- Three game modes: a daily puzzle, a photo mode that starts on a blurry
  close-up and zooms out after each miss, and an endless mode with streak
  tracking.
- React + TypeScript frontend with a Leaflet map that plots your guesses
  against the answer, plus a spoiler-free emoji share grid.
- FastAPI backend that scores every guess on the server, so the answer never
  reaches the browser and can't be found in devtools.
- Daily schedule shuffled with a secret seed, so every building comes up once
  per cycle in an order that can't be predicted. Each day's answer is recorded
  once chosen, so data changes can't alter a puzzle in progress.
- Stateless endless mode using HMAC-signed tokens: the server stores nothing
  per game and rejects tampered tokens.
- Distance and direction calculated with the haversine formula, with the
  bearing snapped to 8 compass points.
- Data for 61 campus buildings synced from OpenStreetMap, with photo crops
  generated on the server with Pillow.
- PostgreSQL for global per-puzzle stats, 80+ automated tests (pytest and
  Vitest), Docker and GitHub Actions CI, deployed on Render with a Neon
  database.

## Stack

| Layer | Tech |
|---|---|
| Frontend | React 18, TypeScript (strict), Tailwind CSS 4, Leaflet, Vite, Vitest |
| Backend | Python 3.13, FastAPI, SQLAlchemy 2, Pydantic, Pillow |
| Database | PostgreSQL 16 (SQLite works for quick local runs) |
| Testing | pytest (run against both SQLite and PostgreSQL), Vitest |
| Ops | Docker, Docker Compose, GitHub Actions CI |

### Design notes

- **The answer never reaches the browser early.** Guesses are scored on the
  server (`backend/app/game.py`). The browser only gets feedback, so you can't
  find the answer in devtools or the JS bundle.
- **Daily schedule.** The schedule is shuffled with a secret seed and has no
  repeats inside a cycle: every building comes up exactly once per cycle, and
  without `WESTERNDLE_SECRET` the order can't be predicted from the source
  (`backend/app/puzzle.py`).
- **Stateless endless rounds.** The answer travels with the client in an
  HMAC-signed, obfuscated token. The server stores nothing per game, and a
  token that has been tampered with is rejected.
- **Geometry.** Distance uses the haversine great-circle formula. Direction is
  the initial bearing, snapped to 8 compass points.
- **Photo crops are made on the server.** Pillow cuts each zoom level out of
  the photo (`backend/app/photo.py`), so the full picture never reaches the
  browser before the game ends. Photos live in `backend/data/photos`, not the
  public web folder, because their file names would give the answer away.
- **Global stats.** Finished daily games are stored in PostgreSQL and
  aggregated into a per-puzzle guess distribution.

## Accounts

Optional Google sign-in. Playing without an account always works.

- **How games work:** every player's daily and photo game is held by the server.
  It stores each guess, counts them itself, and decides won or lost, so the
  client's count is never trusted. Guests are identified by a random cookie; an
  account adds saved scores and sync. A game begun before midnight can be
  finished after it and counts for the day it was played.
- **What an account adds:** a game in progress follows you between devices, and
  one result per game per day is saved to a generic `scores` table
  (`user, game_key, puzzle_date, points, details, created_at`). Win = guesses left
  plus one (daily 1 to 7), loss = 0. Only a signed-in player's own game scores;
  guest games don't, and neither does a guest game claimed at sign-in. Endless is unscored.
- **Guest to account:** at sign-in the games this browser played as a guest become
  the account's (unscored), and the first sign-in imports the streaks and stats
  saved in the browser. They're clamped, stored in `imported_stats` (marked
  imported) and never written to `scores`, so a leaderboard built on `scores`
  can't include them.
- **Security:** the server checks Google's ID token (signature, audience, issuer,
  expiry, verified email) and sets a random `HttpOnly`, `SameSite=Lax` session
  cookie (`Secure` over https). Only a hash of it is stored. Browser requests from
  another site are refused. The older `/api/guess`, `/api/reveal`, `/api/hint` and
  `/api/clues` no longer serve daily or photo games (they trust a count sent by
  the client), and the photo endpoint only gives the zoom the server's own count
  has earned. Those endpoints still serve endless rounds.
- **Known limit:** someone determined can still clear their cookies, play throwaway
  guest games to learn the answer, then sign in and play it "fresh". It takes a
  script, which is why nothing public is built on scores yet. Before a public
  leaderboard, add rate limits and an account-age or sign-in-first rule.

**Run it with sign-in locally.** In Google Cloud Console, open the OAuth client and
add `http://localhost:8000` and `http://localhost:5173` under *Authorized
JavaScript origins* (and your Render address for production). Then:

```bash
cd backend && pip install -r requirements.txt
echo "GOOGLE_CLIENT_ID=<your client id>" > .env.local   # gitignored
uvicorn app.main:app --reload --env-file .env.local
```

```bash
cd frontend && npm install && npm run build   # serves at http://localhost:8000
```

Or use `npm run dev` for http://localhost:5173, which proxies `/api` to port 8000.
Without `GOOGLE_CLIENT_ID` the sign-in button is hidden.

## Arcadia game hub (optional)

Westerndle can report finished daily games to the Arcadia game hub so they count on its leaderboards. Nothing changes
for anyone who doesn't come from Arcadia, and the link is off unless both variables below are set.

- `ARCADIA_URL`: the hub's address, e.g. `https://arcadia-r7vd.onrender.com`.
- `ARCADIA_PARTNER_KEY`: a long random value, the same one set on the hub as `ARCADIA_PARTNER_KEY_WESTERNDLE`.

How it works: pressing Play on Arcadia opens Westerndle with `?arcadia=<token>`. The page keeps the token, removes it from
the address bar and sends it back as `X-Arcadia-Token`. When the player's daily game ends the server posts
`{token, raw (0-7), playKey (date), details}` to `ARCADIA_URL/api/partner/westerndle/score` with the key, retrying for a
couple of minutes if the hub is waking up. The token only says who is playing (the hub signs it, so Westerndle can't forge
it); the score never passes through the browser. `POST /api/arcadia/report` resends a finished game and is safe to repeat.
Photo mode and endless mode aren't reported. Known gap: someone could still learn the answer by playing before
opening Westerndle from Arcadia, the same gap described under Accounts.

## Feedback

Players can send feedback from the footer ("Send feedback"): a bug, wrong building info, an idea, or other. Messages are stored in the `feedback` table with the screen and puzzle they were sent from, and optionally a contact or the signed-in account's email. A hidden honeypot field and a limit of 5 messages per hour per sender keep spam down. Emails listed in the `ADMIN_EMAILS` environment variable (comma-separated; set it in the Render dashboard, never in the repo) see a "Feedback inbox" button in their account window.

## Put it online (free)

The app runs on [Render](https://render.com)'s free tier and the database on
[Neon](https://neon.com)'s free Postgres. Neither needs a credit card.

1. **Neon:** create a project and copy its connection string (it starts with
   `postgresql://`). Keep it private: it's the database password.
2. **Render:** choose **New → Blueprint** and pick this repo. Render reads
   `render.yaml` and sets everything up.
3. When Render asks for `DATABASE_URL`, paste the Neon connection string, then
   deploy.

Render's free instance sleeps after 15 minutes without visitors, so the first
visit after that takes about a minute to load.

## Run it on your computer

**With Docker** (starts PostgreSQL and the app together):

```bash
docker compose up --build
```

Then open http://localhost:8000.

**Without Docker**, run the backend and frontend in two terminals:

```bash
cd backend && pip install -r requirements-dev.txt && uvicorn app.main:app --reload
```

```bash
cd frontend && npm install && npm run dev
```

Then open the address the frontend prints (usually http://localhost:5173).
This uses a local SQLite file instead of PostgreSQL, so you don't need to
install a database. To use PostgreSQL, set
`DATABASE_URL=postgresql://user:pass@host/db` before starting the backend.

## Run the tests

```bash
cd backend && pytest
```

```bash
cd frontend && npm test && npm run typecheck
```

## Editing the building list

All buildings live in `backend/data/buildings.json`. The server rebuilds its
buildings table from that file on every start, so editing the file is all it
takes.

- **Coordinates** come from OpenStreetMap. Each building names its OSM feature
  in `osm_name`, and `python tools/osm_sync.py --fetch` (run from `backend/`)
  re-downloads and updates them. **Zones** (Core / North / South) are worked
  out from position by the same script.
- **Year built and size** come from [Western's Facilities Management building
  list](https://uwo.ca/fm/client_services/building_info.html): the original
  construction year and gross floor area. Each building names its entry in
  `fm_name`, and `python tools/fm_sync.py --fetch` re-downloads and updates
  them. Where Western lists no year or area (Lawson Hall, the Student Services
  Building, and the affiliated colleges) the value is `null`: the game shows a
  dashed **?** tile, which tells you nothing, and such a building is never the
  answer. A test requires every year and size to name its source.
- **Facts** live in `backend/data/facts.json`. Every fact must name a source
  from the file's `sources` list, a test checks that, and a fact that states a
  construction year is rejected (the Built tile already shows Western's year).
  `lore` holds student stories; each needs a `heard` note saying where it
  circulates, and it's always shown as not verified. Keep it suitable for a
  university audience.
- **Floor counts were dropped.** There's no public source for them (Western's
  floor plans are behind a staff login), so the old Floors tile became **Size**.
- **Type** is the game's own classification by a building's main use, not an
  official label.
- **Photos** are freely licensed, from Wikimedia Commons, and listed with
  their credits in `tools/photos.json`. `python tools/fetch_photos.py` (from
  `backend/`) downloads any that are missing into `backend/data/photos`. To add
  your own, put the image there and set `"photo"` (the file name),
  `"photo_credit"` and `"photo_source"`. Photo mode only uses buildings that
  have a photo. Use photos you took or ones with a free licence (e.g.
  Wikimedia Commons), and credit the photographer as the licence requires.
  A test fails if a photo is missing its credit.

## API

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/buildings` | Names and aliases for the autocomplete |
| GET | `/api/daily` | Today's puzzle number and the guess limit |
| POST | `/api/practice` | Start an endless or practice round (returns a token) |
| GET | `/api/yesterday` | Yesterday's daily answer, for the menu |
| POST | `/api/guess` | Score a guess |
| POST | `/api/clues` | Free clues unlocked so far |
| POST | `/api/hint` | First letter of the answer (after 5 guesses daily, 4 in photo mode) |
| POST | `/api/reveal` | Get the answer once all guesses are used |
| GET | `/api/photo/{puzzle}/{level}` | Photo-mode picture at a zoom level |
| GET | `/api/photos/{id}` | A building's full photo (end screen) |
| POST | `/api/auth/google`, `/api/auth/logout` · GET `/api/auth/config`, `/api/me` | Sign in and out, who am I |
| GET/POST | `/api/games`, `/api/games/{mode}/guess`, `/api/games/{mode}/hint` | Server-held daily and photo games (guests too) |
| GET/POST | `/api/me/stats`, `/api/me/import` | Account stats, one-time import |
| GET | `/api/stats/{puzzle}` | Global results for one puzzle |
