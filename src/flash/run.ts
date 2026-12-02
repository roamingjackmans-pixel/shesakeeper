// A FlashGames run of She's A Keeper, without the browser (src/flash/boot.ts puts it on screen; tests/flash.test.ts
// plays it with a bot). No title, account, garage, gear-up screen or drive: fishing holes back to back until the clock
// runs out, with one quick bait-shop pick between holes. Everyone that day gets the same holes (water, time, weather,
// mission, bubbles), the same kit and the same picks for the same choices: everything comes from the day's seed.
// Nothing here reads or writes a save.
//
// The run's length is FlashGames' (`limit`: 300 or 900 seconds, or anything else when testing): holes are a quarter
// of it (75 s in a 5-minute run, 2 minutes in a 15-minute one), and the last hole that fits stretches to the end of
// the clock. Missions are sized to the hole, like the game's own.
import type { AEvent } from '../core/angler';
import { buildHole, holeResult, loadoutStats } from '../core/run';
import { clamp, Rng } from '../core/rng';
import { addStats, type Stats } from '../core/stats';
import type { Catch, HoleResult, HoleSpec, Loadout } from '../core/types';
import { CHARM, CHARMS } from '../data/charms';
import { FISH } from '../data/fish';
import { ALL_GEAR, GEAR, type GearKind } from '../data/gear';
import { FLASH_MODS } from './mods';

/** A seeded random stream for a salt, like FlashRun.rng(salt). */
export type RngFor = (salt: string) => () => number;

/**
 * The same streams as FlashRun.rng (mulberry32 seeded with the day's seed xor an FNV-1a hash of the salt), for tests
 * and tools that run without the page.
 */
export function rngFor(seed: number): RngFor {
  return (salt: string) => {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < salt.length; i++) h = Math.imul(h ^ salt.charCodeAt(i), 16777619) >>> 0;
    let a = ((seed >>> 0) ^ h) >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };
}

export interface FlashCfg {
  /** the day's modifier ids (FLASH_MODS) */
  mods: readonly string[];
  /** seconds in the run (FlashRun.limit) */
  limit: number;
  /** the day's seeded streams (FlashRun.rng) */
  rng: RngFor;
}

const has = (cfg: FlashCfg, id: string): boolean => cfg.mods.includes(id);

/** the game's seeded generator, started from one of the day's streams */
function gameRng(cfg: FlashCfg, salt: string): Rng {
  return new Rng(Math.floor(cfg.rng(salt)() * 4294967296));
}

/** the game's own daily twists the day's modifiers switch on (MODS in src/data/charms.ts) */
export function gameMods(cfg: FlashCfg): string[] {
  return FLASH_MODS.filter((m) => m.game && has(cfg, m.id)).map((m) => m.game!);
}

/** how long a hole is: a quarter of the run (45 s to 2 minutes), half that on a Pit Stop day */
export function holeSeconds(cfg: FlashCfg): number {
  const s = clamp(Math.round(cfg.limit / 4 / 5) * 5, 45, 120);
  return has(cfg, 'pitstop') ? Math.max(30, Math.round(s / 2 / 5) * 5) : s;
}

/**
 * The hole as it is played, with `left` seconds on the run's clock: when what would be left after it is too short for
 * another hole, it runs to the end of the clock instead (or is cut to it).
 */
export function fitToClock(spec: HoleSpec, left: number): HoleSpec {
  const s = spec.seconds;
  if (left >= s + Math.max(20, s * 0.4)) return spec;
  const secs = Math.max(3, left);
  // Her ripple has to come up at least 20 seconds before the whistle (HoleWorld), so a cut hole brings it forward
  return { ...spec, seconds: secs, legendAt: secs >= s ? spec.legendAt : Math.min(spec.legendAt, Math.max(1, (secs - 20) * 0.5)) };
}

/** the kit a run starts with: a good all-round rod, a big-bar bobber and fast bait, so a short run gets going */
export const KIT = { rod: 'carbon', lure: 'cork', bait: 'deluxe' } as const;
const GRANDPA_KIT = { rod: 'bamboo', lure: 'bobber', bait: 'worms' } as const;
const RICH_KIT = { rod: 'golden', lure: 'trap', bait: 'corn' } as const;

/** gear only for fishing with friends (shoves) */
const COOP_GEAR = ['brawler', 'splash', 'anchor', 'chum'];
/** charms that do nothing in a run with no shop, no cash and nobody to shove; and the ones that count a hole's
 *  first or last seconds, which would cover most of a short hole */
const NO_CHARMS = ['coupon', 'piggy', 'bully', 'thick', 'early', 'last'];
/** charms the run can start with: not the ones that only pay off on some days */
const NOT_TO_START = ['junk', 'weather', 'nightlight'];

