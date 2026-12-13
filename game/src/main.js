// main.js — Lantern Tide: cast, fight and collect 24 species across dawn,
// storm and moonlit waters, with quests and upgrades.
// Canvas game, offline, keyboard + mouse + touch. Rules live in logic.js.
import {
  SPECIES, RARITIES, BAITS, LOCATIONS, ROD_LEVELS, LINE_LEVELS, QUESTS,
  PHASES, speciesById, makeRng, dailySeed, castDistance, zoneForDistance,
  pickSpecies, rollWeightKg, biteDelay, hookQuality, startFight, stepFight,
  freshSave, questProgress, claimableQuests, recordCatch, tournamentPoints,
} from './logic.js';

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
  G.cast = { metres, zone, x: 300, y: 300, t: 0, targetX };
  G.state = 'casting';
  sfx.cast();
}
function landCast() {
  const { metres, zone, targetX } = G.cast;
  const r = castRng();
  const ctxPick = { zone, location: save.location, bait: save.bait, phase: phase(), weather: G.weather };
  const species = pickSpecies(ctxPick, r);
  G.bobber = {
    x: targetX, y: 512, metres, zone,
    biteIn: biteDelay(ctxPick, r), nibbleIn: 0.8 + r() * 1.4, dip: 0,
    species, kg: species ? rollWeightKg(species, r) : 0,
  };
  G.state = 'waiting';
  sfx.splash();
  burst(targetX, 512, 16, '#e0f2fe', 130);
  say(`${metres} m — ${zone} water. Wait for the bite…`, 3);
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
  G.fightX = G.bobber.x;
  G.state = 'fight';
  G.bite = null;
  say(perfect ? 'PERFECT HOOK! +50% coins if you land it!' : 'Hooked! Hold to reel — ease off on surges!', 3.5);
  sfx.plip();
}
function resolveFight() {
  const f = G.fight;
  if (f.result === 'caught') {
    const { coins, isNew } = recordCatch(save, f.species, f.kg, { perfect: f.perfect, weather: G.weather });
    let points = 0;
    if (G.mode === 'tournament' && G.tourney) {
      points = tournamentPoints(f.species, f.kg);
      G.tourney.score += points;
    }
    G.caught = { species: f.species, kg: f.kg, coins, isNew, perfect: f.perfect, points };
    G.state = 'caught';
    burst(640, 330, 42, RARITIES[f.species.rarity].color, 260);
    if (f.species.rarity === 4) sfx.legendary(); else sfx.jingle();
    persist();
  } else {
    G.state = 'idle';
    say(f.result === 'broke' ? 'SNAP! The line broke. Ease off when tension pins red!' : 'It slipped away — keep some tension on the line!', 4);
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
    c.x = 300 + (c.targetX - 300) * t;
    c.y = 300 + (512 - 300) * t - Math.sin(t * Math.PI) * 190;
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
  // Belly
  ctx.fillStyle = belly;
  ctx.beginPath();
  ctx.ellipse(-L * 0.02, Hh * 0.42, L * 0.42, Hh * 0.34, 0, 0, Math.PI * 2);
  ctx.fill();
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
        ctx.beginPath(); ctx.arc(sx * L, sy * Hh * 1.6, sr * L, 0, Math.PI * 2); ctx.fill();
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
  // Distant islands / mountains
  ctx.fillStyle = pal.mountain;
  ctx.beginPath();
  ctx.moveTo(0, HORIZON);
  ctx.lineTo(180, HORIZON - 92); ctx.lineTo(340, HORIZON - 30);
  ctx.lineTo(560, HORIZON - 128); ctx.lineTo(760, HORIZON - 44);
  ctx.lineTo(1010, HORIZON - 104); ctx.lineTo(1280, HORIZON - 36);
  ctx.lineTo(1280, HORIZON);
  ctx.closePath(); ctx.fill();
  // Water bands
  const waterH = H - HORIZON;
  pal.water.forEach((c, i) => {
    ctx.fillStyle = c;
    ctx.fillRect(0, HORIZON + (waterH / pal.water.length) * i, W, waterH / pal.water.length + 1);
  });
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
  return { x: 308 + bend * 26, y: 268 + bend * 58 };
}
function drawDockAndAngler() {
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
  addButton(852, 20, 118, 48, 'JOURNAL', () => { G.overlay = 'journal'; }, { fill: '#0ea5e9', color: '#fff', size: 21 });
  addButton(978, 20, 118, 48, claimable ? `QUESTS ${claimable}!` : 'QUESTS', () => { G.overlay = 'quests'; }, { fill: claimable ? '#22c55e' : '#0ea5e9', color: '#fff', size: 21 });
  addButton(1104, 20, 76, 48, 'SHOP', () => { G.overlay = 'shop'; }, { fill: '#0ea5e9', color: '#fff', size: 21 });
  addButton(1188, 20, 66, 48, save.muted ? 'MUTE' : 'SOUND', () => { save.muted = !save.muted; persist(); }, { fill: '#334155', color: '#fff', size: 16 });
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
  // Fish name plate
  rr(700, 96, 540, 74, 18); ctx.fillStyle = 'rgba(4,20,38,0.8)'; ctx.fill();
  text(f.species.name.toUpperCase(), 970, 122, 36, rarity.color);
  text(`${rarity.name} · ${f.kg} kg · ${Math.ceil(f.distance)} m out`, 970, 154, 24, '#e2e8f0');
  // Tension bar — huge and readable
  rr(230, 596, 820, 58, 18); ctx.fillStyle = 'rgba(4,20,38,0.88)'; ctx.fill();
  const tw = 796 * Math.min(1, f.tension / 100);
  const tgrad = ctx.createLinearGradient(242, 0, 1038, 0);
  tgrad.addColorStop(0, '#22c55e'); tgrad.addColorStop(0.6, '#facc15'); tgrad.addColorStop(0.85, '#f97316'); tgrad.addColorStop(1, '#ef4444');
  if (tw > 4) { rr(242, 606, tw, 38, 12); ctx.fillStyle = tgrad; ctx.fill(); }
  // Danger zone hatch
  ctx.fillStyle = 'rgba(239,68,68,0.35)';
  ctx.fillRect(242 + 796 * 0.85, 606, 796 * 0.15, 38);
  text('TENSION', 640, 570, 30, f.tension > 85 ? '#fca5a5' : '#fff');
  // Stamina bar
  rr(330, 664, 620, 30, 12); ctx.fillStyle = 'rgba(4,20,38,0.85)'; ctx.fill();
  rr(337, 670, 606 * Math.max(0, f.stamina / f.maxStamina), 18, 8); ctx.fillStyle = '#c084fc'; ctx.fill();
  text('FISH STAMINA', 640, 679, 19, '#fff');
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
  text(c.species.rarity === 4 ? 'LEGENDARY CATCH!' : 'CAUGHT!', 640, 150, 54, rarity.color);
  if (c.isNew) {
    rr(858, 188, 196, 46, 23); ctx.fillStyle = '#22c55e'; ctx.fill();
    text('NEW SPECIES!', 956, 212, 24, '#052e12');
  }
  drawFish(640, 300, 470, c.species, { wiggle: G.t * 6 });
  text(c.species.name, 640, 442, 48, '#fff');
  text(`${rarity.name} · ${c.kg} kg${c.perfect ? ' · PERFECT HOOK' : ''}`, 640, 492, 30, rarity.color);
  text(`+${c.coins} coins${c.points ? ` · +${c.points} pts` : ''}`, 640, 534, 34, '#fde68a');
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
    ['DAILY', 'Tournament: same seed for everyone, 10 casts,'],
    ['', 'score = rarity points + weight. Dawn, rain and'],
    ['', 'storms wake the rare ones…'],
  ];
  lines.forEach(([head, body], i) => {
    const y = 150 + i * 40;
    if (head) text(head, 300, y, 26, '#fde047', 'left');
    text(body, 480, y, 25, '#e2e8f0', 'left', 600);
  });
}

