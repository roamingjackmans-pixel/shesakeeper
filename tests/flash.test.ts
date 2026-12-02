// FlashGames mode (src/flash): flash.json, the modifiers, the day's holes and kit, the bait-shop picks, the score,
// and whole runs of 5 and 15 minutes (and every modifier, alone, in pairs and in threes) played by a bot.
// FLASH_JSON=write npx vitest run tests/flash.test.ts  rewrites public/flash.json from src/flash/mods.ts.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Angler } from '../src/core/angler';
import { Bot } from '../src/core/bot';
import { BASE, derived, STAT_KEYS } from '../src/core/stats';
import { HoleWorld } from '../src/core/world';
import { CHARM, MOD } from '../src/data/charms';
import { GEAR, STARTER } from '../src/data/gear';
import { FLASH_INFO, FLASH_MOD, FLASH_MODS, flashJson } from '../src/flash/mods';
import { fitToClock, FLASH_CHARMS, FLASH_GEAR, FlashGame, holeSeconds, KIT, rngFor, type FlashCfg } from '../src/flash/run';

const cfgOf = (mods: string[], seed = 12345, limit = 300): FlashCfg => ({ mods, limit, rng: rngFor(seed) });

interface Sim {
  game: FlashGame;
  score: number;
  /** every score the run reported, in order */
  scores: number[];
  holes: number;
  fish: number;
  ended: string;
}

/**
 * A whole run the way src/flash/boot.ts plays it: holes back to back, a bait-shop stop of `pickSecs` between them
 * (the bot takes the first card), until `limit` seconds have gone by.
 */
function simulate(cfg: FlashCfg, skill = 0.9, pickSecs = 4): Sim {
  const DT = 1 / 30;
  const game = new FlashGame(cfg);
  const scores: number[] = [];
  let clock = 0;
  const push = (): void => {
    scores.push(game.score());
  };
  while (clock < cfg.limit && !game.ended) {
    const spec = game.startHole(cfg.limit - clock);
    const stats = game.stats();
    const world = new HoleWorld(spec, game.mods);
    world.legendChance = derived(stats).legend;
    world.rate = 1 + Math.max(-0.5, stats.bubbleRate);
    const a = new Angler({ x: 0, seed: game.anglerSeed(), stats, hole: spec, mods: game.mods, charms: game.lo.charms, lane: [-14, 14] });
    const bot = new Bot(cfg.rng(`bot:${game.k}`)() * 1e6, skill);
    while (a.phase !== 'done' && clock < cfg.limit && !game.ended) {
      world.update(DT);
      clock += DT;
      const inp = bot.input(a, world, DT);
      // Upside Down: the bot knows to hold to sink
      if (world.flags.reverse && a.phase === 'reeling') inp.held = !inp.held;
      for (const e of a.update(DT, inp, world)) {
        if (e.k === 'claim') world.claim(e.id);
        if ((e.k === 'escape' || e.k === 'miss') && e.legend) world.legendGone();
        if (e.k === 'catch' && e.c.id === 'marlene') world.legendGone();
        game.onEvent(e);
        push();
      }
    }
    if (clock >= cfg.limit || game.ended) break;
    game.endHole();
    push();
    const offers = game.offers();
    if (offers.length) game.choose(offers[0]!);
    clock += pickSecs;
  }
  return { game, score: game.score(), scores, holes: game.k + 1, fish: game.allCatches().length, ended: game.ended || 'time' };
}

function compatible(ids: string[]): boolean {
  return ids.every((a) => ids.every((b) => a === b || !FLASH_MOD[a]!.excludes?.includes(b)));
}

function expectSane(s: Sim, what: string): void {
  for (let i = 1; i < s.scores.length; i++) expect(s.scores[i]!, `${what}: the score went down`).toBeGreaterThanOrEqual(s.scores[i - 1]!);
  for (const c of s.game.allCatches()) expect(Number.isFinite(c.points) && c.points > 0, `${what}: ${c.id} scored ${c.points}`).toBe(true);
  expect(Number.isFinite(s.score), what).toBe(true);
  expect(s.score, what).toBeLessThan(FLASH_INFO.maxScore);
}

