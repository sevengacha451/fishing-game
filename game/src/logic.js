// logic.js — Lantern Tide's pure game rules. No DOM, no canvas: the browser
// game (main.js) and the Node logic tests both import this file, so what is
// tested is exactly what is played.

// --- Seeded RNG (mulberry32) -------------------------------------------------
export function makeRng(seed) {
  let a = seed >>> 0;
  return function rng() {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function hashSeed(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
export function dailySeed(date = new Date()) {
  const key = `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
  return hashSeed(`lantern-tide-${key}`);
}

// --- Species -----------------------------------------------------------------
// rarity: 0 common, 1 uncommon, 2 rare, 3 epic, 4 legendary.
// zones: cast-distance zones the species bites in ('shallows'|'reef'|'deep').
// loc: locations it lives at. phase/weather: affinity that boosts its odds.
// kg: [min,max] weight roll. strength: fight power 1..10.
// colors: [body, belly, accent]; pattern: 'plain'|'stripes'|'spots'|'glow'.
export const RARITIES = [
  { name: 'Common', color: '#b8c4ce', coinMult: 1, points: 10 },
  { name: 'Uncommon', color: '#4ade80', coinMult: 2.2, points: 30 },
  { name: 'Rare', color: '#38bdf8', coinMult: 5, points: 90 },
  { name: 'Epic', color: '#c084fc', coinMult: 12, points: 260 },
  { name: 'Legendary', color: '#fbbf24', coinMult: 30, points: 800 },
];

export const SPECIES = [
  // Common (8)
  { id: 'minnow', name: 'Lantern Minnow', rarity: 0, zones: ['shallows'], loc: [0, 1, 2], kg: [0.1, 0.6], strength: 1, colors: ['#7dd3fc', '#e0f2fe', '#f59e0b'], pattern: 'glow' },
  { id: 'perch', name: 'Dock Perch', rarity: 0, zones: ['shallows', 'reef'], loc: [0], kg: [0.3, 1.8], strength: 2, colors: ['#65a30d', '#ecfccb', '#365314'], pattern: 'stripes' },
  { id: 'sardine', name: 'Silver Sardine', rarity: 0, zones: ['shallows', 'reef'], loc: [0, 1], kg: [0.1, 0.5], strength: 1, colors: ['#94a3b8', '#f1f5f9', '#334155'], pattern: 'plain' },
  { id: 'crab', name: 'Bucket Crab', rarity: 0, zones: ['shallows'], loc: [0, 1, 2], kg: [0.2, 1.2], strength: 2, colors: ['#f97316', '#ffedd5', '#9a3412'], pattern: 'spots' },
  { id: 'goby', name: 'Mud Goby', rarity: 0, zones: ['shallows'], loc: [0], kg: [0.1, 0.8], strength: 1, colors: ['#a16207', '#fef9c3', '#713f12'], pattern: 'spots' },
  { id: 'mackerel', name: 'Blue Mackerel', rarity: 0, zones: ['reef'], loc: [0, 1], kg: [0.4, 2.2], strength: 3, colors: ['#2563eb', '#dbeafe', '#172554'], pattern: 'stripes' },
  { id: 'jelly', name: 'Drift Jelly', rarity: 0, zones: ['shallows', 'reef'], loc: [1, 2], kg: [0.2, 1.5], strength: 1, colors: ['#f9a8d4', '#fdf2f8', '#be185d'], pattern: 'glow', phase: 'night' },
  { id: 'snapper', name: 'Reef Snapper', rarity: 0, zones: ['reef'], loc: [1], kg: [0.5, 3.0], strength: 3, colors: ['#ef4444', '#fee2e2', '#7f1d1d'], pattern: 'plain' },
  // Uncommon (6)
  { id: 'koi', name: 'Ember Koi', rarity: 1, zones: ['shallows', 'reef'], loc: [0], kg: [0.8, 4.5], strength: 4, colors: ['#fb923c', '#fff7ed', '#dc2626'], pattern: 'spots', phase: 'dawn' },
  { id: 'bass', name: 'Storm Bass', rarity: 1, zones: ['reef', 'deep'], loc: [0, 1], kg: [1.0, 5.5], strength: 5, colors: ['#0f766e', '#ccfbf1', '#042f2e'], pattern: 'stripes', weather: 'rain' },
  { id: 'puffer', name: 'Balloon Puffer', rarity: 1, zones: ['shallows', 'reef'], loc: [1], kg: [0.4, 2.0], strength: 3, colors: ['#facc15', '#fefce8', '#a16207'], pattern: 'spots' },
  { id: 'seahorse', name: 'Gilded Seahorse', rarity: 1, zones: ['shallows'], loc: [1], kg: [0.1, 0.4], strength: 2, colors: ['#f59e0b', '#fef3c7', '#92400e'], pattern: 'stripes' },
  { id: 'eel', name: 'Ribbon Eel', rarity: 1, zones: ['deep'], loc: [1, 2], kg: [0.6, 3.2], strength: 5, colors: ['#7c3aed', '#ede9fe', '#facc15'], pattern: 'plain', phase: 'night' },
  { id: 'turtle', name: 'Old Sea Turtle', rarity: 1, zones: ['reef', 'deep'], loc: [0, 1], kg: [4, 18], strength: 4, colors: ['#16a34a', '#dcfce7', '#14532d'], pattern: 'spots' },
  // Rare (5)
  { id: 'tuna', name: 'Comet Tuna', rarity: 2, zones: ['deep'], loc: [0, 1], kg: [3, 16], strength: 7, colors: ['#1d4ed8', '#bfdbfe', '#f8fafc'], pattern: 'plain' },
  { id: 'angler', name: 'Lantern Angler', rarity: 2, zones: ['deep'], loc: [2], kg: [1, 6], strength: 6, colors: ['#312e81', '#c7d2fe', '#fbbf24'], pattern: 'glow', phase: 'night' },
  { id: 'lionfish', name: 'Crown Lionfish', rarity: 2, zones: ['reef'], loc: [1], kg: [0.5, 2.4], strength: 5, colors: ['#b91c1c', '#fff7ed', '#450a0a'], pattern: 'stripes' },
  { id: 'ray', name: 'Moon Ray', rarity: 2, zones: ['reef', 'deep'], loc: [1, 2], kg: [3, 14], strength: 6, colors: ['#64748b', '#f8fafc', '#0ea5e9'], pattern: 'spots', phase: 'night' },
  { id: 'sword', name: 'Saber Swordfish', rarity: 2, zones: ['deep'], loc: [1], kg: [8, 40], strength: 8, colors: ['#0369a1', '#e0f2fe', '#f97316'], pattern: 'plain', weather: 'storm' },
  // Epic (3)
  { id: 'dragon', name: 'Coral Dragonfish', rarity: 3, zones: ['deep'], loc: [1, 2], kg: [2, 9], strength: 8, colors: ['#db2777', '#fce7f3', '#facc15'], pattern: 'glow' },
  { id: 'kraken', name: 'Kraken Juvenile', rarity: 3, zones: ['deep'], loc: [2], kg: [6, 30], strength: 9, colors: ['#6d28d9', '#ede9fe', '#ec4899'], pattern: 'spots', weather: 'storm' },
  { id: 'phoenix', name: 'Phoenix Carp', rarity: 3, zones: ['shallows', 'reef'], loc: [0], kg: [2, 8], strength: 7, colors: ['#ea580c', '#ffedd5', '#fde047'], pattern: 'glow', phase: 'dawn' },
  // Legendary (2)
  { id: 'leviathan', name: 'Tide Leviathan', rarity: 4, zones: ['deep'], loc: [2], kg: [40, 180], strength: 10, colors: ['#0e7490', '#cffafe', '#fbbf24'], pattern: 'glow', weather: 'storm' },
  { id: 'aurora', name: 'Aurora Whale Shark', rarity: 4, zones: ['reef', 'deep'], loc: [1, 2], kg: [30, 120], strength: 9, colors: ['#155e75', '#ecfeff', '#4ade80'], pattern: 'spots', phase: 'night' },
];
export const speciesById = (id) => SPECIES.find((s) => s.id === id);

// --- Baits, locations, upgrades, quests --------------------------------------
export const BAITS = [
  { id: 'worm', name: 'Worm', cost: 0, rareBoost: 1, biteRate: 1, blurb: 'Free. Honest.' },
  { id: 'shrimp', name: 'Shrimp', cost: 4, rareBoost: 1.6, biteRate: 1.25, blurb: 'Reef fish love it.' },
  { id: 'glow', name: 'Glow Lure', cost: 9, rareBoost: 2.4, biteRate: 1.1, blurb: 'Night hunters strike.' },
  { id: 'storm', name: 'Storm Chum', cost: 14, rareBoost: 3.2, biteRate: 1.45, blurb: 'Big mouths come running.' },
  { id: 'gold', name: 'Golden Bait', cost: 30, rareBoost: 6, biteRate: 1, blurb: 'Legends notice gold.' },
];
export const LOCATIONS = [
  { id: 'dock', name: 'Lantern Dock', unlock: 0, blurb: 'Warm lanterns, friendly fish.' },
  { id: 'reef', name: 'Coral Reef', unlock: 250, blurb: 'Bright coral, brighter fish.' },
  { id: 'trench', name: 'Abyss Trench', unlock: 900, blurb: 'Dark water. Ancient things.' },
];
export const ROD_LEVELS = [
  { name: 'Bamboo Rod', cost: 0, cast: 1 },
  { name: 'Oak Rod', cost: 120, cast: 1.18 },
  { name: 'Carbon Rod', cost: 350, cast: 1.38 },
  { name: 'Titan Rod', cost: 800, cast: 1.62 },
  { name: 'Starforge Rod', cost: 1800, cast: 1.9 },
];
export const LINE_LEVELS = [
  { name: 'Twine Line', cost: 0, tolerance: 1 },
  { name: 'Braided Line', cost: 100, tolerance: 1.2 },
  { name: 'Steel Line', cost: 320, tolerance: 1.45 },
  { name: 'Dragon Line', cost: 750, tolerance: 1.75 },
  { name: 'Moonthread Line', cost: 1600, tolerance: 2.1 },
];
export const QUESTS = [
  { id: 'q1', name: 'First Splash', goal: { stat: 'caught', n: 5 }, reward: 60, text: 'Catch 5 fish' },
  { id: 'q2', name: 'Dock Regular', goal: { stat: 'caught', n: 25 }, reward: 200, text: 'Catch 25 fish' },
  { id: 'q3', name: 'Heavy Hands', goal: { stat: 'totalKg', n: 60 }, reward: 250, text: 'Land 60 kg of fish' },
  { id: 'q4', name: 'Collector', goal: { stat: 'species', n: 10 }, reward: 300, text: 'Discover 10 species' },
  { id: 'q5', name: 'Master Angler', goal: { stat: 'species', n: 20 }, reward: 900, text: 'Discover 20 species' },
  { id: 'q6', name: 'Rare Hunter', goal: { stat: 'rarePlus', n: 5 }, reward: 400, text: 'Catch 5 rare-or-better fish' },
  { id: 'q7', name: 'Perfect Touch', goal: { stat: 'perfect', n: 8 }, reward: 350, text: 'Land 8 perfect hooks' },
  { id: 'q8', name: 'Storm Chaser', goal: { stat: 'stormCaught', n: 6 }, reward: 450, text: 'Catch 6 fish in a storm' },
  { id: 'q9', name: 'Legend', goal: { stat: 'legendary', n: 1 }, reward: 1500, text: 'Catch a legendary fish' },
];

export const PHASES = ['dawn', 'day', 'dusk', 'night'];
export const WEATHERS = ['calm', 'rain', 'storm'];

// --- Casting -----------------------------------------------------------------
// power 0..1 and rod cast multiplier -> distance in metres -> zone.
export function castDistance(power, rodLevel = 0) {
  const rod = ROD_LEVELS[Math.min(rodLevel, ROD_LEVELS.length - 1)];
  return Math.round((6 + power * 44) * rod.cast);
}
export function zoneForDistance(metres) {
  if (metres < 22) return 'shallows';
  if (metres < 42) return 'reef';
  return 'deep';
}

// --- Choosing the fish that bites --------------------------------------------
// ctx: { zone, location, bait, phase, weather }
export function speciesPool(ctx) {
  return SPECIES.filter((s) => s.zones.includes(ctx.zone) && s.loc.includes(ctx.location));
}
export function speciesWeight(s, ctx) {
  const bait = BAITS.find((b) => b.id === ctx.bait) || BAITS[0];
  let w = [100, 42, 15, 4.5, 1.1][s.rarity];
  if (s.rarity >= 2) w *= bait.rareBoost;
  if (s.rarity === 4) w *= bait.rareBoost; // golden bait really matters
  if (s.phase && s.phase === ctx.phase) w *= 3;
  if (s.weather && s.weather === ctx.weather) w *= 3;
  if (ctx.weather === 'storm' && s.rarity >= 2) w *= 1.8;
  if (ctx.phase === 'night' && s.pattern === 'glow') w *= 2;
  return w;
}
export function pickSpecies(ctx, rng) {
  const pool = speciesPool(ctx);
  if (!pool.length) return null;
  let total = 0;
  const weights = pool.map((s) => { const w = speciesWeight(s, ctx); total += w; return w; });
  let roll = rng() * total;
  for (let i = 0; i < pool.length; i++) {
    roll -= weights[i];
    if (roll <= 0) return pool[i];
  }
  return pool[pool.length - 1];
}
export function rollWeightKg(species, rng) {
  const [lo, hi] = species.kg;
  // Skew toward small fish; the top of the range is a trophy.
  const t = Math.pow(rng(), 1.6);
  return Math.round((lo + (hi - lo) * t) * 10) / 10;
}
export function coinValue(species, kg, perfect = false) {
  const base = (4 + kg * 6) * RARITIES[species.rarity].coinMult;
  return Math.max(1, Math.round(base * (perfect ? 1.5 : 1)));
}
export function tournamentPoints(species, kg) {
  return RARITIES[species.rarity].points + Math.round(kg * 4);
}

// Seconds until a bite, given bait/weather/phase. Always positive.
export function biteDelay(ctx, rng) {
  const bait = BAITS.find((b) => b.id === ctx.bait) || BAITS[0];
  let rate = bait.biteRate;
  if (ctx.weather === 'rain') rate *= 1.35;
  if (ctx.weather === 'storm') rate *= 1.15;
  if (ctx.phase === 'dawn' || ctx.phase === 'dusk') rate *= 1.3;
  const base = 2.2 + rng() * 4.5;
  return Math.max(0.7, base / rate);
}

// Hook timing: offset seconds from the perfect moment (0 = dead centre).
export function hookQuality(offsetSec) {
  const a = Math.abs(offsetSec);
  if (a <= 0.12) return 'perfect';
  if (a <= 0.45) return 'good';
  return 'miss';
}

// --- The fight ---------------------------------------------------------------
// state: { tension 0..130, stamina 0..100, distance m, slack sec, surge sec,
//          jump sec, strain sec, result: null|'caught'|'broke'|'escaped' }
export function startFight(species, kg, castMetres, perfect = false) {
  return {
    species, kg,
    tension: 34,
    stamina: 40 + species.strength * 7 + Math.min(20, kg),
    maxStamina: 40 + species.strength * 7 + Math.min(20, kg),
    distance: Math.max(8, Math.min(38, castMetres)),
    slack: 0, surge: 0, jump: 0, strain: 0,
    surgeIn: 1.6, result: null, perfect,
    time: 0,
  };
}
// Advance the fight. reeling: player holding. lineLevel: tolerance upgrade.
// rng drives surges/jumps. Returns the (mutated) state.
export function stepFight(state, dt, reeling, lineLevel, rng) {
  if (state.result) return state;
  const s = state.species;
  const tolerance = LINE_LEVELS[Math.min(lineLevel, LINE_LEVELS.length - 1)].tolerance;
  state.time += dt;

  // Fish behaviour: schedule surges and jumps; both spike tension if you
  // keep reeling through them.
  state.surgeIn -= dt;
  if (state.surgeIn <= 0 && state.surge <= 0 && state.jump <= 0) {
    if (rng() < 0.3) state.jump = 0.9; else state.surge = 1.1 + rng() * 0.8;
    state.surgeIn = 2.2 + rng() * 2.6 - Math.min(1.2, s.strength * 0.1);
  }
  if (state.surge > 0) state.surge -= dt;
  if (state.jump > 0) state.jump -= dt;
  const surging = state.surge > 0 || state.jump > 0;

  const pull = s.strength * 3.4 * (state.stamina / state.maxStamina * 0.7 + 0.3);
  if (reeling) {
    state.distance -= dt * (10.5 - s.strength * 0.45) * (surging ? 0.25 : 1);
    state.tension += dt * (16 + pull * 1.15) * (surging ? 2.1 : 1) / tolerance;
    state.stamina -= dt * (surging ? 1.6 : 7);
    state.slack = Math.max(0, state.slack - dt * 3);
  } else {
    state.tension -= dt * 26;
    state.distance += dt * (surging ? 3.2 : 0.35);
    state.stamina -= dt * 0.8;
    if (state.tension < 4 && !surging) state.slack += dt; else state.slack = Math.max(0, state.slack - dt);
  }
  // A tired fish stops fighting the line.
  if (state.stamina <= 0) {
    state.stamina = 0;
    state.tension = Math.min(state.tension, 55);
    if (reeling) state.distance -= dt * 6;
  }
  state.tension = Math.max(0, Math.min(130, state.tension));
  state.distance = Math.max(0, state.distance);

  if (state.tension >= 100) state.strain += dt; else state.strain = Math.max(0, state.strain - dt * 2);
  if (state.strain > 0.55) state.result = 'broke';
  else if (state.slack > 4) state.result = 'escaped';
  else if (state.distance <= 0.5) state.result = 'caught';
  return state;
}

// --- Save shape / quests ------------------------------------------------------
export function freshSave() {
  return {
    coins: 60, rod: 0, line: 0, location: 0, unlocked: [true, false, false],
    bait: 'worm', journal: {}, questsDone: [], muted: false,
    stats: { caught: 0, totalKg: 0, rarePlus: 0, perfect: 0, stormCaught: 0, legendary: 0 },
    tournamentBest: 0, tournamentDay: '',
    livewell: [], bossMeter: 0, bossesCaught: 0,
  };
}
export function statValue(save, stat) {
  if (stat === 'species') return Object.keys(save.journal).length;
  return save.stats[stat] || 0;
}
export function questProgress(save, quest) {
  return Math.min(quest.goal.n, statValue(save, quest.goal.stat));
}
export function claimableQuests(save) {
  return QUESTS.filter((q) => !save.questsDone.includes(q.id) && questProgress(save, q) >= q.goal.n);
}
export function recordCatch(save, species, kg, opts = {}) {
  const prev = save.journal[species.id];
  const isNew = !prev;
  save.journal[species.id] = {
    count: (prev?.count || 0) + 1,
    bestKg: Math.max(prev?.bestKg || 0, kg),
  };
  save.stats.caught += 1;
  save.stats.totalKg = Math.round((save.stats.totalKg + kg) * 10) / 10;
  if (species.rarity >= 2) save.stats.rarePlus += 1;
  if (species.rarity === 4) save.stats.legendary += 1;
  if (opts.perfect) save.stats.perfect += 1;
  if (opts.weather === 'storm') save.stats.stormCaught += 1;
  const coins = coinValue(species, kg, opts.perfect);
  save.coins += coins;
  return { coins, isNew };
}
