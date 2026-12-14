// Logic tests for Lantern Tide. Run: node tests/logic.test.mjs
import assert from 'node:assert/strict';
import {
  SPECIES, BAITS, LOCATIONS, QUESTS, makeRng, dailySeed, hashSeed,
  castDistance, zoneForDistance, speciesPool, speciesWeight, pickSpecies,
  rollWeightKg, coinValue, tournamentPoints, biteDelay, hookQuality,
  startFight, stepFight, freshSave, questProgress, claimableQuests, recordCatch,
  speciesById,
} from '../game/src/logic.js';
import {
  BOSS_METER_MAX, BOSSES, bossForLocation, bossMeterGain, bossReady,
  rollBoss, applyBossToFight, bossSpecies, bossBounty,
} from '../game/src/boss.js';
import {
  LIVEWELL_CAP, dailyPriceMult, marketPrice, addToLivewell,
  aquariumValue, sellLivewell, hottestCatch,
} from '../game/src/market.js';

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`ok ${passed} - ${name}`);
}

check('24 species across 5 rarity tiers', () => {
  assert.equal(SPECIES.length, 24);
  const byRarity = [0, 0, 0, 0, 0];
  for (const s of SPECIES) byRarity[s.rarity] += 1;
  assert.deepEqual(byRarity, [8, 6, 5, 3, 2]);
  assert.equal(new Set(SPECIES.map((s) => s.id)).size, 24);
});

check('seeded rng is deterministic and in range', () => {
  const a = makeRng(1234), b = makeRng(1234);
  for (let i = 0; i < 100; i++) {
    const v = a();
    assert.equal(v, b());
    assert.ok(v >= 0 && v < 1);
  }
  assert.equal(dailySeed(new Date(2026, 11, 13)), dailySeed(new Date(2026, 11, 13)));
  assert.notEqual(dailySeed(new Date(2026, 11, 13)), dailySeed(new Date(2026, 11, 14)));
  assert.notEqual(hashSeed('a'), hashSeed('b'));
});

check('cast distance grows with power and rod; zones split by distance', () => {
  assert.ok(castDistance(1, 0) > castDistance(0.2, 0));
  assert.ok(castDistance(1, 4) > castDistance(1, 0));
  assert.equal(zoneForDistance(10), 'shallows');
  assert.equal(zoneForDistance(30), 'reef');
  assert.equal(zoneForDistance(60), 'deep');
  // A max-power cast with the best rod reaches deep water everywhere.
  assert.equal(zoneForDistance(castDistance(1, 4)), 'deep');
});

check('every zone/location combo has a non-empty species pool', () => {
  for (const zone of ['shallows', 'reef', 'deep']) {
    for (let loc = 0; loc < 3; loc++) {
      const pool = speciesPool({ zone, location: loc });
      assert.ok(pool.length >= 2, `${zone}@${loc} pool=${pool.length}`);
      for (const s of pool) {
        assert.ok(s.zones.includes(zone) && s.loc.includes(loc));
      }
    }
  }
});

check('legendaries only live in deep/reef water at reef/trench', () => {
  for (const s of SPECIES.filter((x) => x.rarity === 4)) {
    assert.ok(!s.zones.includes('shallows'));
    assert.ok(!s.loc.includes(0));
  }
});

check('pickSpecies respects pool and is seed-deterministic', () => {
  const ctx = { zone: 'deep', location: 2, bait: 'worm', phase: 'night', weather: 'storm' };
  const seq = (seed) => {
    const r = makeRng(seed);
    return Array.from({ length: 20 }, () => pickSpecies(ctx, r).id).join(',');
  };
  assert.equal(seq(7), seq(7));
  const poolIds = new Set(speciesPool(ctx).map((s) => s.id));
  for (const id of seq(9).split(',')) assert.ok(poolIds.has(id));
});

check('golden bait and storm multiply legendary odds', () => {
  const lev = speciesById('leviathan');
  const base = speciesWeight(lev, { bait: 'worm', phase: 'day', weather: 'calm' });
  const gold = speciesWeight(lev, { bait: 'gold', phase: 'day', weather: 'calm' });
  const storm = speciesWeight(lev, { bait: 'worm', phase: 'day', weather: 'storm' });
  assert.ok(gold > base * 10, `gold ${gold} vs base ${base}`);
  assert.ok(storm > base * 3);
  // Common fish are barely affected by bait.
  const minnow = speciesById('minnow');
  assert.equal(
    speciesWeight(minnow, { bait: 'gold', phase: 'day', weather: 'calm' }),
    speciesWeight(minnow, { bait: 'worm', phase: 'day', weather: 'calm' }),
  );
});

