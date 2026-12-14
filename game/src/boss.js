// boss.js — Lantern Tide v2 legendary boss fish. A boss meter fills as you
// land fish (rare fish fill it faster); when it is full, the next bite at
// that location is the location's named boss: a legendary species with a
// title, far more stamina, a meaner surge rhythm and a coin bounty.
// Pure rules, no DOM — main.js renders, tests import this file directly.
import { speciesById, RARITIES } from './logic.js';

export const BOSS_METER_MAX = 100;

export const BOSSES = [
  {
    id: 'boss-dock', location: 0, speciesId: 'phoenix',
    name: 'EMBERJAW', title: 'Terror of Lantern Dock',
    staminaMult: 2.2, surgeRate: 0.62, bounty: 2500,
    blurb: 'The Phoenix Carp that ate the harbour bell.',
  },
  {
    id: 'boss-reef', location: 1, speciesId: 'aurora',
    name: 'AURORA MAW', title: 'Queen of the Coral Reef',
    staminaMult: 2.6, surgeRate: 0.55, bounty: 6000,
    blurb: 'A whale shark lit like the northern sky.',
  },
  {
    id: 'boss-trench', location: 2, speciesId: 'leviathan',
    name: 'OLD LANTERN', title: 'The Abyss Leviathan',
    staminaMult: 3.1, surgeRate: 0.48, bounty: 15000,
    blurb: 'Sailors swear its lure is a drowned lighthouse.',
  },
];

export function bossForLocation(location) {
  return BOSSES.find((b) => b.location === location) || BOSSES[0];
}

// Meter gained per landed fish: commons trickle, legendaries flood.
export function bossMeterGain(species) {
  return [4, 7, 13, 24, 40][species.rarity] ?? 4;
}

export function bossReady(meter) {
  return meter >= BOSS_METER_MAX;
}

// Decide whether this bite is the boss. Meter full = guaranteed boss;
// storms tempt it out early at half meter.
export function rollBoss(ctx, meter, rng) {
  const boss = bossForLocation(ctx.location);
  if (bossReady(meter)) return boss;
  if (ctx.weather === 'storm' && meter >= BOSS_METER_MAX / 2 && rng() < 0.35) return boss;
  return null;
}

// Turn a normal fight state into the boss fight: same species body, named
// plate, much deeper stamina bar. Returns the mutated state.
export function applyBossToFight(fight, boss) {
  fight.boss = boss;
  fight.stamina = Math.round(fight.maxStamina * boss.staminaMult);
  fight.maxStamina = fight.stamina;
  fight.surgeIn = Math.min(fight.surgeIn, 1.1);
  return fight;
}

export function bossSpecies(boss) {
  return speciesById(boss.speciesId);
}

// Coins for landing the boss: species value is paid by recordCatch as usual;
// the bounty is the extra purse on top.
export function bossBounty(boss, perfect = false) {
  return Math.round(boss.bounty * (perfect ? 1.5 : 1));
}

export function bossRarityColor(boss) {
  return RARITIES[bossSpecies(boss).rarity].color;
}
