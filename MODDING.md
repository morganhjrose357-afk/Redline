# Modding Redline

Everything in Redline is a mod, including the base game itself (`mods/core`).
You can change the game in four ways, from easiest to most powerful:

| Want to… | Do this | Restart needed? |
|---|---|---|
| Tweak a rule for tonight (timer, laps, corner penalty) | Lobby → **House rules** | No |
| Change any rule for tonight | Lobby → **Advanced rules (JSON)** | No |
| Try a new track | Draw it in `/editor.html`, paste into Lobby → **Custom track** | No |
| Make something permanent and shareable | Make a mod folder in `/mods` | No: click **↻ Reload mods** in the lobby |

Mods are re-read from disk every time the lobby refreshes and every time a race starts, so you can edit a mod's files while the server is running.

---

## 1. Mod folder layout

```
mods/
  my-mod/
    mod.json        ← required
    mod.js          ← optional: scripted hooks and effects
    maps/           ← optional: one track per .json file
    cards.json      ← optional: cards can also go inline in mod.json
```

A folder whose name starts with `_` or `.` is ignored, which is handy for turning a mod off.

### mod.json

```json
{
  "id": "my-mod",
  "name": "My Mod",
  "version": "1.0.0",
  "author": "you",
  "description": "Shown in the lobby.",
  "loadOrder": 100,

  "cards": [ ... ] | "cards.json",
  "maps":  [ ... ] | "maps/" | "maps/one-track.json",
  "rules": { ... },
  "script": "mod.js"
}
```

* `cards` and `maps` can each be an inline list, a file name, or a folder ending in `/`, which loads every `.json` file in it.
* `rules` is **deep-merged** over the rules from `core` and any earlier mods. You only write the parts you change.
* Mods load in this order: `core` first, then by `loadOrder` (lower first), then alphabetically. Lobby settings apply last.

---

## 2. Rules reference

These are all the rules from `mods/core/mod.json`. Any mod, and the lobby's Advanced JSON box, can override any of them.

```jsonc
{
  "handSize": 7,              // refill to this many cards
  "engineSmoke": 6,           // Smoke each car starts with in its engine
  "startGear": 1,
  "maxPlayers": 8,
  "lanes": null,              // null = use the track's lanes
  "laps": null,               // null = use the track's laps

  // Starting deck: card id → copies. Set a count to 0 to remove a card.
  "deck": { "t1": 3, "t2": 3, "t3": 3, "t4": 2, "t5": 1, "coast": 1, "brake": 1, "wobble": 2 },
  "smokeCard": "smoke",       // the card spent Smoke turns into
  "shakenCard": "wobble",     // the penalty card handed out on a spin-out

  // Gear → how many cards you play and how many Smoke you can cool.
  // Add "5": {...} for a fifth gear, or delete gears with a mod script.
  "gears": {
    "1": { "cards": 1, "cool": 3 },
    "2": { "cards": 2, "cool": 1 },
    "3": { "cards": 3, "cool": 0 },
    "4": { "cards": 4, "cool": 0 }
  },
  "shifting": { "freeShift": 1, "maxShift": 2, "smokePerExtraGear": 1 },

  "boost":    { "enabled": true, "smokeCost": 1, "maxPerTurn": 1, "countsForCorners": true },
  "draft":    { "enabled": true, "distance": 2, "range": 1, "minSpeed": 1, "countsForCorners": false },
  "underdog": { "enabled": true, "mode": "choice", "counts": { "2": 1, "5": 2 }, "bonusMove": 1, "bonusCool": 1, "countsForCorners": true },
  //            mode: "choice" (player turns the bonus on or off each time) | "auto" (always applied)
  //            counts: with ≥2 players 1 underdog, with ≥5 players 2.

  "corners": { "smokePerExcess": 1 },   // Smoke per point over the limit (decimals round up)

  // What happens when you can't pay for a corner:
  "overspeedFail": {
    "payWhatYouCan": true,               // empty the engine first
    "moveBack": "beforeCorner",          // "beforeCorner" | "turnStart" | "none"
    "extraSpacesBack": 0,
    "shakenCards": { "1": 1, "2": 1, "3": 2, "4": 2, "default": 2 },  // by gear
    "shakenTo": "hand",                  // "hand" | "discard" | "deck" | "deckTop"
    "resetGear": 1,                      // 0 = keep gear
    "skipTurns": 0,                      // rounds sat out
    "retire": false                      // true = out of the race
  },

  // How played cards lock in:
  //   "instant"        locks as soon as the play zone is full
  //   "confirm"        player presses Confirm
  //   "untilAll"       auto-submits, but can be dragged back out until everyone is ready
  //   "untilFirstMove" like untilAll, plus a grace window (graceSeconds) before the first car moves
  "planning": { "lockMode": "confirm", "graceSeconds": 4 },

  "timers": { "plan": 0, "react": 0, "disconnectGrace": 20 },  // seconds; 0 = off
  "finish": { "endWhen": "allFinished", "tiebreak": "distance", "maxRounds": 120 }
  //          endWhen: "allFinished" | "firstFinisherRound"
  //          tiebreak for same-round finishers: "distance" (furthest past the line) | "order"
}
```

