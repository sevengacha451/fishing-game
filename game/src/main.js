// main.js — Lantern Tide: cast, fight and collect 24 species across dawn,
// storm and moonlit waters, with quests and upgrades.
// Canvas game, offline, keyboard + mouse + touch. Rules live in logic.js.
import {
  SPECIES, RARITIES, BAITS, LOCATIONS, ROD_LEVELS, LINE_LEVELS, QUESTS,
  PHASES, speciesById, makeRng, dailySeed, castDistance, zoneForDistance,
  pickSpecies, rollWeightKg, biteDelay, hookQuality, startFight, stepFight,
  freshSave, questProgress, claimableQuests, recordCatch, tournamentPoints,
} from './logic.js';
import {
  BOSS_METER_MAX, bossForLocation, bossMeterGain, bossReady, rollBoss,
  applyBossToFight, bossSpecies, bossBounty,
} from './boss.js';
import {
  LIVEWELL_CAP, dailyPriceMult, marketPrice, addToLivewell,
  aquariumValue, sellLivewell, hottestCatch,
} from './market.js';

const W = 1280, H = 720;
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot'); // menu | fight | journal | storm (staged frames)

// --- Save --------------------------------------------------------------------
const SAVE_KEY = 'lantern-tide-save-v1';
let save = freshSave();
if (!SHOT) {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (raw) save = { ...freshSave(), ...JSON.parse(raw) };
  } catch { /* private mode: play unsaved */ }
}
function persist() {
  if (SHOT) return;
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch { /* ignore */ }
}

// --- Game state ---------------------------------------------------------------
const G = {
  screen: 'menu',        // menu | play
  mode: 'free',          // free | tournament
  phaseIdx: 0,           // dawn day dusk night
  weather: 'calm',
  clock: 0,              // seconds in current phase
  state: 'idle',         // idle power angle casting waiting bite fight caught result
  overlay: null,         // journal quests shop help pause
  paused: false,
  power: 0, powerDir: 1, angle: 45, angleDir: 1,
  cast: null,            // { metres, zone, x, y, vx, vy, t }
  bobber: null,          // { x, y, biteIn, nibbleIn, dip }
  bite: null,            // { species, kg, t, window }
  fight: null,
  caught: null,          // { species, kg, coins, isNew, perfect }
  message: '', messageT: 0,
  tourney: null,         // { castsLeft, score, rng }
  particles: [],
  shake: 0,
  t: 0,
};
let rng = makeRng((Date.now() % 2147483647) >>> 0);
const phase = () => PHASES[G.phaseIdx];
const bait = () => BAITS.find((b) => b.id === save.bait) || BAITS[0];

function say(text, secs = 3) { G.message = text; G.messageT = secs; }
function burst(x, y, n, color, speed = 160) {
  for (let i = 0; i < n; i++) {
    const a = rng() * Math.PI * 2, v = (0.3 + rng() * 0.7) * speed;
    G.particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 90, life: 0.7 + rng() * 0.5, color, r: 3 + rng() * 5 });
  }
}

// --- Audio (generated, no assets) ---------------------------------------------
let audio = null;
function ensureAudio() {
  if (audio || save.muted) return;
  try { audio = new (window.AudioContext || window.webkitAudioContext)(); } catch { audio = null; }
}
function tone(freq, dur, type = 'sine', gain = 0.12, when = 0) {
  if (!audio || save.muted) return;
  const t0 = audio.currentTime + when;
  const osc = audio.createOscillator(), g = audio.createGain();
  osc.type = type; osc.frequency.setValueAtTime(freq, t0);
  g.gain.setValueAtTime(gain, t0);
  g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
  osc.connect(g).connect(audio.destination);
  osc.start(t0); osc.stop(t0 + dur);
}
function noiseBurst(dur = 0.35, gain = 0.16) {
  if (!audio || save.muted) return;
  const n = Math.floor(audio.sampleRate * dur);
  const buf = audio.createBuffer(1, n, audio.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < n; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / n);
  const src = audio.createBufferSource(); src.buffer = buf;
  const filter = audio.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = 900;
  const g = audio.createGain(); g.gain.value = gain;
  src.connect(filter).connect(g).connect(audio.destination);
  src.start();
}
const sfx = {
  cast: () => tone(520, 0.18, 'triangle', 0.08),
  splash: () => noiseBurst(0.4, 0.18),
  plip: () => tone(880, 0.09, 'sine', 0.1),
  bite: () => { tone(1175, 0.12, 'square', 0.07); tone(1568, 0.16, 'square', 0.07, 0.1); },
  click: () => tone(1900, 0.03, 'square', 0.035),
  jingle: () => [659, 784, 988, 1319].forEach((f, i) => tone(f, 0.22, 'triangle', 0.12, i * 0.11)),
  legendary: () => [523, 659, 784, 1047, 1319, 1568].forEach((f, i) => tone(f, 0.34, 'triangle', 0.13, i * 0.13)),
  snap: () => { noiseBurst(0.15, 0.2); tone(160, 0.3, 'sawtooth', 0.1); },
  coin: () => { tone(1319, 0.1, 'square', 0.06); tone(1760, 0.18, 'square', 0.06, 0.08); },
};

// --- Flow ---------------------------------------------------------------------
function startPlay(mode) {
  ensureAudio();
  G.screen = 'play';
  G.mode = mode;
  G.state = 'idle';
  G.overlay = null;
  if (mode === 'tournament') {
    G.tourney = { castsLeft: 10, score: 0, rng: makeRng(dailySeed()) };
    say('Daily Tournament: 10 casts. Biggest score wins!', 4);
  } else {
    G.tourney = null;
    say('Pick a bait, then CAST. Farther casts reach deeper water.', 4);
  }
}
function castRng() { return G.mode === 'tournament' && G.tourney ? G.tourney.rng : rng; }

function beginCast() {
  if (G.state !== 'idle') return;
  const cost = bait().cost;
  if (save.coins < cost) { say(`Not enough coins for ${bait().name}. Worms are free!`); save.bait = 'worm'; persist(); return; }
  save.coins -= cost; persist();
  G.state = 'power'; G.power = 0; G.powerDir = 1;
  say('Click / SPACE to lock POWER…', 2.5);
}
function lockPower() {
  G.state = 'angle'; G.angle = 10; G.angleDir = 1;
  say('…now lock the ANGLE. 45° flies farthest!', 2.5);
}
function launchCast() {
  const angleFactor = 1 - Math.abs(G.angle - 45) / 90; // 0.5..1
  const metres = Math.max(5, Math.round(castDistance(G.power, save.rod) * (0.55 + 0.45 * angleFactor)));
  const zone = zoneForDistance(metres);
  const targetX = 330 + Math.min(1, metres / 80) * 820;
  G.cast = { metres, zone, x: 384, y: 243, t: 0, targetX };
  G.state = 'casting';
  sfx.cast();
}
function landCast() {
  const { metres, zone, targetX } = G.cast;
  const r = castRng();
  const ctxPick = { zone, location: save.location, bait: save.bait, phase: phase(), weather: G.weather };
  const boss = rollBoss(ctxPick, save.bossMeter || 0, r);
  const species = boss ? bossSpecies(boss) : pickSpecies(ctxPick, r);
  G.bobber = {
    x: targetX, y: 512, metres, zone, boss,
    biteIn: biteDelay(ctxPick, r), nibbleIn: 0.8 + r() * 1.4, dip: 0,
    species, kg: species ? rollWeightKg(species, r) : 0,
  };
  G.state = 'waiting';
  sfx.splash();
  burst(targetX, 512, 16, '#e0f2fe', 130);
  say(boss ? `The water goes still… ${boss.name} is circling!` : `${metres} m — ${zone} water. Wait for the bite…`, 3);
  if (G.mode === 'tournament' && G.tourney) G.tourney.castsLeft -= 1;
}
function startBite() {
  G.bite = { t: 0, window: 0.9 };
  G.state = 'bite';
  sfx.bite();
  burst(G.bobber.x, 505, 22, '#fef08a', 180);
}
function hook() {
  if (G.state !== 'bite') return;
  const offset = G.bite.t - G.bite.window / 2;
  const quality = hookQuality(offset);
  if (quality === 'miss') {
    G.state = 'idle'; G.bobber = null; G.bite = null;
    say('Too slow — it stole the bait!', 3);
    sfx.snap();
    afterCastResolved();
    return;
  }
  const perfect = quality === 'perfect';
  G.fight = startFight(G.bobber.species, G.bobber.kg, G.bobber.metres, perfect);
  if (G.bobber.boss) applyBossToFight(G.fight, G.bobber.boss);
  G.fightX = G.bobber.x;
  G.state = 'fight';
  G.bite = null;
  say(G.fight.boss ? `${G.fight.boss.name} — ${G.fight.boss.title}! HOLD ON!`
    : perfect ? 'PERFECT HOOK! +50% coins if you land it!' : 'Hooked! Hold to reel — ease off on surges!', 3.5);
  sfx.plip();
}
function resolveFight() {
  const f = G.fight;
  if (f.result === 'caught') {
    const { coins, isNew } = recordCatch(save, f.species, f.kg, { perfect: f.perfect, weather: G.weather });
    const kept = addToLivewell(save, f.species, f.kg);
    let bounty = 0;
    if (f.boss) {
      bounty = bossBounty(f.boss, f.perfect);
      save.coins += bounty;
      save.bossesCaught = (save.bossesCaught || 0) + 1;
      save.bossMeter = 0;
    } else {
      save.bossMeter = Math.min(BOSS_METER_MAX, (save.bossMeter || 0) + bossMeterGain(f.species));
    }
    let points = 0;
    if (G.mode === 'tournament' && G.tourney) {
      points = tournamentPoints(f.species, f.kg);
      G.tourney.score += points;
    }
    G.caught = {
      species: f.species, kg: f.kg, coins, isNew, perfect: f.perfect, points,
      boss: f.boss || null, bounty, kept: kept.kept,
      marketValue: marketPrice({ speciesId: f.species.id, kg: f.kg }),
    };
    G.state = 'caught';
    burst(640, 330, 42, RARITIES[f.species.rarity].color, 260);
    if (f.species.rarity === 4) sfx.legendary(); else sfx.jingle();
    persist();
  } else {
    G.state = 'idle';
    if (f.boss) save.bossMeter = Math.floor((save.bossMeter || 0) / 2);
    say(f.boss ? `${f.boss.name} escapes into the deep… the meter cools.`
      : f.result === 'broke' ? 'SNAP! The line broke. Ease off when tension pins red!' : 'It slipped away — keep some tension on the line!', 4);
    sfx.snap();
    G.shake = 0.4;
    afterCastResolved();
  }
  G.fight = null; G.bobber = null;
}
function afterCastResolved() {
  if (G.mode === 'tournament' && G.tourney && G.tourney.castsLeft <= 0 && G.state === 'idle') {
    const today = new Date().toDateString();
    if (save.tournamentDay !== today || G.tourney.score > save.tournamentBest) {
      save.tournamentBest = G.tourney.score; save.tournamentDay = today; persist();
    }
    G.state = 'result';
  }
}
function dismissCaught() {
  G.caught = null;
  G.state = 'idle';
  afterCastResolved();
}