describe('flash.json', () => {
  it('public/flash.json matches the modifiers the game supports', () => {
    const want = `${JSON.stringify(flashJson(), null, 2)}\n`;
    if (process.env.FLASH_JSON === 'write') writeFileSync('public/flash.json', want);
    expect(JSON.parse(readFileSync('public/flash.json', 'utf8'))).toEqual(JSON.parse(want));
  });

  it('12 to 16 modifiers with unique ids; every exclusion is mutual and real; every effect exists', () => {
    expect(FLASH_MODS.length).toBeGreaterThanOrEqual(12);
    expect(FLASH_MODS.length).toBeLessThanOrEqual(16);
    const ids = new Set(FLASH_MODS.map((m) => m.id));
    expect(ids.size).toBe(FLASH_MODS.length);
    for (const m of FLASH_MODS) {
      expect(m.id).toMatch(/^[a-z]+$/);
      for (const x of m.excludes ?? []) {
        expect(ids.has(x), `${m.id} excludes ${x}`).toBe(true);
        expect(FLASH_MOD[x]!.excludes ?? [], `${x} should exclude ${m.id}`).toContain(m.id);
      }
      if (m.game) expect(MOD[m.game], `${m.id} switches on the game's ${m.game}`).toBeTruthy();
      for (const k of Object.keys(m.bonus ?? {})) expect(STAT_KEYS as string[], `${m.id}: ${k}`).toContain(k);
      // something has to happen: a game twist, a stat change, or a rule in src/flash/run.ts
      expect(m.game || m.bonus || ['pitstop', 'rich', 'onestrike', 'grandpa'].includes(m.id), m.id).toBeTruthy();
    }
  });

  it('never names a run length (runs are 5 or 15 minutes)', () => {
    for (const t of [FLASH_INFO.goal, FLASH_INFO.scoring, FLASH_INFO.tagline, ...FLASH_MODS.map((m) => m.text)]) expect(t).not.toMatch(/\d+[ -]minutes?|minute run/i);
    expect(FLASH_INFO.goal).toMatch(/before time runs out/);
  });

  it('the SDK is the FlashGames copy, unchanged', () => {
    const sdk = '../FlashGames/sdk';
    if (!existsSync(`${sdk}/flash-run.js`)) return;
    expect(readFileSync('src/flash/flash-run.js', 'utf8')).toBe(readFileSync(`${sdk}/flash-run.js`, 'utf8'));
    expect(readFileSync('src/flash/flash-run.d.ts', 'utf8')).toBe(readFileSync(`${sdk}/flash-run.d.ts`, 'utf8'));
  });
});

