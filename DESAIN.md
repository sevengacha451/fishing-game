# Lantern Tide — design notes

Bounty: best-fishing-game-20261213-1200 ($100, 50 paid places, no fee,
closes 14 Dec 2026 19:00 WIB). 4,622 submissions in the first hour, so
expect ~20k+ entries judged by AI pairwise comparison, mostly from shrunk
screenshots.

## Competitor bar (what a paid-place entry must beat)

- The median entry will be a thin one-screen clicker: small fish, small
  text, one mechanic (click when the bobber dips). Our maze entry ranked
  2,752/12,800 in round 3 because thin lines and small text read as weak
  at thumbnail size.
- Paid places go to entries that LOOK deep in four frames: a hero menu, a
  dramatic fight with a huge fish and a fat readable HUD, a collection
  grid, and a moody weather/night moment — plus a pitch-length title
  (top-50 titles average ~13 words) naming real systems.
- So: screenshot-first. Chunky shapes, saturated banded color, HUD text
  28px+, a giant fish close-up in the fight frame, every system named in
  the title actually playable.

## Systems (all real, no fake buttons)

1. Cast: oscillating power meter + angle; distance lands in shallows /
   reef / deep zone, each with its own species pool.
2. Bite + hook: nibble telegraphs, then a hook window; perfect-hook
   bonus (coins + calmer fish). 5 baits shift species/rarity odds, cost
   coins per cast.
3. Fight: hold/release reeling against a fat tension meter; fish
   stamina, runs, surges and jumps; line breaks if tension pins at max,
   fish escapes if the line stays slack. Giant fish sprite, splashes.
4. 24 species, 5 rarity tiers (common→legendary), weight/size rolls,
   journal with silhouettes for missing species + best weights.
5. Economy: coins per catch (weight × rarity), rod + line upgrades
   (cast distance, tension tolerance), 3 locations unlocked with coins
   (Lantern Dock → Coral Reef → Abyss Trench), 9 quests/contracts.
6. Day cycle (dawn/day/dusk/night) + weather (calm/rain/storm) that
   visibly repaint sky/water and shift bite rate and rare odds.
7. Daily-seed tournament (10 casts, seeded species, score = weight +
   rarity points) + free play; localStorage save; pause; help overlay;
   generated WebAudio (splash, reel clicks, jingle), mutable.

## Screenshots (?shot= staging, deterministic)

- menu: dawn hero, giant leaping koi, huge title, mode buttons.
- fight: mid-fight vs a huge epic fish, tension bar + stamina + prompts.
- journal: 24-species grid, mostly filled, rarity colors, best weights.
- storm: night storm, legendary catch card, lightning, rain.

## v2 (14 Des, sesudah round 2 peringkat 8.696/10.817)
- Diagnosa: visual flat, nama generik, menu "2/24" tipis, nelayan kecil.
- Screenshot-first: ikan gradasi + sisik + sheen, parallax (puncak salju,
  ridge pinus, perahu layar, mercusuar ber-beam), refleksi lentera, splash
  crown, nelayan/dock 1.28x + crate/bucket/string lanterns, HUD tension
  raksasa dengan angka %.
- Sistem baru: boss legendary per lokasi (boss.js, meter -> boss bite,
  bounty) + livewell/market/aquarium harga harian seeded (market.js).
- Menu: panel Collection 18/24, Quests, Aquarium, Boss. Cover = fight boss
  melompat; urutan shot fight/menu/journal/boss.