// --- Update -------------------------------------------------------------------
let reelClickT = 0;
function update(dt) {
  G.t += dt;
  if (G.messageT > 0) G.messageT -= dt;
  if (G.shake > 0) G.shake -= dt;
  for (const p of G.particles) {
    p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 420 * dt; p.life -= dt;
  }
  G.particles = G.particles.filter((p) => p.life > 0);
  if (G.paused || G.overlay) return;

  // Day cycle + weather drift (free play and tournament alike).
  if (G.screen === 'play' && !SHOT) {
    G.clock += dt;
    if (G.clock > 50) {
      G.clock = 0;
      G.phaseIdx = (G.phaseIdx + 1) % 4;
      if (rng() < 0.45) G.weather = ['calm', 'calm', 'rain', 'storm'][Math.floor(rng() * 4)];
      say(`${phase()[0].toUpperCase() + phase().slice(1)} · ${G.weather}. Bite patterns shift…`, 3);
    }
  }

  if (G.state === 'power') {
    G.power += G.powerDir * dt * 1.15;
    if (G.power >= 1) { G.power = 1; G.powerDir = -1; }
    if (G.power <= 0) { G.power = 0; G.powerDir = 1; }
  } else if (G.state === 'angle') {
    G.angle += G.angleDir * dt * 95;
    if (G.angle >= 80) { G.angle = 80; G.angleDir = -1; }
    if (G.angle <= 10) { G.angle = 10; G.angleDir = 1; }
  } else if (G.state === 'casting') {
    const c = G.cast;
    c.t += dt / 0.85;
    const t = Math.min(1, c.t);
    c.x = 384 + (c.targetX - 384) * t;
    c.y = 243 + (512 - 243) * t - Math.sin(t * Math.PI) * 190;
    if (c.t >= 1) landCast();
  } else if (G.state === 'waiting' && G.bobber) {
    const b = G.bobber;
    b.biteIn -= dt;
    b.nibbleIn -= dt;
    b.dip = Math.max(0, b.dip - dt * 3);
    if (b.nibbleIn <= 0 && b.biteIn > 0.4) {
      b.nibbleIn = 0.7 + rng() * 1.6;
      b.dip = 1;
      sfx.plip();
      burst(b.x, 508, 5, '#bae6fd', 70);
    }
    if (b.biteIn <= 0) startBite();
  } else if (G.state === 'bite' && G.bite) {
    G.bite.t += dt;
    if (G.bite.t > G.bite.window + 0.35) hook(); // window gone: counts as miss
  } else if (G.state === 'fight' && G.fight) {
    const reeling = input.holding;
    stepFight(G.fight, dt, reeling, save.line, rng);
    if (reeling) {
      reelClickT -= dt;
      if (reelClickT <= 0) { reelClickT = 0.09; sfx.click(); }
      if (rng() < 0.35) burst(G.fightX || 800, 505, 2, '#e0f2fe', 110);
    }
    if (G.fight.surge > 0 || G.fight.jump > 0) G.shake = Math.max(G.shake, 0.08);
    if (G.fight.result) resolveFight();
  }
}

// --- Input --------------------------------------------------------------------
const input = { holding: false };
let buttons = []; // rebuilt every frame by the renderer
function press(x, y) {
  ensureAudio();
  if (audio && audio.state === 'suspended') audio.resume();
  for (const b of buttons) {
    if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h && !b.disabled) {
      b.action();
      return true;
    }
  }
  // Canvas press = the context action.
  if (G.screen !== 'play' || G.overlay || G.paused) return false;
  if (G.state === 'power') lockPower();
  else if (G.state === 'angle') launchCast();
  else if (G.state === 'bite') hook();
  else if (G.state === 'caught') dismissCaught();
  return true;
}
function canvasPos(ev) {
  const rect = canvas.getBoundingClientRect();
  const src = ev.touches ? ev.touches[0] : ev;
  return {
    x: (src.clientX - rect.left) * (W / rect.width),
    y: (src.clientY - rect.top) * (H / rect.height),
  };
}
canvas.addEventListener('mousedown', (ev) => { const p = canvasPos(ev); input.holding = true; press(p.x, p.y); });
window.addEventListener('mouseup', () => { input.holding = false; });
canvas.addEventListener('touchstart', (ev) => { ev.preventDefault(); const p = canvasPos(ev); input.holding = true; press(p.x, p.y); }, { passive: false });
window.addEventListener('touchend', () => { input.holding = false; });
window.addEventListener('keydown', (ev) => {
  if (ev.repeat) return;
  const k = ev.key.toLowerCase();
  if (k === ' ' || k === 'enter') {
    ev.preventDefault();
    input.holding = true;
    ensureAudio();
    if (G.screen === 'menu') startPlay('free');
    else if (!G.overlay && !G.paused) {
      if (G.state === 'idle') beginCast();
      else if (G.state === 'power') lockPower();
      else if (G.state === 'angle') launchCast();
      else if (G.state === 'bite') hook();
      else if (G.state === 'caught') dismissCaught();
    }
  } else if (k === 'p' || k === 'escape') {
    if (G.overlay) G.overlay = null;
    else if (G.screen === 'play') G.paused = !G.paused;
  } else if (k === 'j') G.overlay = G.overlay === 'journal' ? null : 'journal';
  else if (k === 'q') G.overlay = G.overlay === 'quests' ? null : 'quests';
  else if (k === 's') G.overlay = G.overlay === 'shop' ? null : 'shop';
  else if (k === 'a') G.overlay = G.overlay === 'market' ? null : 'market';
  else if (k === 'h') G.overlay = G.overlay === 'help' ? null : 'help';
  else if (k === 'm') { save.muted = !save.muted; persist(); }
  else if (k >= '1' && k <= '5' && G.state === 'idle') { save.bait = BAITS[Number(k) - 1].id; persist(); }
});
window.addEventListener('keyup', (ev) => {
  if (ev.key === ' ' || ev.key === 'Enter') input.holding = false;
});

// --- Rendering ----------------------------------------------------------------
const PALETTES = {
  dawn: { sky: ['#2b2a6b', '#6d28d9', '#c026d3', '#f97316', '#fbbf24'], water: ['#0e5a74', '#0b4a63', '#083a52'], orb: '#ffd166', orbY: 400, mountain: '#3b2d6e', cloud: '#fda4af' },
  day: { sky: ['#1d9bf0', '#38bdf8', '#7dd3fc', '#bae6fd', '#e0f2fe'], water: ['#0891b2', '#0e7490', '#155e75'], orb: '#fff7ae', orbY: 120, mountain: '#2f7d6d', cloud: '#ffffff' },
  dusk: { sky: ['#1e1b4b', '#581c87', '#a21caf', '#e11d63', '#fb923c'], water: ['#1e3a5f', '#17304f', '#10233c'], orb: '#ffb37a', orbY: 415, mountain: '#2a1e52', cloud: '#f9a8d4' },
  night: { sky: ['#020617', '#0b1226', '#14213d', '#1d2f52', '#27406b'], water: ['#0a3a56', '#082f49', '#062338'], orb: '#f8fafc', orbY: 110, mountain: '#0d1830', cloud: '#334155' },
};
const HORIZON = 468;