describe('the run', () => {
  it('holes are a quarter of the run: 75 s in 5 minutes, 2 minutes in 15; half that on a Pit Stop day', () => {
    expect(holeSeconds(cfgOf([], 1, 300))).toBe(75);
    expect(holeSeconds(cfgOf([], 1, 900))).toBe(120);
    expect(holeSeconds(cfgOf([], 1, 60))).toBe(45);
    expect(holeSeconds(cfgOf(['pitstop'], 1, 300))).toBe(40);
    expect(holeSeconds(cfgOf(['pitstop'], 1, 900))).toBe(60);
    expect(holeSeconds(cfgOf(['pitstop'], 1, 60))).toBe(30);
  });

  it('the last hole that fits runs to the end of the clock, and Her ripple still comes up in time', () => {
    const g = new FlashGame(cfgOf(['marlene']));
    const h = g.hole(0);
    expect(fitToClock(h, 300)).toBe(h);
    const stretched = fitToClock(h, 100);
    expect(stretched.seconds).toBe(100);
    expect(stretched.legendAt).toBe(h.legendAt);
    const cut = fitToClock(h, 50);
    expect(cut.seconds).toBe(50);
    expect(cut.legendAt).toBeLessThan(cut.seconds - 20);
    for (let k = 0; k < 30; k++) {
      const s = g.hole(k);
      expect(s.legendAt, `hole ${k}`).toBeGreaterThan(0);
      expect(s.legendAt, `hole ${k}`).toBeLessThan(s.seconds - 20);
    }
  });

  it('the day is the same for everyone: holes, kit and picks come from the seed', () => {
    const a = new FlashGame(cfgOf(['bath', 'gusty'], 777));
    const b = new FlashGame(cfgOf(['bath', 'gusty'], 777));
    const c = new FlashGame(cfgOf(['bath', 'gusty'], 778));
    const plan = (g: FlashGame) => JSON.stringify({ holes: [0, 1, 2, 3, 4, 5].map((k) => g.hole(k)), lo: g.lo });
    expect(plan(a)).toBe(plan(b));
    expect(plan(a)).not.toBe(plan(c));
    a.startHole(300);
    b.startHole(300);
    a.endHole();
    b.endHole();
    expect(a.offers()).toEqual(b.offers());
    expect(a.anglerSeed()).toBe(b.anglerSeed());
    // back-to-back holes are different water and different missions
    for (let k = 1; k < 12; k++) {
      expect(a.hole(k).biome).not.toBe(a.hole(k - 1).biome);
      expect(a.hole(k).idx).toBe(k);
    }
  });

  it('the kit: a good rod, a big bar and fast bait (and the modifiers that change it), without touching a save', () => {
    const g = new FlashGame(cfgOf([]));
    expect(g.lo).toMatchObject(KIT);
    expect(g.lo.charms).toHaveLength(1);
    const d = derived(g.stats());
    expect(d.castMax).toBeGreaterThan(34);
    expect(d.bar).toBeGreaterThan(BASE.bar * 1.4);
    expect(d.biteMul).toBeLessThan(0.8);
    const grandpa = new FlashGame(cfgOf(['grandpa']));
    expect(grandpa.lo).toMatchObject(STARTER);
    expect(grandpa.stats().points).toBe(1);
    const rich = new FlashGame(cfgOf(['rich']));
    expect(rich.lo).toMatchObject({ rod: 'golden', lure: 'trap', bait: 'corn' });
    expect(rich.lo.charms).toHaveLength(3);
    expect(rich.shopOpen).toBe(false);
    rich.startHole(300);
    rich.endHole();
    expect(rich.offers()).toEqual([]);
    expect(derived(new FlashGame(cfgOf(['longarms'])).stats()).castMax).toBeGreaterThan(55);
    const frenzy = derived(new FlashGame(cfgOf(['frenzy'])).stats());
    expect(frenzy.biteMul).toBeLessThan(d.biteMul / 3);
    expect(frenzy.hookWindow).toBeLessThan(d.hookWindow * 0.75);
    // the shop never sells co-op gear, prizes or the starter kit; no charm that needs a shop or friends
    for (const id of FLASH_GEAR) expect(GEAR[id]!.price, id).toBeGreaterThan(0);
    expect(FLASH_GEAR).not.toContain('brawler');
    expect(FLASH_GEAR).not.toContain('keeper');
    for (const id of ['coupon', 'piggy', 'bully', 'thick']) expect(FLASH_CHARMS).not.toContain(id);
  });

  it('a bait-shop stop offers three different cards: gear you are not using, charms you do not have', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const g = new FlashGame(cfgOf([], seed));
      for (let stop = 0; stop < 6; stop++) {
        g.startHole(300);
        g.endHole();
        const offers = g.offers();
        expect(offers).toHaveLength(3);
        expect(new Set(offers.map((o) => `${o.kind}:${o.id}`)).size).toBe(3);
        expect(offers.some((o) => o.kind === 'gear')).toBe(true);
        expect(offers.some((o) => o.kind === 'charm')).toBe(true);
        const next = g.hole(g.k + 1);
        for (const o of offers) {
          if (o.kind === 'gear') expect(g.lo[GEAR[o.id]!.kind]).not.toBe(o.id);
          else expect(g.lo.charms).not.toContain(o.id);
          expect(o.fits).toBe(o.kind === 'gear' && next.mission.fits.includes(o.id));
        }
        const pick = offers[stop % 3]!;
        g.choose(pick);
        if (pick.kind === 'gear') expect(g.lo[GEAR[pick.id]!.kind]).toBe(pick.id);
        else expect(g.lo.charms).toContain(pick.id);
      }
    }
  });

  it('treasure scores, a found charm joins the kit, Her leaves The Keeper’s Rod, and One Strike ends the run', () => {
    const g = new FlashGame(cfgOf(['onestrike']));
    g.startHole(300);
    const s0 = g.score();
    expect(g.onEvent({ k: 'treasure', reward: { kind: 'cash', amount: 120 } })?.text).toMatch(/120/);
    expect(g.score()).toBe(s0 + 120);
    const before = g.lo.charms.length;
    expect(g.onEvent({ k: 'treasure', reward: { kind: 'charm', seed: 5 } })?.big).toBe(true);
    expect(g.lo.charms).toHaveLength(before + 1);
    expect(CHARM[g.lo.charms[before]!]).toBeTruthy();
    g.onEvent({ k: 'treasure', reward: { kind: 'ornament', seed: 9 } });
    expect(g.score()).toBe(s0 + 420);
    const her = { id: 'marlene', cm: 250, kg: 140, q: 2, perfect: false, perfectCast: false, bullseye: false, bubble: true, long: false, treasure: false, reelTime: 20, t: 30, points: 20000, mission: false, fresh: true, why: [] };
    expect(g.onEvent({ k: 'catch', c: her })?.big).toBe(true);
    expect(g.lo.rod).toBe('keeper');
    expect(g.score()).toBe(s0 + 20420);
    expect(g.detail()).toMatch(/Marlene/);
    // She getting away doesn't end a One Strike run; any other fish does
    expect(g.onEvent({ k: 'escape', id: 'marlene', legend: true })).toBeNull();
    expect(g.ended).toBe('');
    expect(g.onEvent({ k: 'escape', id: 'pike', legend: false })?.dead).toBe(true);
    expect(g.ended).toBe('dead');
    // and nothing counts after that
    g.onEvent({ k: 'treasure', reward: { kind: 'cash', amount: 500 } });
    expect(g.score()).toBe(s0 + 20420);
    // without One Strike an escape is just an escape
    const h = new FlashGame(cfgOf([]));
    h.startHole(300);
    expect(h.onEvent({ k: 'escape', id: 'pike', legend: false })).toBeNull();
  });

  it('the score never goes down: a hole banks with its mission bonus, and the detail says how it was made', () => {
    const s = simulate(cfgOf([], 4242, 300));
    expectSane(s, 'plain');
    expect(s.game.detail()).toMatch(/^Hole \d+ · \d+ fish · \d+ missions?/);
    expect(s.game.detail().length).toBeLessThanOrEqual(120);
    const res = s.game.results;
    expect(res.length).toBeGreaterThan(0);
    for (const r of res) expect(r.total).toBe(r.missionDone ? Math.round(r.points * 1.5) : r.points);
  });
});

