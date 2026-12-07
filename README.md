# Math Arcade 2.0

Fast mental-math arcade for phones. Vanilla HTML/CSS/JS (ES modules), no build step, works offline, ready to wrap for Google Play.

**Modes:** Blitz (clock + 3 lives + combos), Zen (no pressure, pixel cat), Duel (2 players, one phone), Daily Challenge (same 10 questions for everyone, shareable result).

## Run it

```bash
npm start          # or: python3 -m http.server 8080
npm test           # engine + storage unit tests (Node 20+)
npm run test:e2e   # browser tests incl. a mocked-Firebase online flow (pip install playwright)
```
Open `http://localhost:8080/?debug` (the service worker is skipped on localhost; add `?sw=1` to test it).

## Project layout

```
index.html            all screens (markup only)
css/                  theme.css = 8 palettes + fonts, app.css = components
js/engine/            pure game logic (no DOM): problems, run rules, duel, seeded RNG
js/screens/           one file per screen
js/                   store (local-first save), audio (synth SFX), fx, router, cloud (Firebase)
tests/                unit tests (+ e2e/ browser tests)
tools/make-sprite.py  regenerates the pixel icon sprite inside index.html
database.rules.json   Firebase Realtime Database rules (DEPLOY THESE)
```

## Question types and progression
Each level unlocks one idea, and everything unlocked stays in the mix. Every newly reached level opens with the type it unlocks.

| Level | Unlocks | Format / answer buttons |
|---|---|---|
| 1 | Addition | number, 4 buttons |
| 2 | Multiplication | number, 4 buttons |
| 3 | Division, subtraction with negative results | number, 4 buttons |
| 4 | Find the Incorrect Equation | 4 selectable equations |
| 5 | Number sequences (and missing-number `7 + ? = 12`) | 4 number buttons |
| 6 | Equation comparison | 3 buttons: `>` `=` `<` |
| 7 | Powers (squares, cubes, powers of 2) | number |
| 8 | Square roots | number |
| 9 | Brackets and order of operations | number |
| 10-12 | Combinations of everything above, richer each level | number |

Every problem carries `format` (`number`, `sequence`, `equations`, `compare`) plus `choices`, `correctIndex` and format metadata (`seq`/`hole`/`rule`, `valid[]`, `left`/`right`/`relation`), so the UI draws it and shows the right buttons with no special cases: `renderQuestion` and `setChoices` in `js/util.js`. Single-operation Blitz modes (Addition, Subtraction, ...) stay number-only, and Duel only deals number questions (its layout has four number buttons per side).

Sequences (`js/engine/sequences.js`) are generated from a named rule and then proven unambiguous: every other value for the hidden term is tried, and none may complete the sequence into any known pattern (arithmetic, geometric, quadratic, cubic, alternating steps, Fibonacci-style, affine, interleaved).

## Store: frames and profile cards
Coins (earned with XP) buy cosmetics. The Store is one scrolling page with a titled section per kind of item (add a section in `SECTIONS` in `js/screens/store.js` to add a new kind):
- **Frames** decorate your avatar (Neon Edge, Frostbite, Gold Rush, Aurora, Prismatic).
- **Profile cards** restyle your whole row in Ranks and in Friends: Neon Grid, Snowdrift, Gold Ledger, Northern Lights, Crystal Prism. Each one reuses the look of a frame (neon glow, snowflakes, coins, aurora sparkles and curtain, the prism gem), and a frame and a card can be worn together.

Cards travel the same way frames do: `profile.card` in the store, `card` on your leaderboard entries and public profile, validated in `database.rules.json` and cleaned with `cleanCard` when read back. Styles are in `css/app.css` (`[data-card="..."]`); the catalog is `CARDS` in `js/shop.js`. **Deploy the updated `database.rules.json` before the new version**; until then the app still works (a rejected `card` field falls back to saving without it), but other players cannot see your card. Both frame and card animations stop when the device asks for reduced motion.