check('weight rolls stay in range and skew small', () => {
  const tuna = speciesById('tuna');
  const r = makeRng(3);
  let sum = 0;
  for (let i = 0; i < 2000; i++) {
    const kg = rollWeightKg(tuna, r);
    assert.ok(kg >= tuna.kg[0] && kg <= tuna.kg[1]);
    sum += kg;
  }
  assert.ok(sum / 2000 < (tuna.kg[0] + tuna.kg[1]) / 2);
});

check('coin value scales with rarity, weight and perfect hook', () => {
  const minnow = speciesById('minnow'), lev = speciesById('leviathan');
  assert.ok(coinValue(lev, 100) > coinValue(minnow, 0.5) * 100);
  assert.ok(coinValue(minnow, 2) > coinValue(minnow, 0.5));
  assert.equal(coinValue(minnow, 1, true), Math.round(coinValue(minnow, 1) * 1.5));
  assert.ok(tournamentPoints(lev, 100) > tournamentPoints(minnow, 0.5));
});

check('bite delay is positive and faster with better bait/weather', () => {
  const slow = biteDelay({ bait: 'worm', phase: 'day', weather: 'calm' }, makeRng(1));
  const fast = biteDelay({ bait: 'storm', phase: 'dawn', weather: 'rain' }, makeRng(1));
  assert.ok(slow > 0.7 && fast >= 0.7);
  assert.ok(fast < slow);
});

check('hook quality windows', () => {
  assert.equal(hookQuality(0), 'perfect');
  assert.equal(hookQuality(0.12), 'perfect');
  assert.equal(hookQuality(-0.3), 'good');
  assert.equal(hookQuality(0.9), 'miss');
});

function simulateFight(speciesId, kg, strategy, lineLevel = 0, seed = 11) {
  const f = startFight(speciesById(speciesId), kg, 40);
  const r = makeRng(seed);
  for (let i = 0; i < 60 * 120 && !f.result; i++) {
    stepFight(f, 1 / 60, strategy(f), lineLevel, r);
  }
  return f;
}

check('smart reeling (ease off in danger) lands a common fish', () => {
  const f = simulateFight('perch', 1.2, (s) => s.tension < 70 && s.surge <= 0 && s.jump <= 0);
  assert.equal(f.result, 'caught');
});

check('holding reel forever snaps the line on a strong fish', () => {
  const f = simulateFight('sword', 25, () => true);
  assert.equal(f.result, 'broke');
});

check('never reeling lets the fish escape', () => {
  const f = simulateFight('bass', 3, () => false);
  assert.equal(f.result, 'escaped');
});

check('better line tolerates more tension before breaking', () => {
  const weak = simulateFight('tuna', 12, () => true, 0);
  const strong = simulateFight('tuna', 12, () => true, 4);
  assert.equal(weak.result, 'broke');
  assert.ok(strong.time > weak.time, `strong ${strong.time} vs weak ${weak.time}`);
});

check('a legendary is catchable with patient play and top gear', () => {
  const f = simulateFight('leviathan', 120, (s) => s.tension < 62 && s.surge <= 0 && s.jump <= 0, 4, 5);
  assert.equal(f.result, 'caught');
});

check('fight state stays in bounds', () => {
  const f = startFight(speciesById('kraken'), 20, 55);
  const r = makeRng(2);
  for (let i = 0; i < 3600 && !f.result; i++) {
    stepFight(f, 1 / 60, i % 90 < 45, 2, r);
    assert.ok(f.tension >= 0 && f.tension <= 130);
    assert.ok(f.distance >= 0);
    assert.ok(f.stamina >= 0);
  }
});

check('recordCatch updates journal, stats and coins', () => {
  const save = freshSave();
  const before = save.coins;
  const { coins, isNew } = recordCatch(save, speciesById('koi'), 3.2, { perfect: true, weather: 'storm' });
  assert.ok(isNew && coins > 0);
  assert.equal(save.coins, before + coins);
  assert.equal(save.journal.koi.bestKg, 3.2);
  assert.equal(save.stats.caught, 1);
  assert.equal(save.stats.perfect, 1);
  assert.equal(save.stats.stormCaught, 1);
  const again = recordCatch(save, speciesById('koi'), 1.0, {});
  assert.equal(again.isNew, false);
  assert.equal(save.journal.koi.bestKg, 3.2); // best kept
  assert.equal(save.journal.koi.count, 2);
});