/** the charms a run can find or pick */
export const FLASH_CHARMS: string[] = CHARMS.filter((c) => !NO_CHARMS.includes(c.id)).map((c) => c.id);
/** the gear the bait shop can offer: everything it sells, minus the co-op gear */
export const FLASH_GEAR: string[] = ALL_GEAR.filter((g) => g.price > 0 && !g.special && !COOP_GEAR.includes(g.id)).map((g) => g.id);

/** one of the cards at a bait-shop stop */
export interface Offer {
  kind: 'gear' | 'charm';
  id: string;
  /** it suits the next hole's mission */
  fits: boolean;
}

/** what the screen should say about an event (a treasure, Her, a run-ending escape) */
export interface Note {
  text: string;
  big?: boolean;
  /** the run is over (One Strike) */
  dead?: boolean;
}

/** the starting kit and charms for the day */
export function startKit(cfg: FlashCfg): Loadout {
  const kit = has(cfg, 'rich') ? RICH_KIT : has(cfg, 'grandpa') ? GRANDPA_KIT : KIT;
  const r = gameRng(cfg, 'kit');
  const charms = r.shuffle(FLASH_CHARMS.filter((c) => !NOT_TO_START.includes(c))).slice(0, has(cfg, 'rich') ? 3 : 1);
  return { ...kit, dash: [null, null, null], charms };
}

/** most holes a run can have (a 60-minute test run of 30-second holes) */
const MAX_HOLES = 150;

export class FlashGame {
  readonly cfg: FlashCfg;
  readonly holeSecs: number;
  readonly mods: string[];
  lo: Loadout;
  /** the hole being fished, or the last one fished (-1 before the first) */
  k = -1;
  /** the hole as it is being played (its clock may be stretched) */
  spec: HoleSpec | null = null;
  fishing = false;
  /** this hole's catches so far */
  catches: Catch[] = [];
  /** finished holes */
  results: HoleResult[] = [];
  /** points from finished holes (mission bonus included) */
  banked = 0;
  /** points from treasure chests */
  bonus = 0;
  marlene = 0;
  ended: '' | 'time' | 'dead' = '';
  private planned: HoleSpec[] = [];
  private holeRng: Rng;

  constructor(cfg: FlashCfg) {
    this.cfg = cfg;
    this.holeSecs = holeSeconds(cfg);
    this.mods = gameMods(cfg);
    this.lo = startKit(cfg);
    this.holeRng = gameRng(cfg, 'holes');
  }

  /** the bait shop is open between holes (not on a Rich Uncle day) */
  get shopOpen(): boolean {
    return !has(this.cfg, 'rich');
  }

  /** the k-th hole of the day as planned (built in order, so the same seed always gives the same holes) */
  hole(k: number): HoleSpec {
    k = clamp(k, 0, MAX_HOLES - 1);
    while (this.planned.length <= k) {
      const recent = this.planned.slice(-3);
      const spec = buildHole(this.holeRng, this.planned.length, this.mods, { biomes: recent.map((x) => x.biome), missions: recent.map((x) => x.mission.id) }, this.holeSecs);
      // Her ripple somewhere in the middle of the hole (the game's own timing is for 2.5-minute holes)
      const s = spec.seconds;
      const lo = s * 0.15;
      const hi = Math.max(lo, s - 25);
      spec.legendAt = lo + (hi - lo) * ((spec.seed % 9973) / 9973);
      this.planned.push(spec);
    }
    return this.planned[k]!;
  }

  /** every number the kit, the charms and the day's modifiers add up to */
  stats(): Stats {
    const s = loadoutStats({ ...this.lo, dash: [] }, [], this.mods);
    for (const m of FLASH_MODS) if (m.bonus && has(this.cfg, m.id)) addStats(s, m.bonus);
    return s;
  }

  /** the seed for the angler's own randomness at this hole (the same for everyone) */
  anglerSeed(): number {
    return Math.floor(this.cfg.rng(`angler:${this.k}`)() * 2 ** 31);
  }

  /** the next hole starts, with `left` seconds on the run's clock */
  startHole(left: number): HoleSpec {
    this.k += 1;
    this.spec = fitToClock(this.hole(this.k), left);
    this.catches = [];
    this.fishing = true;
    return this.spec;
  }