## Achievements
Rules live in `js/achievements.js` (catalog, thresholds, `evaluate`), the UI in `js/screens/achievements.js` (a panel on the Profile with three pinned medals, and a sheet listing everything).
- **Blitz**: The Adder / Subtractor / Multiplier / Divider / Polymath, one per mode. Bronze 100, Silver 500, Gold 1000 cumulative correct answers in that mode (`BLITZ_TIERS`; counted per mode in `profile.modeCorrect`, Blitz runs only). Platinum needs Gold plus the top 1% of that mode's leaderboard once at least 100 players are on it (`PLATINUM`), checked online by `js/achievementsync.js`.
- **The Streaker** (Daily Challenge 30 days in a row), **The Collector** (every Store item), **The Absolute** (every other live achievement and level 100). The four Elo ones are in the catalog with `live: false`; set `live: true` when online 1v1 exists and The Absolute will require them too.
- Every achievement name is a title: Blitz ones unlock it at Platinum, the others when earned. Earned tiers never go away and sync with max-merge (`profile.ach`). The title worn and the pinned medals are choices, so the newest copy wins.
- Public data: `ach`, `showcase` and `achTitle` on `publicProfiles/<uid>`. **Deploy the updated `database.rules.json`**; until then the app still works (the profile publishes without those fields) but other players will not see your medals.

## Themes
Free themes are in `js/config.js` (`THEMES`) with their palettes in `css/theme.css`. Bought themes (`THEME_ITEMS` in `js/shop.js`, currently **Notebook**, 1,500 coins, **Space**, 1,800 coins, **Winter**, 1,600 coins, **Candy**, 1,700 coins, and **Gothic**, 1,900 coins) are owned like frames and cards and then picked in the Store or Settings; the chosen theme is a device setting, and a bought theme you do not own shows the default instead. Notebook = the light palette on a ruled page with a red margin, the Gochi Hand font (OFL licence in `assets/fonts/`), an index-card problem window with red-pen check and cross marks, a yellow highlighter behind the title and section headings, and borders drawn with an SVG crayon stroke used as `border-image` (browsers without it fall back to a plain border). Space = a deep-void palette with ion-cyan and sun-amber, a two-layer starfield with a slowly twinkling third layer, nebula washes, a planet rising over the bottom edge, and a cockpit-style problem window with corner brackets that turn green or red on an answer (all in the `Space theme` block at the end of `css/app.css`). It reuses the bundled Jersey 25 font for display text. Winter = a light snowy-day palette (ice-blue sky, glacier-blue ink, berry accent), three layers of falling snow (they stop with Visual effects off), pine trees and a snow drift on the horizon, frosted panels, and a problem window capped with snow (the `Winter theme` block in `css/app.css`). Candy = a cotton-candy pink light palette with grape and mint accents, sprinkles that fall slowly (they stop with Visual effects off), pink icing dripping from the top edge, gumdrop buttons, and a glossy problem window (the `Candy theme` block in `css/app.css`). Gothic = a black-and-white palette (near-black, bone white and greys; only the right/wrong answer colours stay coloured), a damask lattice, skulls and bats that drift up in place of the maths symbols (a plus sign would read as a cross, so the drifting glyphs are hidden), a cobweb in the top corner, thorny vines along the bottom, and a double white frame with a small skull in each corner of the problem window (the `Gothic theme` block in `css/app.css`). The theme deliberately has no crosses or religious symbols. To add another bought theme: add it to `THEME_ITEMS` and `ALL_THEME_IDS`, its tokens to `theme.css`, and its id to the `theme` rule in `database.rules.json`. It also counts towards The Collector.

## Tuning the game
Everything balance-related is in `js/engine/run.js` (`RULES`: start time, lives, `levelSteps` = correct answers per level, time bonus per level and per format, Daily levels, Zen range) and the tables at the top of `js/engine/problems.js` (`TYPES` unlock levels and weights, number ranges). Difficulty rises through new concepts and multi-step questions, not bigger numbers (no operand above ~260).