check('quests progress and become claimable', () => {
  const save = freshSave();
  assert.equal(claimableQuests(save).length, 0);
  for (let i = 0; i < 5; i++) recordCatch(save, speciesById('minnow'), 0.4, {});
  const q1 = QUESTS.find((q) => q.id === 'q1');
  assert.equal(questProgress(save, q1), 5);
  assert.ok(claimableQuests(save).some((q) => q.id === 'q1'));
  save.questsDone.push('q1');
  assert.ok(!claimableQuests(save).some((q) => q.id === 'q1'));
});

check('baits and locations are priced sensibly', () => {
  assert.equal(BAITS[0].cost, 0); // a free bait always exists
  for (let i = 1; i < BAITS.length; i++) assert.ok(BAITS[i].rareBoost > BAITS[i - 1].rareBoost);
  assert.equal(LOCATIONS[0].unlock, 0);
  assert.ok(LOCATIONS[2].unlock > LOCATIONS[1].unlock);
});

check('tournament seed gives everyone the same species sequence', () => {
  const run = () => {
    const r = makeRng(dailySeed(new Date(2026, 11, 14)));
    return Array.from({ length: 10 }, () =>
      pickSpecies({ zone: 'reef', location: 0, bait: 'worm', phase: 'dawn', weather: 'calm' }, r).id).join(',');
  };
  assert.equal(run(), run());
});

check('boss meter fills faster on rare fish and full meter forces the boss', () => {
  assert.ok(bossMeterGain(speciesById('leviathan')) > bossMeterGain(speciesById('minnow')));
  assert.equal(bossReady(BOSS_METER_MAX), true);
  assert.equal(bossReady(BOSS_METER_MAX - 1), false);
  const ctx = { zone: 'deep', location: 2, bait: 'worm', phase: 'night', weather: 'calm' };
  assert.equal(rollBoss(ctx, BOSS_METER_MAX, makeRng(1)).name, 'OLD LANTERN');
  assert.equal(rollBoss(ctx, 0, makeRng(1)), null);
  for (const boss of BOSSES) assert.ok(bossSpecies(boss).rarity >= 3);
  assert.equal(bossForLocation(1).name, 'AURORA MAW');
});

check('boss fight has deeper stamina and pays a bounty', () => {
  const boss = bossForLocation(0);
  const fight = applyBossToFight(startFight(bossSpecies(boss), 6, 30), boss);
  assert.equal(fight.boss, boss);
  assert.ok(fight.maxStamina > 150);
  assert.equal(bossBounty(boss, true), Math.round(boss.bounty * 1.5));
});

check('livewell keeps fish, releases the smallest when full', () => {
  const save = freshSave();
  for (let i = 0; i < LIVEWELL_CAP; i++) addToLivewell(save, speciesById('perch'), 1 + i * 0.1);
  assert.equal(save.livewell.length, LIVEWELL_CAP);
  const big = addToLivewell(save, speciesById('tuna'), 14);
  assert.equal(big.kept, true);
  assert.equal(big.released.kg, 1);
  const small = addToLivewell(save, speciesById('minnow'), 0.2);
  assert.equal(small.kept, false);
  assert.equal(save.livewell.length, LIVEWELL_CAP);
});

check('market prices swing daily and selling pays out', () => {
  const seed = dailySeed(new Date(2026, 11, 14));
  const mult = dailyPriceMult('koi', seed);
  assert.ok(mult >= 0.6 && mult <= 2.4);
  assert.equal(dailyPriceMult('koi', seed), mult);
  const save = freshSave();
  addToLivewell(save, speciesById('koi'), 4);
  addToLivewell(save, speciesById('tuna'), 12);
  const value = aquariumValue(save, seed);
  assert.ok(value > 0);
  assert.ok(hottestCatch(save, seed).mult >= 0.6);
  const coinsBefore = save.coins;
  const { coins, count } = sellLivewell(save, seed);
  assert.equal(count, 2);
  assert.equal(coins, value);
  assert.equal(save.coins, coinsBefore + coins);
  assert.equal(save.livewell.length, 0);
  assert.equal(marketPrice({ speciesId: 'koi', kg: 4 }, seed) > 0, true);
});

console.log(`\n${passed} tests passed`);