Your mod can also add rule keys of its own. Your script reads them through `game.rules`; the wet-weather mod adds `rules.weather` this way.

### Lobby examples (Advanced rules box)

```json
{ "overspeedFail": { "retire": true } }
```
Blow a corner and you're out.

```json
{ "deck": { "t5": 3, "t1": 0 }, "handSize": 6 }
```
A faster, leaner deck.

```json
{ "gears": { "1": { "cards": 1, "cool": 4 }, "4": { "cards": 4, "cool": 1 } } }
```
Gears cool differently.

To expose a rule as a normal lobby field, add one line to `public/shared/settings-schema.js`.

---

## 3. Cards

```json
{
  "id": "nitro",                 // unique id; used in rules.deck
  "name": "Nitro",
  "kind": "special",             // "throttle" | "special" | "smoke"
  "value": 0,                    // base speed
  "color": "#e0245e",
  "text": "+6 speed. Take 2 Smoke.",
  "effects": [ { "type": "speed", "amount": 6 }, { "type": "smoke", "amount": 2 } ],
  "playable": "always",          // "always" | "forced" (only when nothing else) | "never"
  "discardable": true,
  "coolable": false              // can be cooled back into the engine (Smoke cards)
}
```

`kind` matters in two places. **Reveal**-style effects (Wobble, boost) flip cards until they hit a `throttle`. And `smoke` cards default to `playable: "forced"`, `discardable: false`, `coolable: true`.

Add a card to everyone's starting deck through `rules.deck`: `"rules": { "deck": { "nitro": 1 } }`.

### Built-in effects

All effects run when the card is revealed, before the car moves.

| type | params | does |
|---|---|---|
| `speed` | `amount` | add speed |
| `cool` | `amount` | cool more Smoke this turn |
| `smoke` | `amount` | take Smoke from the engine (a cost) |
| `reveal` | `count`, `kind`, `multiplier` | flip until a card of `kind` (default throttle), add its value |
| `draftBonus` | `amount` | extra spaces if you draft this turn |
| `cornerSpeed` | `amount` | change speed for corner checks only (−2 = braking) |
| `draw` | `amount` | draw extra cards into hand |

Need something else? Write your own effect in a script (section 5).

---

## 4. Tracks

Draw tracks in **`/editor.html`**. It exports this format:

```json
{
  "id": "harbor-loop",
  "name": "Harbor Loop",
  "description": "Shown in the lobby.",
  "spaces": 56,            // spaces around one lap
  "lanes": 2,              // cars that fit side by side (1–4)
  "laps": 2,               // default laps (lobby can override)
  "width": 46,             // drawing width of the road
  "size": [1000, 650],     // drawing canvas
  "background": "#2f6b45",
  "decor": [               // optional hand-placed shapes
    { "shape": "water", "x": 0, "y": 590, "width": 1000, "height": 60, "fill": "#2b6ea3", "boats": 3 },  // faceted water + sailboats
    { "shape": "rect", "x": 40, "y": 40, "width": 80, "height": 40, "fill": "#0003" },
    { "shape": "ellipse", "cx": 520, "cy": 290, "rx": 170, "ry": 95, "fill": "#3a7d52" },
    { "shape": "circle", "cx": 100, "cy": 100, "r": 30, "fill": "#335" },
    { "shape": "text", "x": 520, "y": 298, "text": "HARBOR LOOP", "fill": "#ffffff55", "size": 30 }
  ],
  "type": "loop",           // "loop" (laps, start = finish) or "sprint" (one run, separate finish)
  "path": [[430,110], [700,105], ...],   // loop: point 0 is the start/finish line
  "scenery": { "trees": 60, "rocks": 8, "grandstand": true, "tyres": true },  // optional; false = plain background
  "racingLineSide": 1,     // optional: force which side is the inside lane (+1/-1); default = inside of the loop
  "corners": [
    { "space": 8, "limit": 5 },          // corner line sits just before space 8
    { "space": 26, "limit": 3, "side": -1 }  // side: badge side (+1/-1); kerbSide: kerb strip side; both optional
  ]
}
```

