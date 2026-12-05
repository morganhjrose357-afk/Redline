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

Open http://localhost:3000. Create a room and send your friends the invite link. See below for how friends far away can join.

Set `PORT=8080 npm start` to use another port. Run `npm test` to simulate a few hundred bot races (a good check after modding).

## Playing with friends over the internet

The server has to be reachable by everyone. Your friends never install anything: they just open a link.

**A. Automatic: host from your own computer (no outside service)**

`npm start` asks your home router to open the game to the internet (using UPnP, which most home routers have switched on). If it works, the window shows:

```
✅ Friends can join at:
   http://203.0.113.45:3000
```

Send friends that link, or use **Copy invite link** in the lobby, which uses the same address. Keep the window open while you play. Press **Ctrl+C** to stop: the port on your router closes again.

If it says it couldn't open the game to the internet, it tells you why:
* *No router answered / the router refused:* turn on **UPnP** in your router's settings, or forward TCP port 3000 to your computer by hand (router settings, "Port Forwarding").
* *Not reachable from the internet:* your internet provider shares one address between customers, so nobody can connect to your home directly. Use option B or C.
* *Port already used by another device:* start on another port, e.g. `set PORT=3001 && npm start` in Windows Command Prompt.

On Windows, allow Node.js through the firewall when Windows asks. If you missed the popup, run this once in Command Prompt as Administrator:

```
netsh advfirewall firewall add rule name="Redline" dir=in action=allow protocol=TCP localport=3000
```

To test, open the link on your phone with Wi-Fi turned off. Your public address can change now and then, so send the link from each game night's window.

`npm run local` starts without opening anything on your router (just this computer and your home Wi-Fi).

**B. Tunnel (if your router can't do A)**

1. `npm run local`
2. In another terminal: `cloudflared tunnel --url http://localhost:3000` ([cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/), no account), or `ngrok http 3000`.
3. Send friends the https URL it prints.

**C. Deploy to a host (always on)**

It's a plain Node app with one dependency, so any Node host works: Render, Railway or Fly.io, for example. Set the start command to `npm run local`. The host provides `PORT` automatically. Rooms live in memory, so a restart ends any race in progress.

## How to play (quick version)

1. **Plan.** Everyone does this at the same time, in secret. Click a gear in the gearbox: gear 1 plays 1 card, gear 4 plays 4. Shifting one gear is free; jumping two costs 1 Smoke. Drag your cards into the play zone and press **Confirm** (the host can make it lock automatically instead). Click a card without dragging to preview where it takes you.

Then cars take their turns, leader first. A turn runs through these steps in order, shown in the purple bar at the top. Steps you have a choice in end with **End step**; the rest happen by themselves, and steps with nothing to do are skipped.

2. **Move** *(automatic)*. Your speed is the sum of your cards.
3. **Last-place bonus.** The last car (last two with 5+ players) may take +1 speed and +1 cooling. Turn it off if the extra space would cost you at a corner. (The host can make it automatic.)
4. **Cool · Boost · Cards**, in any order:
   * **Boost:** pay 1 Smoke straight away, flip cards until a Throttle, add its value.
   * **Cool:** low gears let you put Smoke from your hand back into your engine (gear 1: 3 cards, gear 2: 1). Drag Smoke onto the grey Smoke pile; drag it back out if you change your mind.
5. **Draft.** If you ended next to or right behind a car, turn drafting on to slide 2 more spaces.
6. **Corner check** *(automatic)*. Every point over a corner's limit costs 1 Smoke. If your engine can't cover it, you spin out: back before the corner, down to gear 1, with Wobble cards coming at the draw.
7. **Discard.** All Smoke you owe this turn (corners, gear jumps) is paid now, and your played cards go to the discard pile. Drag any other cards you don't want onto the discard pile.
8. **Draw** *(automatic)*. Spin-out Wobbles arrive and your hand refills to 7. New cards only arrive here, at the very end of your turn.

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
