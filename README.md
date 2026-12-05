# 🏁 Redline

*Definitely not Heat, it's Redline.*

A live online racing card game for 1–8 players (best with 4–6), built to be modded.

Each round, everyone secretly picks a **gear** and plays that many **cards** to set their speed. Pushing hard builds up **Smoke**, which clogs your hand until you cool it off. Every corner has a speed limit: go over it and you pay Smoke, and if you can't pay, you spin out. Drafting, boosting and an underdog bonus for the cars at the back keep the pack close.

* Live multiplayer in the browser: share a 4-letter room code or an invite link.
* Bots fill empty seats. They also take over on timeouts, disconnects, or when you tick **Autopilot**.
* Optional plan and turn timers.
* House rules in the lobby: laps, timers, corner penalties, hand size, drafting, boosting and more.
* A track editor at `/editor.html`.
* A mod system for cards, rules, tracks and scripted hooks. See **[MODDING.md](MODDING.md)**.

## Run it

You need [Node.js](https://nodejs.org) 18 or newer.

```bash
npm install
npm start
```

Open http://localhost:3000. Create a room and send your friends the invite link.

Set `PORT=8080 npm start` to use another port. Run `npm test` to simulate a few hundred bot races (a good check after modding).

## Playing with friends over the internet

The server has to be reachable by everyone. Pick one of these:

**A. Host from your own computer, with a tunnel (quickest, free)**

1. `npm start`
2. In another terminal, run one of these:
   * Cloudflare Tunnel: `cloudflared tunnel --url http://localhost:3000`. You need [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/) and no account.
   * ngrok: `ngrok http 3000`
   * Or put everyone on [Tailscale](https://tailscale.com) and use your Tailscale IP.
3. Send friends the https URL it prints. The game uses WebSockets, and all three of these support them.

Your computer has to stay on while you play.

**B. Deploy to a free or cheap host (always on)**

It's a plain Node app with one dependency, so any Node host works: Render, Railway or Fly.io, for example. Set the start command to `npm start`. The host provides `PORT` automatically. Rooms live in memory, so a restart ends any race in progress.

## How to play (quick version)

1. **Plan.** Everyone does this at the same time, in secret. Click a gear in the gearbox: gear 1 plays 1 card, gear 4 plays 4. Shifting one gear is free; jumping two costs 1 Smoke. Then drag your cards into the play zone. They lock in automatically (the host can change this).
2. **Move.** Cars go leader first. Your speed is the sum of your cards. The last-place car (the last two with 5+ players) is the **Underdog** and gets +1 speed and +1 cooling.
3. **React** on your turn:
   * **Boost:** pay 1 Smoke, flip cards until a Throttle, add its value.
   * **Cool:** low gears let you put Smoke from your hand back into your engine (gear 1: 3 cards, gear 2: 1). Drag Smoke onto the grey Smoke pile.
   * **Draft:** if you ended next to or right behind a car, slide 2 more spaces.
   * **Discard** cards you don't want by dragging them to the red discard pile, then refill to 7.
4. **Corners.** Pay 1 Smoke for every point you were over a corner's limit. If you can't pay, you spin out: back before the corner, down to gear 1, with Wobble cards in your hand.

The starting deck has Throttle 1–5, **Lift & Coast** (cool +1), **Late Brake** (counts 2 slower for corners) and **Wobble** (flip for a random Throttle). The lobby can change every number in this section.

## Project layout

```
server.js               HTTP + WebSocket server, rooms, timers, bots
engine/game.js          the rules engine (no networking)
engine/bot.js           AI used for bots / autopilot
engine/effects.js       built-in card effects
engine/mods.js          mod loader
public/                 browser client (no build step)
  client.js             game UI
  editor.html/.js       track editor
  shared/               track geometry, renderer, lobby settings schema
mods/core/              the base game (cards, rules, tracks)
mods/*                  example mods
test/sim.js             headless bot-race test
```
