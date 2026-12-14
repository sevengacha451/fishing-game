# fishing-game

[![make.fun · best-fishing-game-20261213-1200](https://make.fun/badge/best-fishing-game-20261213-1200.svg)](https://make.fun/bounty/best-fishing-game-20261213-1200?utm_source=github&utm_medium=readme&utm_campaign=best-fishing-game-20261213-1200)
[![rank](https://make.fun/badge/best-fishing-game-20261213-1200/sevengacha451/fishing-game/rank.svg)](https://make.fun/bounty/best-fishing-game-20261213-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-fishing-game-20261213-1200)
[![reward](https://make.fun/badge/best-fishing-game-20261213-1200/sevengacha451/fishing-game/reward.svg)](https://make.fun/bounty/best-fishing-game-20261213-1200?utm_source=github&utm_medium=readme&utm_campaign=best-fishing-game-20261213-1200)

**Lantern Tide v2 — boss legendary fish, a livewell market with daily
prices, and screenshot-first art over dawn, storm and moonlit waters.**

A complete fishing game in one canvas: lock your cast power and angle to
reach shallows, reef or deep water; pick from 5 baits that shift the odds;
hook on the bite (dead-centre for a PERFECT HOOK, +50% coins); then fight
the fish on a fat tension meter — hold to reel, let go through surges and
jumps, don't pin the line red and don't let it go slack.

- **24 species, 5 rarity tiers** (common → legendary), weight rolls, and a
  journal with silhouettes for the ones still out there + best weights
- **3 locations** — Lantern Dock, Coral Reef, Abyss Trench — unlocked with
  coins, each with its own species pool and scenery
- **Day cycle + weather**: dawn/day/dusk/night and calm/rain/storm repaint
  the sky and shift bite rates and rare-species odds (storms wake legends)
- **Economy**: coins per catch (weight × rarity), 5 rods, 5 lines, 9
  quests/contracts with claimable rewards
- **Daily Tournament**: 10 casts on a date-seeded RNG — same fish for
  everyone — scored on rarity points + weight, best score saved
- **Boss legendary fish** (v2): landing fish fills the boss meter; full
  meter and the location's named boss bites next — EMBERJAW at the dock,
  AURORA MAW on the reef, OLD LANTERN in the trench — deeper stamina,
  meaner surges, big coin bounty (`game/src/boss.js`)
- **Livewell, market & aquarium** (v2): landed fish swim in your livewell;
  market prices swing daily per species (seeded) — sell high from the
  Market overlay (A), or keep trophies on display (`game/src/market.js`)
- **Screenshot-first art** (v2): gradient scaled hero fish, parallax snow
  peaks / pine ridge / sailboat / lighthouse, lantern reflections, crown
  splashes, giant tension HUD
- **Free play** with localStorage save (coins, upgrades, journal, quests)
- Pause, help overlay, generated WebAudio (splash, reel clicks, catch
  jingles), mutable; keyboard + mouse + touch; fully offline, no assets

## How to play

1. Pick a bait (keys 1–5), press **CAST**, click to lock **power**, click
   again to lock **angle** (45° flies farthest). Farther = deeper = bigger.
2. Watch the bobber. On **BITE!**, click / Space — centre of the window is
   a perfect hook.
3. **Hold** mouse / Space / touch to reel. Release during surges and
   jumps. Red tension snaps the line; a slack line lets the fish escape.
4. Spend coins in the **Shop** (S), chase **Quests** (Q), fill the
   **Journal** (J). Pause P, mute M.

## Run it

```sh
node serve.ts
# then open http://localhost:8080
```

Or open `game/index.html` directly in a browser. Screenshots are staged
deterministically with `?shot=menu|fight|journal|storm`.

## Tests

```sh
node tests/logic.test.mjs   # 21 logic tests, all passing
```

Game rules live in `game/src/logic.js` (pure, DOM-free) and are imported by
both the browser game and the Node tests, so what is tested is what is
played. `main.ts` (Node 22, stdlib only) copies `game/` + `screenshots/` to
`/output` (or `MAKEFUN_OUTPUT_DIR`) and writes `dossier.json` via the
vendored make.fun library.