function rr(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function text(str, x, y, size, color = '#fff', align = 'center', weight = 800) {
  ctx.font = `${weight} ${size}px "Segoe UI", system-ui, Arial, sans-serif`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.lineWidth = Math.max(3, size / 9);
  ctx.strokeStyle = 'rgba(2,12,27,0.85)';
  ctx.strokeText(str, x, y);
  ctx.fillStyle = color;
  ctx.fillText(str, x, y);
}
function addButton(x, y, w, h, label, action, opts = {}) {
  const { fill = '#f59e0b', color = '#1c1005', size = 30, disabled = false, sub = null } = opts;
  ctx.save();
  if (disabled) ctx.globalAlpha = 0.45;
  rr(x, y + 5, w, h, 16); ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.fill();
  rr(x, y, w, h, 16); ctx.fillStyle = fill; ctx.fill();
  ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.stroke();
  text(label, x + w / 2, y + h / 2 - (sub ? 13 : 0), size, color);
  if (sub) text(sub, x + w / 2, y + h / 2 + 22, 19, color, 'center', 700);
  ctx.restore();
  buttons.push({ x, y, w, h, action, disabled });
}

// Chunky fish. size = body length px, facing left unless flip.
function drawFish(x, y, size, species, opts = {}) {
  const { flip = false, angle = 0, silhouette = false, wiggle = 0 } = opts;
  const [body, belly, accent] = silhouette ? ['#16283f', '#16283f', '#16283f'] : species.colors;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  if (flip) ctx.scale(-1, 1);
  const L = size, Hh = size * 0.46;
  if (!silhouette && species.pattern === 'glow') {
    const glow = ctx.createRadialGradient(0, 0, 10, 0, 0, L * 0.75);
    glow.addColorStop(0, accent + '55');
    glow.addColorStop(1, accent + '00');
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(0, 0, L * 0.75, 0, Math.PI * 2); ctx.fill();
  }
  const tailSwing = Math.sin(wiggle) * L * 0.06;
  // Tail fin
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.moveTo(L * 0.34, 0);
  ctx.lineTo(L * 0.62, -Hh * 0.62 + tailSwing);
  ctx.lineTo(L * 0.56, 0);
  ctx.lineTo(L * 0.62, Hh * 0.62 + tailSwing);
  ctx.closePath(); ctx.fill();
  // Dorsal fin
  ctx.beginPath();
  ctx.moveTo(-L * 0.08, -Hh * 0.42);
  ctx.quadraticCurveTo(L * 0.12, -Hh * 0.95, L * 0.3, -Hh * 0.36);
  ctx.quadraticCurveTo(L * 0.08, -Hh * 0.28, -L * 0.08, -Hh * 0.42);
  ctx.fill();
  // Body
  const bodyPath = new Path2D();
  bodyPath.moveTo(-L * 0.5, 0);
  bodyPath.quadraticCurveTo(-L * 0.28, -Hh * 0.62, L * 0.1, -Hh * 0.52);
  bodyPath.quadraticCurveTo(L * 0.42, -Hh * 0.34, L * 0.44, 0);
  bodyPath.quadraticCurveTo(L * 0.42, Hh * 0.34, L * 0.1, Hh * 0.52);
  bodyPath.quadraticCurveTo(-L * 0.28, Hh * 0.62, -L * 0.5, 0);
  ctx.fillStyle = body;
  ctx.fill(bodyPath);
  ctx.save();
  ctx.clip(bodyPath);
  // Gradient body: deep back fading to a bright belly.
  if (!silhouette) {
    const grad = ctx.createLinearGradient(0, -Hh * 0.62, 0, Hh * 0.62);
    grad.addColorStop(0, body);
    grad.addColorStop(0.55, body);
    grad.addColorStop(1, belly);
    ctx.fillStyle = grad;
    ctx.fillRect(-L * 0.55, -Hh * 0.7, L * 1.1, Hh * 1.4);
    // Scale rows: overlapping arcs that catch the light.
    ctx.strokeStyle = 'rgba(255,255,255,0.34)';
    ctx.lineWidth = Math.max(1.6, L * 0.008);
    const scaleR = L * 0.052;
    for (let row = 0; row < 5; row++) {
      const sy = -Hh * 0.36 + row * Hh * 0.19;
      for (let col = 0; col < 9; col++) {
        const sx = -L * 0.34 + col * L * 0.095 + (row % 2) * L * 0.045;
        ctx.beginPath();
        ctx.arc(sx, sy, scaleR, Math.PI * 0.12, Math.PI * 0.88);
        ctx.stroke();
      }
    }
    // Wet sheen along the back.
    const sheen = ctx.createLinearGradient(0, -Hh * 0.62, 0, -Hh * 0.05);
    sheen.addColorStop(0, 'rgba(255,255,255,0.5)');
    sheen.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = sheen;
    ctx.fillRect(-L * 0.55, -Hh * 0.66, L * 1.1, Hh * 0.62);
  }
  // Belly
  ctx.fillStyle = belly;
  ctx.globalAlpha = silhouette ? 1 : 0.55;
  ctx.beginPath();
  ctx.ellipse(-L * 0.02, Hh * 0.46, L * 0.42, Hh * 0.3, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;
  if (!silhouette) {
    if (species.pattern === 'stripes') {
      ctx.fillStyle = accent;
      for (let i = 0; i < 4; i++) {
        ctx.save();
        ctx.translate(-L * 0.18 + i * L * 0.16, 0);
        ctx.rotate(0.22);
        ctx.fillRect(-L * 0.035, -Hh * 0.6, L * 0.07, Hh * 1.2);
        ctx.restore();
      }
    } else if (species.pattern === 'spots' || species.pattern === 'glow') {
      ctx.fillStyle = accent;
      const spots = [[-0.3, -0.18, 0.055], [-0.12, 0.05, 0.07], [0.05, -0.22, 0.05], [0.16, 0.12, 0.065], [0.3, -0.1, 0.045], [-0.2, 0.24, 0.04]];
      for (const [sx, sy, sr] of spots) {
        ctx.beginPath(); ctx.arc(sx * L, sy * Hh * 1.6, Math.min(sr * L, 30), 0, Math.PI * 2); ctx.fill();
      }
    }
    // Gill curve
    ctx.strokeStyle = 'rgba(0,0,0,0.28)';
    ctx.lineWidth = Math.max(2, L * 0.016);
    ctx.beginPath();
    ctx.arc(-L * 0.16, 0, Hh * 0.4, -1.1, 1.1);
    ctx.stroke();
  }
  ctx.restore();
  ctx.lineWidth = Math.max(2, L * 0.014);
  ctx.strokeStyle = 'rgba(2,12,27,0.55)';
  ctx.stroke(bodyPath);
  // Pectoral fin
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.moveTo(-L * 0.08, Hh * 0.18);
  ctx.quadraticCurveTo(L * 0.1, Hh * 0.62, L * 0.2, Hh * 0.3);
  ctx.quadraticCurveTo(L * 0.02, Hh * 0.12, -L * 0.08, Hh * 0.18);
  ctx.fill();
  if (!silhouette) {
    // Eye
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.arc(-L * 0.34, -Hh * 0.16, L * 0.075, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#0b1220';
    ctx.beginPath(); ctx.arc(-L * 0.365, -Hh * 0.16, L * 0.042, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.arc(-L * 0.38, -Hh * 0.2, L * 0.016, 0, Math.PI * 2); ctx.fill();
    // Mouth
    ctx.strokeStyle = 'rgba(2,12,27,0.7)';
    ctx.lineWidth = Math.max(2, L * 0.018);
    ctx.beginPath();
    ctx.arc(-L * 0.47, Hh * 0.1, L * 0.055, 0.4, 2.2);
    ctx.stroke();
  }
  ctx.restore();
}

function drawScene() {
  const pal = PALETTES[phase()];
  const t = G.t;
  // Sky bands (banded = saturated + compresses well)
  const bandH = HORIZON / pal.sky.length;
  pal.sky.forEach((c, i) => { ctx.fillStyle = c; ctx.fillRect(0, i * bandH, W, bandH + 1); });
  // Stars at night/dawn
  if (phase() === 'night' || phase() === 'dusk') {
    const starRng = makeRng(42);
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    for (let i = 0; i < 90; i++) {
      const sx = starRng() * W, sy = starRng() * 330, sr = 1 + starRng() * 2.2;
      ctx.beginPath(); ctx.arc(sx, sy, sr, 0, Math.PI * 2); ctx.fill();
    }
  }
  // Sun / moon with halo
  const orbX = phase() === 'night' ? 1060 : 980;
  const halo = ctx.createRadialGradient(orbX, pal.orbY, 10, orbX, pal.orbY, 190);
  halo.addColorStop(0, pal.orb + 'aa'); halo.addColorStop(1, pal.orb + '00');
  ctx.fillStyle = halo;
  ctx.beginPath(); ctx.arc(orbX, pal.orbY, 190, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = pal.orb;
  ctx.beginPath(); ctx.arc(orbX, pal.orbY, phase() === 'night' ? 46 : 62, 0, Math.PI * 2); ctx.fill();
  if (phase() === 'night') {
    ctx.fillStyle = pal.sky[2];
    ctx.beginPath(); ctx.arc(orbX + 26, pal.orbY - 14, 40, 0, Math.PI * 2); ctx.fill();
  }
  // Clouds (chunky)
  ctx.fillStyle = pal.cloud;
  ctx.globalAlpha = G.weather === 'calm' ? 0.85 : 0.95;
  const cloudSeed = makeRng(7);
  for (let i = 0; i < 6; i++) {
    const cx = ((cloudSeed() * 1400 + t * (6 + i * 2)) % 1500) - 110;
    const cy = 56 + cloudSeed() * 150;
    const s = 0.7 + cloudSeed() * 0.9;
    ctx.beginPath();
    ctx.ellipse(cx, cy, 95 * s, 30 * s, 0, 0, Math.PI * 2);
    ctx.ellipse(cx - 55 * s, cy + 10 * s, 62 * s, 24 * s, 0, 0, Math.PI * 2);
    ctx.ellipse(cx + 58 * s, cy + 8 * s, 68 * s, 26 * s, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  // Parallax ranges: far snow peaks, then a nearer pine ridge.
  ctx.fillStyle = pal.mountain;
  ctx.globalAlpha = 0.55;
  ctx.beginPath();
  ctx.moveTo(0, HORIZON);
  ctx.lineTo(150, HORIZON - 168); ctx.lineTo(300, HORIZON - 70);
  ctx.lineTo(520, HORIZON - 205); ctx.lineTo(700, HORIZON - 84);
  ctx.lineTo(950, HORIZON - 178); ctx.lineTo(1130, HORIZON - 76);
  ctx.lineTo(1280, HORIZON - 140); ctx.lineTo(1280, HORIZON);
  ctx.closePath(); ctx.fill();
  ctx.globalAlpha = 1;
  // Snow caps
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  for (const [px, py] of [[150, 168], [520, 205], [950, 178]]) {
    ctx.beginPath();
    ctx.moveTo(px - 34, HORIZON - py + 34);
    ctx.lineTo(px, HORIZON - py);
    ctx.lineTo(px + 34, HORIZON - py + 34);
    ctx.lineTo(px + 12, HORIZON - py + 24);
    ctx.lineTo(px, HORIZON - py + 36);
    ctx.lineTo(px - 14, HORIZON - py + 22);
    ctx.closePath(); ctx.fill();
  }
  ctx.fillStyle = pal.mountain;
  ctx.beginPath();
  ctx.moveTo(0, HORIZON);
  ctx.lineTo(180, HORIZON - 92); ctx.lineTo(340, HORIZON - 30);
  ctx.lineTo(560, HORIZON - 128); ctx.lineTo(760, HORIZON - 44);
  ctx.lineTo(1010, HORIZON - 104); ctx.lineTo(1280, HORIZON - 36);
  ctx.lineTo(1280, HORIZON);
  ctx.closePath(); ctx.fill();
  // Pine silhouettes on the near ridge
  ctx.fillStyle = 'rgba(4,24,20,0.85)';
  const pineRng = makeRng(11);
  for (let i = 0; i < 26; i++) {
    const px = 30 + pineRng() * 1220;
    const ridgeY = HORIZON - 18 - Math.abs(Math.sin(px * 0.004)) * 78;
    const ph = 26 + pineRng() * 30;
    ctx.beginPath();
    ctx.moveTo(px, ridgeY - ph);
    ctx.lineTo(px - ph * 0.34, ridgeY);
    ctx.lineTo(px + ph * 0.34, ridgeY);
    ctx.closePath(); ctx.fill();
  }
  // Sailboat drifting on the horizon line
  const boatX = 880 + Math.sin(t * 0.11) * 46;
  const boatY = HORIZON - 6 + Math.sin(t * 1.7) * 3;
  ctx.fillStyle = '#7c2d12';
  ctx.beginPath();
  ctx.moveTo(boatX - 58, boatY);
  ctx.lineTo(boatX + 58, boatY);
  ctx.lineTo(boatX + 38, boatY + 22);
  ctx.lineTo(boatX - 38, boatY + 22);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = '#3f2a14'; ctx.lineWidth = 5;
  ctx.beginPath(); ctx.moveTo(boatX, boatY); ctx.lineTo(boatX, boatY - 96); ctx.stroke();
  ctx.fillStyle = '#fff7ed';
  ctx.beginPath();
  ctx.moveTo(boatX + 4, boatY - 94);
  ctx.quadraticCurveTo(boatX + 52, boatY - 52, boatX + 4, boatY - 8);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#fbbf24';
  ctx.beginPath();
  ctx.moveTo(boatX - 4, boatY - 84);
  ctx.quadraticCurveTo(boatX - 40, boatY - 50, boatX - 4, boatY - 10);
  ctx.closePath(); ctx.fill();
  // Lighthouse on the far point, beam sweeping at dusk/night
  const lhX = 1216, lhY = HORIZON - 34;
  ctx.fillStyle = '#e2e8f0';
  ctx.beginPath();
  ctx.moveTo(lhX - 17, lhY); ctx.lineTo(lhX - 11, lhY - 92);
  ctx.lineTo(lhX + 11, lhY - 92); ctx.lineTo(lhX + 17, lhY);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#e11d48';
  ctx.fillRect(lhX - 14, lhY - 66, 28, 17);
  ctx.fillRect(lhX - 12, lhY - 34, 24, 15);
  rr(lhX - 13, lhY - 112, 26, 22, 5); ctx.fillStyle = '#fbbf24'; ctx.fill();
  if (phase() === 'night' || phase() === 'dusk' || phase() === 'dawn') {
    const beamA = Math.sin(t * 0.45) * 0.5;
    ctx.save();
    ctx.translate(lhX, lhY - 101);
    ctx.rotate(beamA);
    const beam = ctx.createLinearGradient(0, 0, -420, 0);
    beam.addColorStop(0, 'rgba(251,191,36,0.5)');
    beam.addColorStop(1, 'rgba(251,191,36,0)');
    ctx.fillStyle = beam;
    ctx.beginPath();
    ctx.moveTo(0, 0); ctx.lineTo(-420, -46); ctx.lineTo(-420, 60);
    ctx.closePath(); ctx.fill();
    ctx.restore();
  }
  // Water bands
  const waterH = H - HORIZON;
  pal.water.forEach((c, i) => {
    ctx.fillStyle = c;
    ctx.fillRect(0, HORIZON + (waterH / pal.water.length) * i, W, waterH / pal.water.length + 1);
  });
  // Depth gradient toward the viewer + lantern reflection column
  const depth = ctx.createLinearGradient(0, HORIZON, 0, H);
  depth.addColorStop(0, 'rgba(255,255,255,0.14)');
  depth.addColorStop(0.4, 'rgba(255,255,255,0)');
  depth.addColorStop(1, 'rgba(1,8,20,0.42)');
  ctx.fillStyle = depth;
  ctx.fillRect(0, HORIZON, W, waterH);
  const reflRng = makeRng(31);
  for (let i = 0; i < 30; i++) {
    const ry = HORIZON + 16 + reflRng() * (waterH - 36);
    const rw = 14 + reflRng() * 40 * (0.5 + (ry - HORIZON) / waterH);
    ctx.globalAlpha = 0.16 + reflRng() * 0.3;
    ctx.fillStyle = '#fbbf24';
    rr(104 - rw / 2 + Math.sin(t * 2.6 + i * 1.7) * 7, ry, rw, 5, 3); ctx.fill();
  }
  ctx.globalAlpha = 1;
  // Foreground foam lip
  ctx.strokeStyle = 'rgba(255,255,255,0.55)';
  ctx.lineWidth = 6;
  ctx.beginPath();
  for (let x = 0; x <= W; x += 32) {
    const fy = H - 14 + Math.sin(x * 0.02 + t * 2.2) * 5;
    if (x === 0) ctx.moveTo(x, fy); else ctx.lineTo(x, fy);
  }
  ctx.stroke();
  // Sun/moon glitter path
  ctx.fillStyle = pal.orb;
  const glitter = makeRng(99);
  for (let i = 0; i < 46; i++) {
    const gy = HORIZON + 12 + glitter() * (waterH - 30);
    const spread = 30 + (gy - HORIZON) * 0.55;
    const gx = orbX + (glitter() - 0.5) * 2 * spread + Math.sin(t * 2 + i) * 6;
    ctx.globalAlpha = 0.35 + glitter() * 0.5;
    rr(gx - 16 - glitter() * 22, gy, 32 + glitter() * 44, 5, 3); ctx.fill();
  }
  ctx.globalAlpha = 1;
  // Wave crests
  ctx.strokeStyle = 'rgba(255,255,255,0.5)';
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  const waveAmp = G.weather === 'storm' ? 9 : G.weather === 'rain' ? 6 : 4;
  for (let row = 0; row < 4; row++) {
    const wy = HORIZON + 42 + row * 52;
    for (let i = 0; i < 9; i++) {
      const wx = ((i * 173 + row * 89 + t * (22 + row * 9)) % 1400) - 60;
      ctx.beginPath();
      ctx.arc(wx, wy + Math.sin(t * 2.4 + i + row) * waveAmp * 0.4, 26 + row * 5, Math.PI * 1.08, Math.PI * 1.92);
      ctx.stroke();
    }
  }
  // Location dressing
  if (save.location === 1) { // coral reef silhouettes under the surface
    const coral = ['#fb7185', '#f472b6', '#fb923c', '#a78bfa'];
    for (let i = 0; i < 12; i++) {
      const cx = 420 + i * 72, ch = 34 + (i % 4) * 16;
      ctx.strokeStyle = coral[i % 4];
      ctx.lineWidth = 11;
      ctx.beginPath();
      ctx.moveTo(cx, H);
      ctx.quadraticCurveTo(cx + 8, H - ch * 0.6, cx - 6, H - ch);
      ctx.moveTo(cx, H - ch * 0.45);
      ctx.quadraticCurveTo(cx + 22, H - ch * 0.7, cx + 30, H - ch * 1.05);
      ctx.stroke();
    }
  }
  if (save.location === 2) { // abyss rocks + glow dots
    ctx.fillStyle = '#0a1626';
    for (let i = 0; i < 7; i++) {
      const rx = 380 + i * 135;
      ctx.beginPath();
      ctx.moveTo(rx, H); ctx.lineTo(rx + 44, H - 66 - (i % 3) * 30); ctx.lineTo(rx + 96, H);
      ctx.closePath(); ctx.fill();
    }
    ctx.fillStyle = '#67e8f9';
    const dotRng = makeRng(5);
    for (let i = 0; i < 40; i++) {
      ctx.globalAlpha = 0.4 + dotRng() * 0.6;
      ctx.beginPath(); ctx.arc(360 + dotRng() * 900, 540 + dotRng() * 160, 2.6, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
  drawDockAndAngler();
  // Weather overlay
  if (G.weather !== 'calm') {
    ctx.fillStyle = G.weather === 'storm' ? 'rgba(8,15,35,0.34)' : 'rgba(8,15,35,0.16)';
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(191,219,254,0.75)';
    ctx.lineWidth = 3;
    const rainRng = makeRng(Math.floor(t * 9) + 3);
    const drops = G.weather === 'storm' ? 130 : 70;
    ctx.beginPath();
    for (let i = 0; i < drops; i++) {
      const rx = rainRng() * (W + 120) - 60, ry = rainRng() * H;
      ctx.moveTo(rx, ry);
      ctx.lineTo(rx - 9, ry + 30);
    }
    ctx.stroke();
  }
  if (G.weather === 'storm' && (SHOT === 'storm' || Math.sin(t * 0.9) > 0.985)) {
    ctx.strokeStyle = '#fef9c3';
    ctx.lineWidth = 7;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(1052, 40); ctx.lineTo(1006, 168); ctx.lineTo(1044, 168);
    ctx.lineTo(962, 330); ctx.lineTo(1018, 196); ctx.lineTo(982, 196); ctx.lineTo(1022, 40);
    ctx.closePath();
    ctx.fillStyle = 'rgba(254,249,195,0.9)';
    ctx.fill();
  }
}

function rodTip() {
  const bend = G.state === 'fight' && G.fight ? G.fight.tension / 100 : 0;
  // Dock art is drawn at 1.28x about y=502; keep the line glued to the tip.
  return { x: (308 + bend * 26) * 1.28, y: 502 + (268 + bend * 58 - 502) * 1.28 };
}
function drawDockAndAngler() {
  ctx.save();
  ctx.translate(0, 502);
  ctx.scale(1.28, 1.28);
  ctx.translate(0, -502);
  // Dock planks + posts
  ctx.fillStyle = '#7c4a21';
  ctx.fillRect(0, 502, 330, 26);
  ctx.fillStyle = '#96602e';
  for (let i = 0; i < 7; i++) ctx.fillRect(6 + i * 47, 502, 40, 26);
  ctx.fillStyle = '#5b3413';
  ctx.fillRect(36, 528, 26, 150); ctx.fillRect(268, 528, 26, 150);
  // Lantern post
  ctx.fillStyle = '#3f2a14';
  ctx.fillRect(52, 330, 12, 176);
  ctx.fillRect(52, 330, 58, 10);
  const flicker = 0.85 + Math.sin(G.t * 7) * 0.15;
  const lampGlow = ctx.createRadialGradient(104, 372, 4, 104, 372, 120 * flicker);
  lampGlow.addColorStop(0, 'rgba(251,191,36,0.75)');
  lampGlow.addColorStop(1, 'rgba(251,191,36,0)');
  ctx.fillStyle = lampGlow;
  ctx.beginPath(); ctx.arc(104, 372, 120 * flicker, 0, Math.PI * 2); ctx.fill();
  rr(88, 344, 32, 46, 8); ctx.fillStyle = '#fbbf24'; ctx.fill();
  ctx.lineWidth = 4; ctx.strokeStyle = '#3f2a14'; ctx.stroke();
  // Angler (chunky, readable at thumbnail size)
  const ax = 212, ay = 502;
  ctx.strokeStyle = '#1e3a5f'; ctx.lineWidth = 17; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(ax - 4, ay - 62); ctx.lineTo(ax - 16, ay - 2); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(ax + 8, ay - 62); ctx.lineTo(ax + 24, ay - 2); ctx.stroke();
  // Coat
  ctx.fillStyle = '#e11d48';
  ctx.beginPath();
  ctx.moveTo(ax - 34, ay - 58);
  ctx.quadraticCurveTo(ax - 40, ay - 138, ax - 12, ay - 152);
  ctx.lineTo(ax + 26, ay - 152);
  ctx.quadraticCurveTo(ax + 42, ay - 120, ax + 36, ay - 58);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#fbbf24';
  ctx.fillRect(ax - 36, ay - 84, 74, 12);
  // Head + hat
  ctx.fillStyle = '#f2c094';
  ctx.beginPath(); ctx.arc(ax + 4, ay - 176, 27, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#f59e0b';
  ctx.beginPath(); ctx.ellipse(ax + 4, ay - 192, 44, 13, 0, 0, Math.PI * 2); ctx.fill();
  rr(ax - 24, ay - 222, 56, 34, 12); ctx.fill();
  ctx.fillStyle = '#0b1220';
  ctx.beginPath(); ctx.arc(ax + 18, ay - 176, 4.5, 0, Math.PI * 2); ctx.fill();
  // Arm to rod
  ctx.strokeStyle = '#be123c'; ctx.lineWidth = 15;
  ctx.beginPath(); ctx.moveTo(ax + 22, ay - 132); ctx.lineTo(ax + 66, ay - 104); ctx.stroke();
  // Rod
  const tip = rodTip();
  ctx.strokeStyle = '#292524'; ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(ax + 52, ay - 92);
  ctx.quadraticCurveTo(300, 330, tip.x, tip.y);
  ctx.stroke();
  ctx.fillStyle = '#f8fafc';
  ctx.beginPath(); ctx.arc(ax + 60, ay - 88, 11, 0, Math.PI * 2); ctx.fill();
  // Crate + bucket of the day's catch beside the angler
  ctx.fillStyle = '#96602e';
  rr(118, ay - 46, 62, 46, 5); ctx.fill();
  ctx.strokeStyle = '#5b3413'; ctx.lineWidth = 4; ctx.stroke();
  ctx.beginPath(); ctx.moveTo(118, ay - 24); ctx.lineTo(180, ay - 24); ctx.stroke();
  drawFish(149, ay - 52, 74, speciesById('koi'), { angle: -0.5, wiggle: G.t * 5 });
  ctx.fillStyle = '#0ea5e9';
  ctx.beginPath();
  ctx.moveTo(292, ay - 38); ctx.lineTo(338, ay - 38);
  ctx.lineTo(330, ay); ctx.lineTo(300, ay);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = '#075985'; ctx.lineWidth = 4; ctx.stroke();
  drawFish(315, ay - 44, 58, speciesById('perch'), { flip: true, angle: 0.4, wiggle: G.t * 6 });
  // String of paper lanterns over the dock
  ctx.strokeStyle = 'rgba(30,20,10,0.8)'; ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(58, 336);
  ctx.quadraticCurveTo(200, 392, 344, 330);
  ctx.stroke();
  const lanternColors = ['#fbbf24', '#fb7185', '#38bdf8', '#4ade80', '#c084fc'];
  for (let i = 0; i < 5; i++) {
    const lx = 92 + i * 56;
    const ly = 356 + Math.sin(i * 1.1) * 10 + (i === 2 ? 14 : 0);
    const lg = ctx.createRadialGradient(lx, ly, 2, lx, ly, 44);
    lg.addColorStop(0, lanternColors[i] + 'cc');
    lg.addColorStop(1, lanternColors[i] + '00');
    ctx.fillStyle = lg;
    ctx.beginPath(); ctx.arc(lx, ly, 44, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = lanternColors[i];
    ctx.beginPath(); ctx.ellipse(lx, ly, 15, 19, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(60,30,5,0.65)'; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.ellipse(lx, ly, 15, 19, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(lx, ly - 19); ctx.lineTo(lx, ly - 30); ctx.stroke();
  }
  ctx.restore();
}

function drawLineTo(x, y, sag = 40) {
  const tip = rodTip();
  ctx.strokeStyle = 'rgba(248,250,252,0.9)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(tip.x, tip.y);
  ctx.quadraticCurveTo((tip.x + x) / 2, Math.max(tip.y, y) + sag, x, y);
  ctx.stroke();
}
function drawBobber(x, y, dip = 0) {
  const bobY = y + Math.sin(G.t * 3) * 4 + dip * 16;
  ctx.fillStyle = '#ef4444';
  ctx.beginPath(); ctx.arc(x, bobY, 15, Math.PI, 0); ctx.fill();
  ctx.fillStyle = '#f8fafc';
  ctx.beginPath(); ctx.arc(x, bobY, 15, 0, Math.PI); ctx.fill();
  ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(2,12,27,0.6)';
  ctx.beginPath(); ctx.arc(x, bobY, 15, 0, Math.PI * 2); ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.65)'; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.ellipse(x, y + 12, 34 + dip * 26, 9, 0, 0, Math.PI * 2); ctx.stroke();
}

function drawTopBar() {
  rr(14, 12, 1252, 64, 18);
  ctx.fillStyle = 'rgba(4,20,38,0.72)'; ctx.fill();
  // Coins
  ctx.fillStyle = '#fbbf24';
  ctx.beginPath(); ctx.arc(52, 44, 20, 0, Math.PI * 2); ctx.fill();
  ctx.lineWidth = 4; ctx.strokeStyle = '#b45309'; ctx.stroke();
  text('¢', 52, 46, 26, '#92400e');
  text(String(save.coins), 84, 45, 34, '#fde68a', 'left');
  // Location + phase/weather
  text(LOCATIONS[save.location].name.toUpperCase(), 300, 45, 28, '#fff', 'left');
  const phaseLabel = { dawn: 'DAWN', day: 'DAY', dusk: 'DUSK', night: 'NIGHT' }[phase()];
  const weatherLabel = { calm: 'CALM', rain: 'RAIN', storm: 'STORM!' }[G.weather];
  text(`${phaseLabel} · ${weatherLabel}`, 640, 45, 28, G.weather === 'storm' ? '#fca5a5' : '#bae6fd');
  if (G.mode === 'tournament' && G.tourney) {
    text(`CASTS ${G.tourney.castsLeft} · SCORE ${G.tourney.score}`, 640, 100, 28, '#fde68a');
  }
  const claimable = claimableQuests(save).length;
  addButton(796, 20, 106, 48, 'JOURNAL', () => { G.overlay = 'journal'; }, { fill: '#0ea5e9', color: '#fff', size: 19 });
  addButton(908, 20, 106, 48, claimable ? `QUESTS ${claimable}!` : 'QUESTS', () => { G.overlay = 'quests'; }, { fill: claimable ? '#22c55e' : '#0ea5e9', color: '#fff', size: 19 });
  addButton(1020, 20, 72, 48, 'SHOP', () => { G.overlay = 'shop'; }, { fill: '#0ea5e9', color: '#fff', size: 19 });
  addButton(1098, 20, 104, 48, 'MARKET', () => { G.overlay = 'market'; }, { fill: '#f59e0b', color: '#1c1005', size: 19 });
  addButton(1208, 20, 58, 48, save.muted ? 'MUTE' : 'SOUND', () => { save.muted = !save.muted; persist(); }, { fill: '#334155', color: '#fff', size: 13 });
  // Boss meter: fills as you land fish; full = the named boss bites next.
  const boss = bossForLocation(save.location);
  const meter = Math.min(BOSS_METER_MAX, save.bossMeter || 0);
  rr(14, 84, 464, 46, 14); ctx.fillStyle = 'rgba(4,20,38,0.78)'; ctx.fill();
  if (bossReady(meter)) { ctx.lineWidth = 4; ctx.strokeStyle = '#fbbf24'; ctx.stroke(); }
  text(bossReady(meter) ? `★ ${boss.name} IS HERE!` : `BOSS ${boss.name}`, 28, 107, 21, bossReady(meter) ? '#fbbf24' : '#fde68a', 'left', 900);
  rr(330, 96, 132, 22, 10); ctx.fillStyle = 'rgba(2,12,27,0.85)'; ctx.fill();
  if (meter > 0) { rr(333, 99, 126 * (meter / BOSS_METER_MAX), 16, 7); ctx.fillStyle = '#f59e0b'; ctx.fill(); }
}

function drawBottomControls() {
  if (G.state === 'idle') {
    // Bait chips
    BAITS.forEach((b, i) => {
      const x = 356 + i * 128, y = 622;
      const selected = save.bait === b.id;
      addButton(x, y, 118, 76, b.name.split(' ')[0].toUpperCase(), () => { save.bait = b.id; persist(); say(`${b.name} — ${b.blurb}`, 2.5); },
        { fill: selected ? '#f59e0b' : 'rgba(4,20,38,0.85)', color: selected ? '#1c1005' : '#e2e8f0', size: 21, sub: b.cost ? `${b.cost} coins` : 'free' });
    });
    addButton(1012, 606, 240, 92, 'CAST!', beginCast, { fill: '#22c55e', color: '#052e12', size: 44 });
    text('BAIT:', 330, 660, 24, '#fff', 'right');
  } else if (G.state === 'power' || G.state === 'angle') {
    const isPower = G.state === 'power';
    const frac = isPower ? G.power : (G.angle - 10) / 70;
    rr(330, 616, 620, 62, 18); ctx.fillStyle = 'rgba(4,20,38,0.85)'; ctx.fill();
    const grad = ctx.createLinearGradient(342, 0, 938, 0);
    grad.addColorStop(0, '#38bdf8'); grad.addColorStop(0.55, '#22c55e'); grad.addColorStop(0.85, '#f59e0b'); grad.addColorStop(1, '#ef4444');
    rr(342, 628, 596 * Math.max(0.02, frac), 38, 12); ctx.fillStyle = grad; ctx.fill();
    if (!isPower) { // sweet spot marker at 45°
      const sx = 342 + 596 * ((45 - 10) / 70);
      ctx.fillStyle = '#fff'; ctx.fillRect(sx - 3, 620, 6, 54);
    }
    text(isPower ? 'POWER — CLICK TO LOCK!' : `ANGLE ${Math.round(G.angle)}° — CLICK TO CAST!`, 640, 580, 38, '#fff');
  } else if (G.state === 'waiting') {
    text('…watch the bobber…', 640, 652, 34, '#e0f2fe');
  } else if (G.state === 'bite') {
    const frac = 1 - G.bite.t / (G.bite.window + 0.35);
    text('BITE! CLICK / SPACE — HOOK IT!', 640, 590, 52, '#fde047');
    rr(390, 632, 500, 34, 14); ctx.fillStyle = 'rgba(4,20,38,0.85)'; ctx.fill();
    rr(398, 639, 484 * Math.max(0, frac), 20, 9); ctx.fillStyle = '#facc15'; ctx.fill();
  }
}

function drawFightHud() {
  const f = G.fight;
  if (!f) return;
  const rarity = RARITIES[f.species.rarity];
  // Fish name plate (boss gets its title and a gold frame)
  rr(660, 88, 590, 92, 18); ctx.fillStyle = 'rgba(4,20,38,0.85)'; ctx.fill();
  if (f.boss) { ctx.lineWidth = 5; ctx.strokeStyle = '#fbbf24'; ctx.stroke(); }
  if (f.boss) {
    text(`★ BOSS · ${f.boss.name} ★`, 955, 118, 42, '#fbbf24', 'center', 900);
    text(`${f.boss.title} · ${f.kg} kg · bounty ${f.boss.bounty}¢`, 955, 156, 25, '#fde68a');
  } else {
    text(f.species.name.toUpperCase(), 955, 122, 40, rarity.color);
    text(`${rarity.name} · ${f.kg} kg · ${Math.ceil(f.distance)} m out`, 955, 156, 26, '#e2e8f0');
  }
  // Tension bar — huge and readable, with the number on it
  rr(200, 588, 880, 74, 20); ctx.fillStyle = 'rgba(4,20,38,0.9)'; ctx.fill();
  const tw = 852 * Math.min(1, f.tension / 100);
  const tgrad = ctx.createLinearGradient(214, 0, 1066, 0);
  tgrad.addColorStop(0, '#22c55e'); tgrad.addColorStop(0.6, '#facc15'); tgrad.addColorStop(0.85, '#f97316'); tgrad.addColorStop(1, '#ef4444');
  if (tw > 4) { rr(214, 600, tw, 50, 14); ctx.fillStyle = tgrad; ctx.fill(); }
  ctx.fillStyle = 'rgba(239,68,68,0.35)';
  ctx.fillRect(214 + 852 * 0.85, 600, 852 * 0.15, 50);
  text(`TENSION ${Math.round(f.tension)}%`, 640, 626, 44, '#fff', 'center', 900);
  // Stamina bar
  rr(300, 672, 680, 34, 12); ctx.fillStyle = 'rgba(4,20,38,0.88)'; ctx.fill();
  rr(307, 678, 666 * Math.max(0, f.stamina / f.maxStamina), 22, 8); ctx.fillStyle = '#c084fc'; ctx.fill();
  text(f.boss ? `${f.boss.name} STAMINA` : 'FISH STAMINA', 640, 690, 21, '#fff');
  const prompt = f.surge > 0 ? 'IT SURGES — LET GO!' : f.jump > 0 ? 'IT JUMPS — LET GO!' :
    f.tension > 85 ? 'TOO TIGHT — EASE OFF!' : f.tension < 8 ? 'TOO SLACK — REEL!' : 'HOLD TO REEL!';
  rr(330, 488, 620, 56, 18); ctx.fillStyle = 'rgba(4,20,38,0.85)'; ctx.fill();
  text(prompt, 640, 517, 42, f.surge > 0 || f.jump > 0 || f.tension > 85 ? '#fca5a5' : '#fde047');
}

function drawCaughtCard() {
  const c = G.caught;
  if (!c) return;
  const rarity = RARITIES[c.species.rarity];
  ctx.fillStyle = 'rgba(2,10,24,0.45)';
  ctx.fillRect(0, 0, W, H);
  rr(290, 96, 700, 500, 28);
  ctx.fillStyle = 'rgba(6,28,50,0.96)'; ctx.fill();
  ctx.lineWidth = 6; ctx.strokeStyle = rarity.color; ctx.stroke();
  text(c.boss ? `★ BOSS DOWN! ${c.boss.name} ★` : c.species.rarity === 4 ? 'LEGENDARY CATCH!' : 'CAUGHT!', 640, 148, c.boss ? 46 : 54, c.boss ? '#fbbf24' : rarity.color);
  if (c.isNew) {
    rr(838, 176, 196, 46, 23); ctx.fillStyle = '#22c55e'; ctx.fill();
    text('NEW SPECIES!', 936, 200, 24, '#052e12');
  }
  drawFish(620, 290, 440, c.species, { wiggle: G.t * 6 });
  splashCrown(620, 408, 0.85);
  text(c.boss ? `${c.boss.name} — ${c.boss.title}` : c.species.name, 640, 442, c.boss ? 38 : 44, '#fff');
  text(`${rarity.name} · ${c.kg} kg${c.perfect ? ' · PERFECT HOOK' : ''}`, 640, 490, 30, rarity.color);
  text(`+${c.coins} coins${c.bounty ? ` · +${c.bounty} boss bounty` : ''}${c.points ? ` · +${c.points} pts` : ''}`, 640, 530, 33, '#fde68a');
  text(c.kept ? `Swims in your livewell — market value today ${c.marketValue} coins (A)`
    : 'Livewell full — released back to the water', 640, 568, 24, '#bae6fd');
  addButton(490, 614, 300, 68, 'KEEP FISHING', dismissCaught, { fill: '#22c55e', color: '#052e12', size: 30 });
}

function panel(x, y, w, h, title) {
  ctx.fillStyle = 'rgba(2,10,24,0.55)';
  ctx.fillRect(0, 0, W, H);
  rr(x, y, w, h, 26);
  ctx.fillStyle = 'rgba(6,28,50,0.97)'; ctx.fill();
  ctx.lineWidth = 5; ctx.strokeStyle = '#38bdf8'; ctx.stroke();
  text(title, x + w / 2, y + 44, 44, '#fff');
  addButton(x + w - 76, y + 16, 58, 52, '✕', () => { G.overlay = null; }, { fill: '#ef4444', color: '#fff', size: 28 });
}

function drawJournal() {
  const found = Object.keys(save.journal).length;
  panel(70, 60, 1140, 620, `FISH JOURNAL — ${found} / 24 SPECIES`);
  SPECIES.forEach((s, i) => {
    const col = i % 6, row = Math.floor(i / 6);
    const x = 96 + col * 184, y = 116 + row * 136;
    const entry = save.journal[s.id];
    rr(x, y, 172, 124, 16);
    ctx.fillStyle = entry ? 'rgba(14,60,96,0.95)' : 'rgba(10,24,42,0.95)';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = entry ? RARITIES[s.rarity].color : '#334155';
    ctx.stroke();
    drawFish(x + 86, y + 44, 128, s, { silhouette: !entry });
    if (entry) {
      text(s.name, x + 86, y + 88, 17, '#fff');
      text(`${RARITIES[s.rarity].name} · ${entry.bestKg} kg`, x + 86, y + 110, 16, RARITIES[s.rarity].color);
    } else {
      text('???', x + 86, y + 88, 22, '#64748b');
      text(RARITIES[s.rarity].name, x + 86, y + 110, 15, '#475569');
    }
  });
}

function drawQuests() {
  panel(240, 52, 800, 632, 'QUESTS & CONTRACTS');
  QUESTS.forEach((q, i) => {
    const y = 104 + i * 62;
    const done = save.questsDone.includes(q.id);
    const prog = questProgress(save, q);
    const ready = !done && prog >= q.goal.n;
    rr(272, y, 736, 54, 14);
    ctx.fillStyle = done ? 'rgba(20,60,40,0.9)' : 'rgba(14,60,96,0.9)';
    ctx.fill();
    text(q.name, 292, y + 19, 23, done ? '#86efac' : '#fff', 'left');
    text(q.text, 292, y + 42, 18, '#bae6fd', 'left', 600);
    // progress bar
    rr(620, y + 30, 170, 16, 8); ctx.fillStyle = 'rgba(2,12,27,0.8)'; ctx.fill();
    rr(623, y + 33, 164 * (prog / q.goal.n), 10, 5); ctx.fillStyle = '#22c55e'; ctx.fill();
    text(`${prog}/${q.goal.n}`, 705, y + 16, 19, '#e2e8f0');
    if (ready) {
      addButton(806, y + 6, 188, 42, `CLAIM ${q.reward}¢`, () => {
        save.questsDone.push(q.id); save.coins += q.reward; persist(); sfx.coin();
        say(`Quest complete: ${q.name} (+${q.reward} coins)`, 3);
      }, { fill: '#22c55e', color: '#052e12', size: 22 });
    } else {
      text(done ? 'DONE ✓' : `${q.reward} coins`, 900, y + 27, 22, done ? '#86efac' : '#fde68a');
    }
  });
}

function drawShop() {
  panel(190, 52, 900, 632, 'TACKLE SHOP & LOCATIONS');
  text(`You have ${save.coins} coins`, 640, 112, 28, '#fde68a');
  const rows = [];
  const nextRod = ROD_LEVELS[save.rod + 1];
  rows.push({
    label: `ROD: ${ROD_LEVELS[save.rod].name}`,
    sub: nextRod ? `Next: ${nextRod.name} — casts ${Math.round((nextRod.cast / ROD_LEVELS[save.rod].cast - 1) * 100)}% farther` : 'Best rod owned!',
    cost: nextRod?.cost, buy: () => { save.coins -= nextRod.cost; save.rod += 1; },
  });
  const nextLine = LINE_LEVELS[save.line + 1];
  rows.push({
    label: `LINE: ${LINE_LEVELS[save.line].name}`,
    sub: nextLine ? `Next: ${nextLine.name} — tension rises slower` : 'Best line owned!',
    cost: nextLine?.cost, buy: () => { save.coins -= nextLine.cost; save.line += 1; },
  });
  LOCATIONS.forEach((loc, i) => {
    if (i === 0) return;
    rows.push({
      label: loc.name.toUpperCase(),
      sub: save.unlocked[i] ? (save.location === i ? 'You are fishing here.' : loc.blurb) : loc.blurb,
      cost: save.unlocked[i] ? null : loc.unlock,
      actionLabel: save.unlocked[i] ? (save.location === i ? 'HERE' : 'TRAVEL') : null,
      disabled: save.location === i,
      buy: () => {
        if (save.unlocked[i]) { save.location = i; say(`Welcome to ${loc.name}!`, 3); }
        else { save.coins -= loc.unlock; save.unlocked[i] = true; save.location = i; say(`Unlocked ${loc.name}!`, 3); }
      },
    });
  });
  // Travel back to the dock
  rows.push({
    label: 'LANTERN DOCK', sub: save.location === 0 ? 'You are fishing here.' : LOCATIONS[0].blurb,
    cost: null, actionLabel: save.location === 0 ? 'HERE' : 'TRAVEL', disabled: save.location === 0,
    buy: () => { save.location = 0; say('Back at Lantern Dock.', 3); },
  });
  rows.forEach((row, i) => {
    const y = 140 + i * 86;
    rr(230, y, 820, 74, 16);
    ctx.fillStyle = 'rgba(14,60,96,0.92)'; ctx.fill();
    text(row.label, 256, y + 24, 28, '#fff', 'left');
    text(row.sub, 256, y + 54, 20, '#bae6fd', 'left', 600);
    if (row.cost != null) {
      addButton(856, y + 12, 172, 50, `${row.cost} coins`, () => { row.buy(); persist(); sfx.coin(); },
        { fill: '#f59e0b', color: '#1c1005', size: 24, disabled: save.coins < row.cost });
    } else if (row.actionLabel) {
      addButton(856, y + 12, 172, 50, row.actionLabel, () => { row.buy(); persist(); },
        { fill: '#22c55e', color: '#052e12', size: 24, disabled: row.disabled });
    } else {
      text('MAX ✓', 942, y + 37, 26, '#86efac');
    }
  });
}

function drawMarket() {
  const value = aquariumValue(save);
  const hot = hottestCatch(save);
  panel(150, 44, 980, 648, 'FISH MARKET & AQUARIUM');
  text(`Livewell ${save.livewell.length}/${LIVEWELL_CAP} · aquarium value ${value} coins`, 640, 112, 30, '#fde68a');
  if (hot) {
    text(`Today's hottest: ${speciesById(hot.entry.speciesId).name} at ${hot.mult.toFixed(2)}x market price!`, 640, 148, 25, '#fca5a5');
  }
  if (!save.livewell.length) {
    text('Your livewell is empty — land a fish and it swims in here.', 640, 300, 30, '#bae6fd');
    text('Prices swing daily. Sell high, or keep trophies on display.', 640, 348, 26, '#e2e8f0');
  }
  save.livewell.slice(0, 8).forEach((e, i) => {
    const s = speciesById(e.speciesId);
    const y = 176 + i * 52;
    rr(196, y, 888, 46, 13);
    ctx.fillStyle = 'rgba(14,60,96,0.92)'; ctx.fill();
    drawFish(262, y + 23, 92, s, { wiggle: G.t * 6 + i });
    text(s.name, 330, y + 23, 25, '#fff', 'left');
    text(`${RARITIES[s.rarity].name} · ${e.kg} kg`, 640, y + 23, 23, RARITIES[s.rarity].color);
    text(`${dailyPriceMult(e.speciesId).toFixed(2)}x`, 872, y + 23, 24, '#fca5a5');
    text(`${marketPrice(e)} coins`, 1052, y + 23, 26, '#fde68a', 'right');
  });
  if (save.livewell.length > 8) {
    text(`…and ${save.livewell.length - 8} more swimming below`, 640, 176 + 8 * 52 + 8, 23, '#bae6fd');
  }
  addButton(430, 612, 420, 64, save.livewell.length ? `SELL ALL — ${value} COINS` : 'NOTHING TO SELL', () => {
    const { coins, count } = sellLivewell(save);
    persist(); sfx.coin();
    say(`Sold ${count} fish at the market for ${coins} coins!`, 3.5);
  }, { fill: '#22c55e', color: '#052e12', size: 29, disabled: !save.livewell.length });
}

function drawHelp() {
  panel(240, 70, 800, 580, 'HOW TO PLAY');
  const lines = [
    ['1 · CAST', 'Lock POWER, then ANGLE (45° flies farthest).'],
    ['', 'Far casts reach reef & deep water — bigger fish.'],
    ['2 · HOOK', 'Wait for the BITE, click dead-centre for a'],
    ['', 'PERFECT HOOK (+50% coins).'],
    ['3 · FIGHT', 'HOLD to reel. Let go during surges & jumps.'],
    ['', 'Red tension snaps the line; slack lets it escape.'],
    ['4 · COLLECT', '24 species, 5 rarities. Fill the journal (J).'],
    ['5 · GROW', 'Coins buy baits, rods, lines, new locations.'],
    ['', 'Quests (Q) pay big. Shop (S). Pause (P). Mute (M).'],
    ['6 · MARKET', 'Landed fish swim in your livewell. Prices swing'],
    ['', 'daily — sell high at the Market (A).'],
    ['7 · BOSS', 'Landing fish fills the boss meter. Full meter ='],
    ['', 'the named legendary boss bites next. Bounty!'],
    ['DAILY', 'Tournament: same seed for everyone, 10 casts,'],
    ['', 'score = rarity points + weight. Dawn, rain and'],
    ['', 'storms wake the rare ones…'],
  ];
  lines.forEach(([head, body], i) => {
    const y = 138 + i * 36;
    if (head) text(head, 300, y, 26, '#fde047', 'left');
    text(body, 480, y, 25, '#e2e8f0', 'left', 600);
  });
}

function drawMenu() {
  drawScene();
  // Giant leaping koi — the hero shot, with a crown of spray.
  const leap = Math.sin(G.t * 1.4) * 14;
  splashCrown(920, 524, 1.4);
  drawFish(955, 300 + leap, 520, speciesById('koi'), { flip: true, angle: -0.34, wiggle: G.t * 7 });
  text('LANTERN TIDE', 400, 136, 90, '#fff', 'center', 900);
  text('Cast, fight and collect 24 species across', 392, 214, 34, '#fde68a');
  text('dawn, storm and moonlit waters', 392, 256, 34, '#fde68a');
  addButton(172, 312, 440, 88, 'FREE FISHING', () => startPlay('free'), { fill: '#22c55e', color: '#052e12', size: 42 });
  addButton(172, 416, 440, 88, 'DAILY TOURNAMENT', () => startPlay('tournament'),
    { fill: '#f59e0b', color: '#1c1005', size: 35, sub: save.tournamentBest ? `your best: ${save.tournamentBest} pts` : '10 casts · seeded for everyone' });
  addButton(172, 520, 212, 66, 'JOURNAL', () => { G.overlay = 'journal'; }, { fill: '#0ea5e9', color: '#fff', size: 28 });
  addButton(400, 520, 212, 66, 'MARKET', () => { G.overlay = 'market'; }, { fill: '#f59e0b', color: '#1c1005', size: 28 });
  // Bottom stat panels: collection, quests, aquarium, boss — big and proud.
  const found = Object.keys(save.journal).length;
  const boss = bossForLocation(save.location);
  const panels = [
    { title: 'COLLECTION', big: `${found} / 24`, sub: 'species discovered', frac: found / 24, color: '#38bdf8' },
    { title: 'QUESTS', big: `${save.questsDone.length} / 9`, sub: `${save.stats.caught} fish caught`, frac: save.questsDone.length / 9, color: '#4ade80' },
    { title: 'AQUARIUM', big: `${aquariumValue(save)}¢`, sub: `${save.livewell.length} in livewell`, frac: save.livewell.length / LIVEWELL_CAP, color: '#fbbf24' },
    { title: `BOSS ${boss.name}`, big: bossReady(save.bossMeter || 0) ? 'READY!' : `${Math.floor(save.bossMeter || 0)}%`, sub: boss.title, frac: (save.bossMeter || 0) / BOSS_METER_MAX, color: '#fb7185' },
  ];
  panels.forEach((p, i) => {
    const x = 36 + i * 310, y = 606;
    rr(x, y, 294, 100, 18);
    ctx.fillStyle = 'rgba(4,20,38,0.86)'; ctx.fill();
    ctx.lineWidth = 4; ctx.strokeStyle = p.color; ctx.stroke();
    text(p.title, x + 147, y + 24, 22, p.color, 'center', 900);
    text(p.big, x + 147, y + 56, 40, '#fff', 'center', 900);
    rr(x + 22, y + 80, 250, 12, 6); ctx.fillStyle = 'rgba(2,12,27,0.85)'; ctx.fill();
    if (p.frac > 0) { rr(x + 24, y + 82, 246 * Math.min(1, p.frac), 8, 4); ctx.fillStyle = p.color; ctx.fill(); }
  });
}
function burstlessSplash(x, y) {
  ctx.strokeStyle = 'rgba(255,255,255,0.8)';
  ctx.lineWidth = 5;
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    ctx.ellipse(x, y + i * 10, 46 + i * 34, 11 + i * 4, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
}
// Crown splash: droplets arcing up where a big fish breaks the surface.
function splashCrown(x, y, scale = 1, t = G.t) {
  ctx.fillStyle = 'rgba(224,242,254,0.95)';
  const dropRng = makeRng(77);
  for (let i = 0; i < 42; i++) {
    const a = Math.PI * (0.08 + dropRng() * 0.84);
    const dist = (30 + dropRng() * 150) * scale;
    const wob = Math.sin(t * 9 + i * 2.3) * 7;
    const dx = x + Math.cos(a) * dist * 1.25;
    const dy = y - Math.sin(a) * dist + wob;
    ctx.beginPath();
    ctx.arc(dx, dy, (3 + dropRng() * 7) * scale, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.lineWidth = 6 * scale;
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    ctx.ellipse(x, y + 6 + i * 13, (70 + i * 52) * scale, (14 + i * 5) * scale, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
}

function drawPlay() {
  drawScene();
  // Cast projectile / bobber / fight fish
  if (G.state === 'casting' && G.cast) {
    drawLineTo(G.cast.x, G.cast.y, 10);
    drawBobber(G.cast.x, G.cast.y, 0);
  }
  if ((G.state === 'waiting' || G.state === 'bite') && G.bobber) {
    drawLineTo(G.bobber.x, 512, 46);
    drawBobber(G.bobber.x, 512, G.state === 'bite' ? 1.6 : G.bobber.dip);
    if (G.state === 'bite') {
      text('!', G.bobber.x, 420, 92, '#fde047', 'center', 900);
    }
    // Zone marker
    text(`${G.bobber.metres} m · ${G.bobber.zone.toUpperCase()}`, G.bobber.x, 560, 24, '#e0f2fe');
  }
  if (G.state === 'fight' && G.fight) {
    const f = G.fight;
    const fx = 540 + Math.min(1, f.distance / 70) * 430;
    G.fightX = fx;
    const jumpLift = f.jump > 0 ? Math.sin((0.9 - f.jump) / 0.9 * Math.PI) * 150 : 0;
    const fy = 472 - jumpLift + Math.sin(G.t * 5) * 8;
    // Giant fish close-up: size scales with species strength/weight.
    const size = Math.min(650, (360 + f.species.strength * 30 + Math.min(110, f.kg * 2)) * (f.boss ? 1.15 : 1));
    splashCrown(fx, 522, f.boss ? 1.5 : 1.15);
    drawFish(fx, fy, size, f.species, { angle: f.jump > 0 ? -0.5 : Math.sin(G.t * 3) * 0.08, wiggle: G.t * 11 });
    drawLineTo(fx - size * 0.48, fy - 10, 6);
    drawFightHud();
  }
  drawTopBar();
  if (G.state !== 'fight' && G.state !== 'caught' && G.state !== 'result') drawBottomControls();
  if (G.messageT > 0 && G.state !== 'caught') {
    rr(240, 84, 800, 52, 16);
    ctx.fillStyle = 'rgba(4,20,38,0.82)'; ctx.fill();
    text(G.message, 640, 111, 27, '#fef9c3');
  }
  if (G.state === 'caught') drawCaughtCard();
  if (G.state === 'result' && G.tourney) {
    ctx.fillStyle = 'rgba(2,10,24,0.5)';
    ctx.fillRect(0, 0, W, H);
    rr(340, 170, 600, 360, 28);
    ctx.fillStyle = 'rgba(6,28,50,0.97)'; ctx.fill();
    ctx.lineWidth = 6; ctx.strokeStyle = '#fbbf24'; ctx.stroke();
    text('TOURNAMENT OVER!', 640, 240, 48, '#fde047');
    text(`Score: ${G.tourney.score} pts`, 640, 316, 52, '#fff');
    text(`Best today: ${save.tournamentBest} pts`, 640, 376, 30, '#bae6fd');
    addButton(470, 424, 340, 72, 'BACK TO MENU', () => { G.screen = 'menu'; G.state = 'idle'; G.tourney = null; },
      { fill: '#22c55e', color: '#052e12', size: 30 });
  }
  if (G.paused) {
    ctx.fillStyle = 'rgba(2,10,24,0.6)';
    ctx.fillRect(0, 0, W, H);
    text('PAUSED', 640, 280, 84, '#fff', 'center', 900);
    addButton(490, 350, 300, 72, 'RESUME', () => { G.paused = false; }, { fill: '#22c55e', color: '#052e12', size: 34 });
    addButton(490, 442, 300, 72, 'MAIN MENU', () => { G.paused = false; G.screen = 'menu'; G.state = 'idle'; G.tourney = null; },
      { fill: '#0ea5e9', color: '#fff', size: 32 });
  }
}

function render() {
  buttons = [];
  ctx.save();
  if (G.shake > 0 && !SHOT) {
    ctx.translate((rng() - 0.5) * 14 * G.shake, (rng() - 0.5) * 10 * G.shake);
  }
  if (G.screen === 'menu') drawMenu();
  else drawPlay();
  if (G.overlay === 'journal') drawJournal();
  else if (G.overlay === 'quests') drawQuests();
  else if (G.overlay === 'shop') drawShop();
  else if (G.overlay === 'market') drawMarket();
  else if (G.overlay === 'help') drawHelp();
  // Particles on top
  for (const p of G.particles) {
    ctx.globalAlpha = Math.min(1, p.life * 1.6);
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.restore();
}

// --- Staged screenshot frames (?shot=…) ---------------------------------------
function stageShot(name) {
  G.t = 12.5;
  save = { ...freshSave(), coins: 1280, rod: 2, line: 2, location: 0, unlocked: [true, true, false] };
  const missing = new Set(['leviathan', 'kraken', 'aurora', 'sword', 'angler', 'dragon']);
  for (const s of SPECIES) {
    if (!missing.has(s.id)) save.journal[s.id] = { count: 3, bestKg: Math.round(s.kg[1] * 0.72 * 10) / 10 };
  }
  save.stats.caught = 214;
  save.questsDone = ['q1', 'q2', 'q3', 'q4', 'q6', 'q7'];
  save.livewell = [
    { speciesId: 'koi', kg: 4.1 }, { speciesId: 'tuna', kg: 12.4 },
    { speciesId: 'phoenix', kg: 6.8 }, { speciesId: 'ray', kg: 9.2 },
    { speciesId: 'bass', kg: 5.1 }, { speciesId: 'lionfish', kg: 2.1 },
  ];
  if (name === 'menu') {
    G.screen = 'menu'; G.phaseIdx = 0; G.weather = 'calm';
    save.tournamentBest = 640;
    save.bossMeter = 72;
  } else if (name === 'fight') {
    // Cover: the reef boss leaping through spray at dusk, tension pinned.
    G.screen = 'play'; G.phaseIdx = 2; G.weather = 'rain';
    save.location = 1; save.unlocked = [true, true, false];
    save.bossMeter = BOSS_METER_MAX;
    const boss = bossForLocation(1);
    G.fight = startFight(bossSpecies(boss), 96.4, 52, true);
    applyBossToFight(G.fight, boss);
    G.fight.tension = 78; G.fight.stamina = G.fight.maxStamina * 0.58;
    G.fight.distance = 26; G.fight.jump = 0.45;
    G.state = 'fight';
  } else if (name === 'journal') {
    G.screen = 'play'; G.phaseIdx = 1; G.weather = 'calm'; G.overlay = 'journal';
  } else if (name === 'boss') {
    G.screen = 'play'; G.phaseIdx = 3; G.weather = 'storm';
    save.location = 2; save.unlocked = [true, true, true];
    save.bossesCaught = 2;
    const boss = bossForLocation(2);
    G.caught = {
      species: bossSpecies(boss), kg: 142.5, coins: 25830, isNew: true,
      perfect: true, points: 0, boss, bounty: bossBounty(boss, true),
      kept: true, marketValue: marketPrice({ speciesId: 'leviathan', kg: 142.5 }),
    };
    G.state = 'caught';
  }
}
if (SHOT) stageShot(SHOT);

// --- Boot ---------------------------------------------------------------------
window.__lantern = {
  get state() {
    return {
      screen: G.screen, state: G.state, overlay: G.overlay, paused: G.paused,
      coins: save.coins, caught: save.stats.caught, mode: G.mode,
      phase: phase(), weather: G.weather,
      fight: G.fight ? { tension: Math.round(G.fight.tension), distance: Math.round(G.fight.distance) } : null,
    };
  },
};
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (!SHOT) update(dt);
  render();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
