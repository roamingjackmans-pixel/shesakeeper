// The FlashGames modifiers She's A Keeper supports (C:\dev\FlashGames\docs\PROTOCOL.md). public/flash.json is
// written from this list (tests/flash.test.ts checks they match; FLASH_JSON=write rewrites it). Keep ids stable once
// they are live: old days' plans refer to them.
import type { StatBonus } from '../core/stats';

export interface FlashMod {
  id: string;
  name: string;
  text: string;
  excludes?: string[];
  weight?: number;
  /** for the badge in the corner while fishing */
  glyph: string;
  /** the game's own daily twist (MODS in src/data/charms.ts) this switches on */
  game?: string;
  /** stat changes of its own, added to the kit's (src/core/stats.ts keys) */
  bonus?: StatBonus;
}

export const FLASH_MODS: FlashMod[] = [
  { id: 'tiny', name: 'Tiny Tuesday', text: 'Every fish is half size, but small fish score ×3.', glyph: '🔍', game: 'tiny', excludes: ['heavy'] },
  { id: 'heavy', name: 'Heavy Hitters', text: 'Fish are 50% bigger and fight much harder.', glyph: '🏋', game: 'heavy', excludes: ['tiny'] },
  { id: 'bath', name: 'Bubble Bath', text: 'Bubbles everywhere, but each one holds a single fish.', glyph: '🫧', game: 'bath' },
  { id: 'ghost', name: 'Ghost Lake', text: 'Night at every hole. Rare fish are three times as likely.', glyph: '👻', game: 'ghost', excludes: ['storm'] },
  { id: 'storm', name: 'Storm Chaser', text: 'Storms at every hole. After each lightning flash, 8 seconds of double points.', glyph: '⛈', game: 'storm', excludes: ['ghost'] },
  { id: 'upside', name: 'Upside Down', text: 'The catch bar is upside down: hold to sink it, let go to rise. Every fish +30%.', glyph: '🙃', game: 'reverse' },
  { id: 'marlene', name: 'Marlene Watch', text: 'She shows up at every hole. Cast into the golden ripple.', glyph: '👑', game: 'marlene', weight: 2 },
  { id: 'glassline', name: 'Glass Line', text: 'A fish that gets away snaps your line: 8 seconds to re-tie. Every fish +40%.', glyph: '🧵', game: 'glassline', excludes: ['onestrike'] },
  { id: 'junk', name: 'Junk Yard', text: 'Junk bites twice as often and scores ×20. Boots are back in.', glyph: '🥾', game: 'junkyard' },
  { id: 'gusty', name: 'Gusty', text: 'Wind blows your casts sideways: watch the flag. Every fish +25%.', glyph: '🌬', game: 'wind' },
  { id: 'pitstop', name: 'Pit Stop', text: 'Holes are half as long: twice the water, twice the missions, twice the bait-shop picks.', glyph: '⏱' },
  { id: 'grandpa', name: 'Grandpa’s Tackle Box', text: 'You start with the bamboo pole, the red bobber and worms. Every fish +100%.', glyph: '🎋', bonus: { points: 1 }, excludes: ['rich'] },
  { id: 'rich', name: 'Rich Uncle', text: 'You start with the Golden Rod, a Trap Bobber, Golden Corn and three charms, but the bait shop is closed.', glyph: '💰', excludes: ['grandpa'] },
  { id: 'onestrike', name: 'One Strike', text: 'Let one fish get off the line and the run is over (Marlene doesn’t count). Every fish +100%.', glyph: '⚾', bonus: { points: 1 }, excludes: ['glassline'] },
  { id: 'longarms', name: 'Long Arms', text: 'Casts go 80% farther: the giants (tuna, sturgeon, halibut, alligator gar) are in reach.', glyph: '🦾', bonus: { castDist: 0.8 } },
  { id: 'frenzy', name: 'Feeding Frenzy', text: 'Bites come four times as fast, but you get half as long to hook them.', glyph: '🦈', bonus: { biteSpeed: 3, hookWindow: -0.5 }, weight: 2 },
];

export const FLASH_MOD: Record<string, FlashMod> = Object.fromEntries(FLASH_MODS.map((m) => [m.id, m]));

/** what FlashGames shows on its page: the goal and the scoring never name a run length (runs are 5 or 15 minutes) */
export const FLASH_INFO = {
  v: 1,
  id: 'shesakeeper',
  name: 'She’s A Keeper',
  tagline: 'A roguelite fishing game: cast into the bubbles, reel them in, chase Marlene',
  goal: 'Fish hole after hole and land as many points as you can before time runs out. Between holes, grab one thing from the bait shop.',
  scoring:
    'Every fish scores as in the game (species × size, quality stars, streaks, gear and charms, the mission’s multiplier). Finish a hole’s mission and the whole hole scores ×1.5. Treasure chests add points. Marlene is a fortune.',
  maxScore: 5000000,
  pick: [2, 3],
};

export function flashJson(): unknown {
  return {
    ...FLASH_INFO,
    modifiers: FLASH_MODS.map((m) => ({ id: m.id, name: m.name, text: m.text, ...(m.excludes ? { excludes: m.excludes } : {}), ...(m.weight ? { weight: m.weight } : {}) })),
  };
}