## Firebase (accounts + leaderboard)
1. Firebase console, Realtime Database, Rules: paste `database.rules.json` and publish. Without it the leaderboard will not work (and old rules may expose user emails).
2. Authentication: enable Email/Password.
3. Recommended: restrict the API key (Google Cloud console) and enable App Check.
4. Scores are client-submitted, so a determined cheater can post fake scores. Fine for a casual board; for competitive play validate on the server (Cloud Functions).

Data layout: `users/<uid>/profile`, `usernames/<name>`, `leaderboard/<mode>/<uid> = {name, score}` (modes: mix, add, sub, mul, div).

## Releasing on Google Play (Capacitor)
```bash
npm i @capacitor/core @capacitor/cli @capacitor/android
npx cap init "Math Arcade" com.yourname.matharcade --web-dir .
npx cap add android && npx cap sync
npx cap open android      # build the signed AAB in Android Studio
```
Checklist: [ ] fill the placeholders in `privacy.html` and host it (the store listing needs the URL) [ ] Data safety form: email + name collected, deletable in-app [ ] 512px icon is `assets/icons/icon-512.png`; screenshots and feature graphic are in `store/` [ ] confirm you own the rights to `assets/audio/*.mp3` (ambient loops) [ ] bump `VERSION` in `js/config.js` and `service-worker.js` each release.

## Online duels (friends)
Challenge a friend from **Friends > DUEL**. The friend sees a pop-up on any menu screen (never in the middle of a game), accepts, and both phones count down 3-2-1-GO from the same server time. Rules are the local Duel's: one shared problem, first correct answer scores, a wrong answer costs a point and locks you out for a second, first to the target wins.

How it works (no server code, only the Realtime Database):
- `duelInvites/<friend>/<you>` is the invite (name, room, time, target); `duelRooms/<room>` holds `{host, guest, names, seed, target, status, created, t0, ev, left}`. Only friends can invite each other, and only the two players can read or write a room (see `database.rules.json`, scenarios in `tests/rules/scenarios.mjs`).
- Every tap is one small event in `duelRooms/<room>/ev`: `{u, n (problem number), i (button), t (server time)}`. **Both phones replay the whole list, in order of server time, through the same `DuelEngine` on the same seed** (`js/engine/duelsync.js`), so they always agree on who scored. A tap about a problem that is already over is ignored, so when two players tap at nearly the same moment the earlier server time wins. Nothing else has to be kept in step.
- `js/screens/duelonline.js` draws whatever the replay says; `js/duelroom.js` has the shared constants (invite lifetime 2 min, lock-out 1 s, disconnect grace 10 s).
- **Rematch:** the result sheet has REMATCH. It sends a fresh invite (new room, new seed) to the same friend. If they asked first the button becomes ACCEPT REMATCH; if both ask at once the player with the smaller id keeps hosting and the other accepts (`keepsHostingRematch`). Leaving withdraws or turns down a pending rematch, and a friend who has left switches the button off.
- **Online dots:** `presence/<uid>` is `true` while the app is open and in view (it is cleared by `onDisconnect`, when the app goes to the background, and on sign-out). Only that player's friends can read it. The Friends list shows a green dot, and DUEL is solid for friends who are around and quiet for the rest (it still works for them: they may just be hiding). **Settings > Show when I'm online** turns it off; the player still gets duel invites. `privacy.html` says all this.
- Leaving: the back button asks first and forfeits. A dropped connection flags you as "left" through `onDisconnect`; your opponent sees "lost connection" and you have 10 seconds to come back before you forfeit.

Limits to know about:
- It is for friends, not ranked play. **Answers are not checked by a server**, so a player who reads the code can work out the answers from the seed. That is fine between friends; ranked or random matchmaking needs a Cloud Function that holds the answers (needs the pay-as-you-go plan).
- There are no push notifications: your friend has to have the app open to see the invite (it expires after 2 minutes).
- Rooms are deleted when the second player leaves; a room left behind by a crash stays in the database until someone clears it.
- Duels do not change Elo or the leaderboard; they count in the "duel games" stat only.

Tests: `tests/duelsync.test.mjs` (replay, races, ordering), the rules scenarios, and `python3 tests/e2e/duel_online.py` (the whole flow against the mocked Firebase, with the other player scripted).
