// market.js — Lantern Tide v2 livewell, fish market and aquarium.
// Every landed fish also swims into your livewell (up to LIVEWELL_CAP).
// Market prices swing daily per species (seeded, same for everyone that
// day): sell high, or keep trophies swimming in the aquarium, whose total
// display value is the sum of today's prices. Pure rules, no DOM.
import { coinValue, speciesById, makeRng, hashSeed, dailySeed } from './logic.js';

export const LIVEWELL_CAP = 12;

// Today's price multiplier for one species: 0.6x .. 2.4x, seeded by day.
export function dailyPriceMult(speciesId, seed = dailySeed()) {
  const rng = makeRng(hashSeed(`${seed}:${speciesId}`));
  return Math.round((0.6 + rng() * 1.8) * 100) / 100;
}

export function marketPrice(entry, seed = dailySeed()) {
  const species = speciesById(entry.speciesId);
  if (!species) return 0;
  return Math.max(1, Math.round(coinValue(species, entry.kg) * dailyPriceMult(entry.speciesId, seed)));
}

// Add a landed fish to the livewell. When full, the smallest fish is
// released to make room for a bigger one; returns what happened.
export function addToLivewell(save, species, kg) {
  if (!Array.isArray(save.livewell)) save.livewell = [];
  const entry = { speciesId: species.id, kg };
  if (save.livewell.length < LIVEWELL_CAP) {
    save.livewell.push(entry);
    return { kept: true, released: null };
  }
  let smallest = 0;
  for (let i = 1; i < save.livewell.length; i++) {
    if (save.livewell[i].kg < save.livewell[smallest].kg) smallest = i;
  }
  if (kg > save.livewell[smallest].kg) {
    const released = save.livewell[smallest];
    save.livewell[smallest] = entry;
    return { kept: true, released };
  }
  return { kept: false, released: entry };
}

// What the whole livewell fetches at today's prices (the aquarium value).
export function aquariumValue(save, seed = dailySeed()) {
  if (!Array.isArray(save.livewell)) return 0;
  return save.livewell.reduce((sum, e) => sum + marketPrice(e, seed), 0);
}

// Sell every fish in the livewell at today's prices.
export function sellLivewell(save, seed = dailySeed()) {
  const coins = aquariumValue(save, seed);
  const count = Array.isArray(save.livewell) ? save.livewell.length : 0;
  save.livewell = [];
  save.coins += coins;
  return { coins, count };
}

// The day's hottest species: highest multiplier among the livewell, for the
// market board headline. Null when the livewell is empty.
export function hottestCatch(save, seed = dailySeed()) {
  if (!Array.isArray(save.livewell) || !save.livewell.length) return null;
  let best = null;
  for (const e of save.livewell) {
    const mult = dailyPriceMult(e.speciesId, seed);
    if (!best || mult > best.mult) best = { entry: e, mult, price: marketPrice(e, seed) };
  }
  return best;
}