**Scenery.** Every track gets low-poly scenery for free: a faceted grass mesh in the `background` colour, trees and rocks that keep clear of the road, water and text, a grandstand beside the start straight and tyre walls behind each corner. It is generated from the map's `id`, so a track always looks the same for everyone. Tune it with the `scenery` object (`trees` and `rocks` are counts; `grandstandSide` is +1/-1), or set `"scenery": false` to turn it off. Kerbs follow the bend around each corner line automatically.

The race runs in the order of the path points. Cars line up on the grid just behind point 0. A car crosses a corner when it moves from before that space to on or after it.

**Sprint tracks** (`"type": "sprint"`) are open roads, straight or curvy: the race starts at point 0 (white line) and finishes at the last point (chequered line), with no laps. The game adds a straight run-up behind the start for the grid and a short run-off after the finish, so leave a little room for both inside the canvas. See `mods/core/maps/canyon-dash.json`.

**Auto corners.** The editor's ⚙ Auto corners button (or `autoCorners(map)` in `public/shared/auto-corners.js`) measures how much the road's heading changes across each space, groups neighbouring spaces that turn the same way into bends (60° or more), puts the corner line where the bend is sharpest and sets the limit from how sharp that is (gentle sweeps get a high limit, tight hairpins a low one). Long hairpins (150° or more over 5+ spaces) get two corners, one on the way in and one on the way out. Options: `autoCorners(map, { minTurn, split, fast, slow })`. Tweak the limits afterwards.

To ship a track, drop the `.json` file into any mod's `maps/` folder. See `mods/track-pack` for an example.

---

## 5. Scripted mods (mod.js)

A script is a normal ES module that exports one function:

```js
export default function register(api) {
  api.on('roundStart', (game) => { ... });          // hook into the game flow
  api.effect('myEffect', (game, ctx) => { ... });   // new card effect type
  api.card({ id: 'x', name: 'X', ... });            // add a card from code
  api.map({ ... });                                 // add a track from code
  api.rules({ handSize: 8 });                       // patch rules (object or (rules) => rules)
}
```

Scripts run **on the server**, so only install mods you trust. A hook that throws is caught and reported in the race log; it won't crash the server.

### Hooks

`p` is a player, `t` is the current turn.

| event | args | use it to |
|---|---|---|
| `raceStart` | `(game)` | set up mod state; hands are drawn right after this |
| `roundStart` | `(game)` | weather changes, events, rubber-banding |
| `resolveStart` | `(game)` | after everyone has locked in |
| `cardPlayed` | `(game, p, card, def, t)` | react to specific cards |
| `beforeMove` | `(game, p, t)` | change `t.cardSpeed`, `t.bonusMove`, `t.cool`, `t.draftBonus`, `t.cornerSpeedMod` |
| `afterMove` | `(game, p, t)` | after the main move, before the player's steps |
| `stageStart` | `(game, p, t, stage)` | a step that needs the player begins (`underdog`, `react`, `draft`, `discard`) |
| `stageEnd` | `(game, p, t, stage)` | any step finishes, including automatic and skipped ones (`move`, `corners`, `draw`, …) |
| `boost` | `(game, p, t, info)` | change `info.value` |
| `cornerLimit` | `(game, corner, info)` | change `info.limit` (**no side effects**: also used for on-screen badges) |
| `cornerCheck` | `(game, p, t, info)` | per-player: change `info.speed`, `info.limit`, `info.smokePerExcess` |
| `overspeedFail` | `(game, p, t, info)` | change `info.fail` (same shape as `rules.overspeedFail`) for this one spin-out |
| `turnEnd` | `(game, p, t)` | after the draw step (corners, discard and refill are done) |
| `roundEnd` | `(game)` | after finishers are placed |
| `raceEnd` | `(game)` | final standings are in `game.standings()` |