  /** what happened on the line; returns what to tell the player, if anything */
  onEvent(e: AEvent): Note | null {
    if (!this.fishing || this.ended) return null;
    if (e.k === 'catch') {
      this.catches.push(e.c);
      if (e.c.id !== 'marlene') return null;
      this.marlene += 1;
      if (this.lo.rod === 'keeper') return { text: 'You landed Her! Again!', big: true };
      this.lo.rod = 'keeper';
      return { text: `You landed Her! She left ${GEAR.keeper!.name} on the shore: it’s yours for the rest of the run.`, big: true };
    }
    if (e.k === 'treasure') {
      const rw = e.reward;
      if (rw.kind === 'charm') {
        const left = FLASH_CHARMS.filter((c) => !this.lo.charms.includes(c));
        if (left.length) {
          const id = new Rng(rw.seed).pick(left);
          this.lo.charms.push(id);
          return { text: `Treasure: the ${CHARM[id]!.name} charm! ${CHARM[id]!.text}`, big: true };
        }
        this.bonus += 150;
        return { text: 'Treasure: +150 points' };
      }
      if (rw.kind === 'ornament') {
        this.bonus += 300;
        return { text: 'Treasure: a dash ornament! The dock buys it for +300 points' };
      }
      this.bonus += rw.amount;
      return { text: `Treasure: +${rw.amount} points` };
    }
    if (e.k === 'escape' && !e.legend && has(this.cfg, 'onestrike')) {
      this.ended = 'dead';
      return { text: `The ${FISH[e.id]?.name ?? 'fish'} got away. One strike, and you’re out!`, big: true, dead: true };
    }
    return null;
  }

  /** this hole as it stands (mission bonus included once the goal is met) */
  live(): HoleResult | null {
    return this.fishing && this.spec ? holeResult(this.catches, this.spec, 0) : null;
  }

  /** the hole is over: its points are banked */
  endHole(): HoleResult | null {
    const res = this.live();
    if (!res) return null;
    this.results.push(res);
    this.banked += res.total;
    this.fishing = false;
    return res;
  }

  /** the run's score: never goes down (catches only add, a mission only completes, treasure only adds) */
  score(): number {
    return Math.round(this.banked + this.bonus + (this.live()?.total ?? 0));
  }

  allCatches(): Catch[] {
    return [...this.results.flatMap((r) => r.catches), ...(this.fishing ? this.catches : [])];
  }

  /** "Hole 3 · 14 fish · 2 missions · Marlene!" */
  detail(): string {
    const fish = this.allCatches().length;
    const missions = this.results.filter((r) => r.missionDone).length + (this.live()?.missionDone ? 1 : 0);
    const parts = [`Hole ${Math.max(1, this.k + 1)}`, `${fish} fish`, `${missions} mission${missions === 1 ? '' : 's'}`];
    if (this.marlene) parts.push(this.marlene > 1 ? `Marlene ×${this.marlene}!` : 'Marlene!');
    return parts.join(' · ');
  }

  /** the run's best catch */
  best(): Catch | undefined {
    return [...this.allCatches()].sort((a, b) => b.points - a.points)[0];
  }

  /**
   * The bait-shop stop after the hole just fished: three cards, one to take. A piece of gear (swapped in for the rest
   * of the run), a run charm, and one more of either. No sidegrades worth nothing: gear costs at least 60% of what it
   * replaces. Cards that suit the next hole's mission are marked.
   */
  offers(): Offer[] {
    if (!this.shopOpen) return [];
    const r = gameRng(this.cfg, `pick:${this.k}`);
    const next = this.hole(this.k + 1);
    const fits = (id: string): boolean => next.mission.fits.includes(id);
    const kinds = r.shuffle<GearKind>(['rod', 'lure', 'bait']);
    const gearOf = (kind: GearKind): string | undefined => {
      const now = GEAR[this.lo[kind]];
      const all = FLASH_GEAR.filter((id) => GEAR[id]!.kind === kind && id !== this.lo[kind]);
      const worth = all.filter((id) => GEAR[id]!.price >= (now?.price ?? 0) * 0.6);
      return r.shuffle(worth.length ? worth : all)[0];
    };
    const charms = r.shuffle(FLASH_CHARMS.filter((c) => !this.lo.charms.includes(c)));
    const out: Offer[] = [];
    const add = (kind: Offer['kind'], id: string | undefined): void => {
      // (a charm and a piece of gear can share an id: the Monster Magnet charm, the Magnet Bait)
      if (id && !out.some((o) => o.kind === kind && o.id === id)) out.push({ kind, id, fits: kind === 'gear' && fits(id) });
    };
    add('gear', gearOf(kinds[0]!));
    add('charm', charms[0]);
    if (r.chance(0.5)) add('gear', gearOf(kinds[1]!));
    else add('charm', charms[1]);
    // a pool ran dry (every charm owned): fill up with gear
    for (const kind of kinds) if (out.length < 3) add('gear', gearOf(kind));
    return out;
  }

  /** take a card from the bait shop */
  choose(o: Offer): void {
    if (o.kind === 'charm') {
      if (CHARM[o.id] && !this.lo.charms.includes(o.id)) this.lo.charms.push(o.id);
      return;
    }
    const g = GEAR[o.id];
    if (g) this.lo[g.kind] = g.id;
  }
}