function drawMenu() {
  drawScene();
  // Giant leaping koi — the hero shot.
  const leap = Math.sin(G.t * 1.4) * 14;
  drawFish(945, 300 + leap, 545, speciesById('koi'), { flip: true, angle: -0.32, wiggle: G.t * 7 });
  burstlessSplash(760, 512);
  burstlessSplash(1060, 512);
  text('LANTERN TIDE', 400, 168, 104, '#fff', 'center', 900);
  text('Cast, fight and collect 24 species across', 400, 248, 34, '#fde68a');
  text('dawn, storm and moonlit waters', 400, 290, 34, '#fde68a');
  addButton(190, 348, 420, 84, 'FREE FISHING', () => startPlay('free'), { fill: '#22c55e', color: '#052e12', size: 40 });
  addButton(190, 450, 420, 84, 'DAILY TOURNAMENT', () => startPlay('tournament'),
    { fill: '#f59e0b', color: '#1c1005', size: 34, sub: save.tournamentBest ? `your best: ${save.tournamentBest} pts` : '10 casts · seeded for everyone' });
  addButton(190, 552, 200, 68, 'JOURNAL', () => { G.overlay = 'journal'; }, { fill: '#0ea5e9', color: '#fff', size: 28 });
  addButton(410, 552, 200, 68, 'HOW TO PLAY', () => { G.overlay = 'help'; }, { fill: '#0ea5e9', color: '#fff', size: 26 });
  const found = Object.keys(save.journal).length;
  text(`${found}/24 species · ${save.stats.caught} caught · ${save.coins} coins`, 400, 662, 26, '#e0f2fe');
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
    const fx = 420 + Math.min(1, f.distance / 70) * 560;
    G.fightX = fx;
    const jumpLift = f.jump > 0 ? Math.sin((0.9 - f.jump) / 0.9 * Math.PI) * 150 : 0;
    const fy = 486 - jumpLift + Math.sin(G.t * 5) * 8;
    // Giant fish close-up: size scales with species strength/weight.
    const size = 330 + f.species.strength * 34 + Math.min(120, f.kg * 2);
    drawFish(fx, fy, size, f.species, { angle: f.jump > 0 ? -0.45 : Math.sin(G.t * 3) * 0.08, wiggle: G.t * 11 });
    burstlessSplash(fx - size * 0.3, 516);
    burstlessSplash(fx + size * 0.25, 516);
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
  if (name === 'menu') {
    G.screen = 'menu'; G.phaseIdx = 0; G.weather = 'calm';
    save.journal = { koi: { count: 3, bestKg: 4.1 }, perch: { count: 9, bestKg: 1.7 } };
    save.stats.caught = 37; save.tournamentBest = 640;
  } else if (name === 'fight') {
    G.screen = 'play'; G.phaseIdx = 2; G.weather = 'rain';
    const species = speciesById('dragon');
    G.fight = startFight(species, 7.8, 46, true);
    G.fight.tension = 74; G.fight.stamina = G.fight.maxStamina * 0.46;
    G.fight.distance = 34; G.fight.surge = 0.8;
    G.state = 'fight';
    save.location = 1;
  } else if (name === 'journal') {
    G.screen = 'play'; G.phaseIdx = 1; G.weather = 'calm'; G.overlay = 'journal';
    const missing = new Set(['leviathan', 'kraken', 'aurora', 'sword', 'angler']);
    for (const s of SPECIES) {
      if (!missing.has(s.id)) save.journal[s.id] = { count: 2, bestKg: Math.round(s.kg[1] * 0.72 * 10) / 10 };
    }
  } else if (name === 'storm') {
    G.screen = 'play'; G.phaseIdx = 3; G.weather = 'storm';
    save.location = 2; save.unlocked = [true, true, true];
    G.caught = { species: speciesById('leviathan'), kg: 142.5, coins: 25830, isNew: true, perfect: true, points: 0 };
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