### Turn object (`t`)

`stage, startPos, gear, fromGear, played[] (cards the player chose), flipped[] (cards found by reveal effects), boostCards[], revealed[], cooled[], cardSpeed, bonusMove, bonusTaken, boostSpeed, boosts, cool, draftBonus, draftMoved, cornerSpeedMod, drafted, owed, shaken, corners[]`

A turn is a list of steps: `move` (auto) → `underdog` → `react` → `draft` → `corners` (auto) → `discard` → `draw` (auto). `t.stage` is the current one. Smoke for corners and gear jumps is added to `t.owed` and paid at the start of `discard` (boosts pay at once), so a mod that charges Smoke mid-turn should add to `t.owed`; `game.available(p)` is the engine minus what's owed. Spin-out cards are counted in `t.shaken` and arrive in `draw`.

Player actions (what the client sends): `game.boost(pid)`, `game.cool(pid, uid)`, `game.uncool(pid, uid)` in the `react` step, and `game.endStep(pid, { underdog, draft, discard })` to finish any step.

### Player object (`p`)

`id, name, color, bot, car {pos, lane, gear}, engine, deck[], hand[], discard[], skipTurns, underdog, finished, retired, place, stats`

`car.pos` is the absolute distance travelled. The space on the track is `game.wrap(pos)` (`pos mod game.N` on a loop), and the race finishes at `game.finishPos()` (`game.laps * game.N`).

### Game helpers

| helper | does |
|---|---|
| `game.rules`, `game.cards`, `game.map`, `game.N`, `game.laps`, `game.round` | read state |
| `game.modState` | free object for your mod's data |
| `game.random()` | seeded random number in [0, 1); use this instead of `Math.random` |
| `game.logMsg(text, kind)` | add a line to the race log (`kind`: info, big, bad, dim) |
| `game.setNotice(id, text)` | show a banner at the top of the screen (`null` removes it) |
| `game.player(id)`, `game.runningOrder()`, `game.standings()` | look up players |
| `game.draw(p)`, `game.refill(p)` | draw cards |
| `game.addCard(p, cardId, 'hand' / 'discard' / 'deck' / 'deckTop')` | give a card |
| `game.gainSmoke(p, n)` | move Smoke from engine to discard (returns how many moved) |
| `game.moveCar(p, n)`, `game.placeCar(p, pos)` | move cars (respects full spaces) |
| `game.revealUntil(p, t, def => bool, into?)` | flip cards until one matches; the match goes to `t.flipped` (or `into`) |
| `game.cornersCrossed(from, to)`, `game.cornerLimit(corner)` | corner math |

### Example: a custom effect

```js
export default function register(api) {
  // "effects": [{ "type": "slingshot", "amount": 3 }]
  api.effect('slingshot', (game, { player, turn, params }) => {
    const ahead = game.runningOrder()[0];
    if (ahead !== player) turn.cardSpeed += params.amount ?? 3;
  });
}
```

### Example: mercy rule

```js
export default function register(api) {
  api.on('overspeedFail', (game, p, t, info) => {
    if (p.underdog) info.fail.shakenCards = { default: 0 };  // last place gets off lightly
  });
}
```

### Example: random events

```js
export default function register(api) {
  api.on('roundStart', (game) => {
    if (game.random() < 0.1) {
      for (const p of game.runningOrder()) game.gainSmoke(p, 1);
      game.logMsg('🔥 Heatwave! Everyone takes 1 Smoke.', 'big');
    }
  });
}
```

The included example mods are worth reading:

* `mods/five-speed`: rules only.
* `mods/track-pack`: maps only.
* `mods/nitro-pack`: cards plus a custom scripted effect.
* `mods/wet-weather`: hooks, mod state and banners.

---

## 6. Testing your mod

```bash
npm test
```

This runs over 200 full bot races across every track, every mod and several rule variants, checking that cards and Smoke are never lost or duplicated, cars never overlap, and every race finishes. Run it after writing a mod to catch crashes before game night.