describe('whole runs, played by a bot', () => {
  it('5 minutes: about four holes and a good haul; 15 minutes: about seven, and more points', () => {
    const rows: string[] = [];
    const avg: Record<number, number> = {};
    for (const limit of [300, 900, 60]) {
      let total = 0;
      let holes = 0;
      let fish = 0;
      let best = 0;
      const N = limit === 900 ? 6 : 12;
      for (let s = 1; s <= N; s++) {
        const r = simulate(cfgOf([], s * 101, limit));
        expectSane(r, `limit ${limit}`);
        total += r.score;
        holes += r.holes;
        fish += r.fish;
        best = Math.max(best, r.score);
      }
      avg[limit] = total / N;
      rows.push(`${String(limit).padStart(4)} s: ${Math.round(total / N).toString().padStart(7)} pts (best ${best}), ${(holes / N).toFixed(1)} holes, ${(fish / N).toFixed(1)} fish`);
      if (limit === 300) expect(holes / N).toBeGreaterThanOrEqual(3.5);
      if (limit === 900) expect(holes / N).toBeGreaterThanOrEqual(6.5);
      if (limit === 60) expect(holes / N).toBe(1);
    }
    console.log(`skill 0.9 bot, no modifiers:\n${rows.join('\n')}`);
    expect(avg[300]!).toBeGreaterThan(1000);
    expect(avg[900]!).toBeGreaterThan(avg[300]! * 2);
  });

  it('every modifier alone works in a 5-minute run and a 1-minute one', () => {
    const rows: string[] = [];
    const plain = simulate(cfgOf([], 99, 300)).score;
    for (const m of FLASH_MODS) {
      const r = simulate(cfgOf([m.id], 99, 300));
      expectSane(r, m.id);
      expectSane(simulate(cfgOf([m.id], 99, 60)), `${m.id} (60 s)`);
      rows.push(`${m.id.padEnd(10)} ${String(r.score).padStart(7)}  ${r.holes} holes, ${r.fish} fish${r.ended === 'dead' ? ' (struck out)' : ''}`);
    }
    console.log(`one modifier, 5 minutes (none: ${plain}):\n${rows.join('\n')}`);
  });

  it('every pair and every three the planner could pick', () => {
    const ids = FLASH_MODS.map((m) => m.id);
    let pairs = 0;
    let threes = 0;
    let top = { score: 0, mods: '' };
    for (let i = 0; i < ids.length; i++)
      for (let j = i + 1; j < ids.length; j++) {
        const two = [ids[i]!, ids[j]!];
        if (!compatible(two)) continue;
        pairs++;
        const r = simulate(cfgOf(two, i * 31 + j, 300));
        expectSane(r, two.join('+'));
        if (r.score > top.score) top = { score: r.score, mods: two.join('+') };
        for (let k = j + 1; k < ids.length; k++) {
          const three = [...two, ids[k]!];
          if (!compatible(three)) continue;
          threes++;
          expectSane(simulate(cfgOf(three, i * 961 + j * 31 + k, 120)), three.join('+'));
        }
      }
    console.log(`${pairs} pairs (5 minutes) and ${threes} threes (2 minutes) ran clean; best pair ${top.mods}: ${top.score}`);
    expect(pairs).toBeGreaterThan(100);
  });

  it('the best a near-perfect player could do stays far under maxScore', () => {
    let best = 0;
    let what = '';
    for (const mods of [['marlene', 'pitstop', 'grandpa'], ['marlene', 'onestrike', 'rich'], ['marlene', 'storm', 'grandpa'], ['marlene', 'junk', 'tiny'], ['marlene', 'frenzy', 'onestrike']]) {
      if (!mods.every((m) => FLASH_MOD[m]) || !compatible(mods)) continue;
      for (let s = 1; s <= 4; s++) {
        const r = simulate(cfgOf(mods, s * 7, 900), 1, 1);
        expectSane(r, mods.join('+'));
        if (r.score > best) {
          best = r.score;
          what = `${mods.join('+')} seed ${s * 7}: ${r.holes} holes, ${r.fish} fish, Marlene ×${r.game.marlene}`;
        }
      }
    }
    console.log(`best 15-minute run by a skill-1 bot: ${best} (${what}); maxScore ${FLASH_INFO.maxScore}`);
    expect(best * 3).toBeLessThan(FLASH_INFO.maxScore);
  });
});
