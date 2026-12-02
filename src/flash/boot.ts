// FlashGames mode: the page was opened with ?flash=… (C:\dev\FlashGames\docs\PROTOCOL.md and flash-run.js). No title,
// sign-in, garage, gear-up screen, drive, save or server: the day's kit fishes the day's holes back to back
// (src/flash/run.ts) until the clock runs out, with one quick bait-shop pick between holes. The fishing itself is the
// game's own FishingSession. Nothing is read from or written to any save: session.profile stays the blank in-memory
// one (only its tips and sound settings are used) and nobody is signed in, so saveSoon() does nothing.
import { audio } from '../audio/audio';
import type { AEvent } from '../core/angler';
import { describeBonus } from '../core/stats';
import type { Catch, HoleResult, HoleSpec } from '../core/types';
import { HoleWorld } from '../core/world';
import { CHARM } from '../data/charms';
import { FISH } from '../data/fish';
import { GEAR, KIND_NAME } from '../data/gear';
import { BIOMES, TIME_ICON, TIME_NAMES, WEATHER_ICON, WEATHER_NAMES } from '../data/spots';
import { mountCanvas, setScene } from '../render/canvas';
import { LakeScene } from '../render/lake';
import { fishPic, gearPic } from '../render/pics';
import { session } from '../session';
import { closeModals, h, stage, toast } from '../ui/dom';
import { FishingSession, SEAT_COLORS } from '../ui/fishing';
import { warmUp } from '../ui/warm';
import { charmIcon, pts } from '../ui/widgets';
import { FLASH_MODS } from './mods';
import { FlashGame, type FlashCfg, type Offer } from './run';

/** seconds to take a card at a bait-shop stop before the first one is taken for you */
const PICK_SECONDS = 10;
/** seconds the between-holes card shows on a day the shop is closed */
const CLOSED_SECONDS = 3;
/** development only: ?bot fishes for you (ui/fishing.ts), and then takes the first card at once */
const devBot = import.meta.env.DEV && new URLSearchParams(location.search).has('bot');

export function flashActive(): boolean {
  return !!window.FlashRun?.active;
}

function holeLine(s: HoleSpec): string {
  return `${s.name} · ${BIOMES[s.biome].name} · ${TIME_ICON[s.time]} ${TIME_NAMES[s.time]} · ${WEATHER_ICON[s.weather]} ${WEATHER_NAMES[s.weather]}`;
}

export async function flashBoot(): Promise<void> {
  const F = window.FlashRun;
  const cfg: FlashCfg = { mods: F.mods, limit: F.limit, rng: (salt) => F.rng(salt) };
  const game = new FlashGame(cfg);
  const mods = FLASH_MODS.filter((m) => F.has(m.id));
  const badges = mods.map((m) => ({ glyph: m.glyph, name: m.name, text: m.text }));
  const root = document.getElementById('ui')!;
  let fishing: FishingSession | null = null;
  let overlay: HTMLElement | null = null;
  /** the bait-shop stop's countdown and keys, while it is up */
  let stopOff: (() => void) | null = null;
  let started = false;
  let over = false;

  const report = (): void => {
    if (started && !over) F.score(game.score(), game.detail());
  };

  const uncover = (): void => {
    overlay?.remove();
    overlay = null;
    stopOff?.();
    stopOff = null;
  };
  const cover = (el: HTMLElement): void => {
    uncover();
    overlay = el;
    root.appendChild(el);
  };

  const kitRow = (): HTMLElement =>
    h(
      'div.row.wrap',
      { style: 'gap:10px' },
      ...(['rod', 'lure', 'bait'] as const).map((k) => h('div.card.row', { style: 'padding:6px 10px;gap:8px', title: describeBonus(GEAR[game.lo[k]]!.bonus).join(' · ') }, gearPic(game.lo[k], 44), h('div.col', { style: 'gap:0' }, h('span.hud-label', KIND_NAME[GEAR[game.lo[k]]!.kind]), h('b', GEAR[game.lo[k]]!.name)))),
      ...game.lo.charms.map((c) => h('div.card.row', { style: 'padding:6px 10px;gap:8px', title: CHARM[c]!.text }, charmIcon(c, true), h('div.col', { style: 'gap:0;max-width:230px' }, h('span.hud-label', 'Run charm'), h('b', CHARM[c]!.name), h('span.small', CHARM[c]!.text)))),
    );

  const modList = (): HTMLElement =>
    mods.length
      ? h('div.col', { style: 'gap:4px' }, ...mods.map((m) => h('div', { style: 'font-size:18px' }, h('b', `${m.glyph} ${m.name}: `), m.text)))
      : h('div.dim', 'No modifiers today: just you and the fish.');

  const missionLine = (s: HoleSpec): HTMLElement => h('div', { style: 'font-size:18px' }, h('b', `Mission: ${s.mission.title}. `), `${s.mission.text}. ${s.mission.goalText} and the hole scores ×1.5.`);

  // ------------------------------------------------------------------ fishing a hole

  function startHole(): void {
    if (over) return;
    uncover();
    const left = F.timeLeft() / 1000;
    if (left < 1) return;
    const spec = game.startHole(left);
    const f = new FishingSession(root, {
      spec,
      holes: 0,
      mods: game.mods,
      stats: game.stats(),
      // the same array as the kit's: a charm found in a treasure chest counts from the next catch
      charms: game.lo.charms,
      seed: game.anglerSeed(),
      me: 'you',
      seats: [{ id: 'you', name: 'You', look: session.profile.look, color: SEAT_COLORS[0]!, x: 0, lure: game.lo.lure }],
      authority: true,
      runScore: 0,
      cash: () => 0,
      onEvent: (e: AEvent) => {
        if (over) return;
        const note = game.onEvent(e);
        report();
        if (!note) return;
        f.feed(note.text);
        if (note.big) toast(note.text, 'gold', 4200);
        // let the fish's escape play out, then the run is over
        if (note.dead) setTimeout(() => endRun('dead'), 1400);
      },
      onDone: () => holeDone(f),
      flash: { score: () => game.score(), badges },
    });
    fishing = f;
    report();
  }

  function holeDone(f: FishingSession): void {
    // (struck out a moment ago: the run is about to end, this hole's catches still count as they stand)
    if (over || game.ended || fishing !== f) return;
    const res = game.endHole();
    report();
    f.dispose();
    fishing = null;
    closeModals();
    if (res) stopScreen(res);
  }

  // ------------------------------------------------------------------ between holes: the bait shop, quickly

  function card(o: Offer, i: number, take: (o: Offer) => void): HTMLElement {
    let img: HTMLElement;
    let name: string;
    let kind: string;
    let lines: HTMLElement[];
    if (o.kind === 'gear') {
      const g = GEAR[o.id]!;
      const now = GEAR[game.lo[g.kind]];
      img = gearPic(o.id, 96);
      name = g.name;
      kind = `${KIND_NAME[g.kind]}${now ? ` · swaps your ${now.name}` : ''}`;
      lines = [h('div.small.dim', g.blurb), ...describeBonus(g.bonus).map((t) => h('div.perk', h('span.pip', '▲'), t))];
    } else {
      const c = CHARM[o.id]!;
      img = charmIcon(o.id);
      name = c.name;
      kind = 'Run charm';
      lines = [h('div', { style: 'font-weight:600;text-align:center' }, c.text)];
    }
    return h(
      'div.shopcard',
      { style: `animation-delay:${i * 0.05}s;width:250px;min-height:300px;cursor:pointer;position:relative`, onclick: () => take(o) },
      o.fits ? h('span.chip.good', { style: 'position:absolute;top:-12px;right:-8px' }, '✓ fits the mission') : '',
      h('div.kind', kind),
      img,
      h('div.nm', name),
      h('div.col', { style: 'gap:2px;align-self:stretch;flex:1' }, ...lines),
      h('button.primary', { style: 'align-self:stretch' }, `Take it (${i + 1})`),
    );
  }

  function stopScreen(res: HoleResult): void {
    if (over) return;
    const done = game.spec!;
    const next = game.hole(game.k + 1);
    const offers = game.offers();
    let taken = false;
    const go = (o?: Offer): void => {
      if (taken || over) return;
      taken = true;
      if (o) {
        game.choose(o);
        audio.sfx(o.kind === 'charm' ? 'buy' : 'cash');
      } else audio.sfx('click');
      startHole();
    };
    const key = (e: KeyboardEvent): void => {
      const n = Number(e.key);
      if (offers.length && n >= 1 && n <= offers.length) go(offers[n - 1]);
      else if (!offers.length && (e.code === 'Enter' || e.code === 'Space')) go();
    };
    const secs = devBot ? 1 : offers.length ? PICK_SECONDS : CLOSED_SECONDS;
    const bar = h('i', { style: 'width:100%' });
    const left = h('b');
    audio.sfx(res.missionDone ? 'catch' : 'click');
    audio.music('shop');
    cover(
      h(
        'div.screen',
        { style: 'align-items:center;justify-content:center;background:rgba(10,14,34,0.55);z-index:5' },
        h(
          'div.panel.col',
          { style: 'width:900px;gap:10px;animation:pop .25s' },
          h(
            'div.row',
            { style: 'gap:16px' },
            h('div.col.grow', { style: 'gap:0' }, h('div.hud-label', `Hole ${done.idx + 1} · ${done.name}`), h('h2', { style: 'font-size:34px;margin:0' }, res.catches.length ? `${res.catches.length} fish · ${res.missionDone ? 'mission ✅ ×1.5' : `mission ${res.catches.filter((c) => c.mission).length}/${done.mission.goal}`}` : 'Skunked!')),
            h('div.center', h('div.hud-label', 'Hole'), h('div.display', { style: 'font-size:30px;color:#d8642a' }, `+${pts(res.total)}`)),
            h('div.center', h('div.hud-label', 'Run score'), h('div.display', { style: 'font-size:34px' }, pts(game.score()))),
          ),
          offers.length ? h('h3', { style: 'margin:4px 0 0' }, 'Bait shop: take one for the road') : h('div.dim', 'The bait shop is closed today. Straight on to the next hole.'),
          offers.length ? h('div.row', { style: 'gap:16px;justify-content:center;align-items:stretch' }, ...offers.map((o, i) => card(o, i, go))) : '',
          h('div.card.col', { style: 'gap:2px;padding:8px 14px' }, h('div.hud-label', `Next: hole ${next.idx + 1}`), h('b', { style: 'font-size:20px' }, holeLine(next)), missionLine(next)),
          h('div.row', { style: 'gap:12px' }, h('span.timerbar.grow', bar), left, offers.length ? '' : h('button.primary', { onclick: () => go() }, 'Next hole ▶')),
        ),
      ),
    );
    const until = Date.now() + secs * 1000;
    const timer = window.setInterval(() => {
      const ms = Math.max(0, until - Date.now());
      bar.style.width = `${(ms / (secs * 1000)) * 100}%`;
      left.textContent = offers.length ? `${Math.ceil(ms / 1000)}s, then the first card` : `${Math.ceil(ms / 1000)}s`;
      if (ms <= 0) go(offers[0]);
    }, 100);
    window.addEventListener('keydown', key);
    // (after cover(), which clears the last screen's)
    stopOff = () => {
      clearInterval(timer);
      window.removeEventListener('keydown', key);
    };
  }

  // ------------------------------------------------------------------ the end

  function catchRow(c: Catch): HTMLElement {
    return h('div.card.row', { style: 'padding:6px 12px;gap:10px' }, fishPic(c.id, 80, 40), h('div.col.grow', { style: 'gap:0' }, h('b', FISH[c.id]?.name ?? c.id), h('span.small.dim', `${Math.round(c.cm)} cm${c.why.length ? ` · ${c.why.join(' · ')}` : ''}`)), h('b.display', { style: 'font-size:22px' }, `+${pts(c.points)}`));
  }

  function endRun(reason: 'time' | 'dead'): void {
    if (over) return;
    // what was caught before the clock ran out counts, mission bonus and all; the fish on the line doesn't
    const score = game.score();
    const detail = game.detail();
    over = true;
    game.ended ||= reason;
    fishing?.dispose();
    fishing = null;
    // the fishing menu, if it was open, goes too: nothing is left to click
    closeModals();
    F.over(score, detail, reason);
    audio.sfx('horn');
    audio.music('results');
    const best = game.best();
    cover(
      h(
        'div.screen',
        { style: 'align-items:center;justify-content:center;background:rgba(10,14,34,0.6);z-index:6' },
        h(
          'div.panel.col',
          { style: 'width:760px;gap:12px;animation:pop .3s;align-items:center;text-align:center' },
          h('div.hud-label', 'FlashGames · She’s A Keeper'),
          h('h2', { style: 'font-size:46px;margin:0' }, reason === 'dead' ? 'One strike!' : 'Time’s up!'),
          h('div.display', { style: 'font-size:72px;color:#d8642a;line-height:1' }, pts(score)),
          h('div', { style: 'font-size:20px;font-weight:700' }, detail),
          best ? h('div.col', { style: 'gap:4px;align-self:stretch;text-align:left' }, h('div.hud-label', 'Best catch'), catchRow(best)) : h('div.dim', 'Not a single fish. It happens to the best of us.'),
          mods.length ? h('div.small.dim', mods.map((m) => m.name).join(' · ')) : '',
        ),
      ),
    );
  }

  // ------------------------------------------------------------------ before the clock starts

  mountCanvas(stage());
  const first = game.hole(0);
  const preview = new LakeScene(first);
  preview.world = new HoleWorld(first, game.mods);
  preview.anglers = [{ id: 'you', name: 'You', look: session.profile.look, view: { x: 0, phase: 'ready', aim: 0, power: 0, bx: 0, bz: 0, bh: 0, dip: 0, fish: '', prog: 0, fy: 0.5 }, local: true, color: SEAT_COLORS[0]!, pt: 0, lastPhase: '', shownCm: 0, lure: game.lo.lure }];
  setScene(preview);
  audio.music('menu');
  audio.ambience({ water: true, birds: first.time === 'day' || first.time === 'dawn' });
  F.onEnd(() => endRun('time'));
  cover(
    h(
      'div.screen',
      { style: 'align-items:center;justify-content:center;background:rgba(10,14,34,0.45)' },
      h(
        'div.panel.col',
        { style: 'width:980px;gap:12px;animation:pop .3s' },
        h('div.hud-label', 'FlashGames · She’s A Keeper'),
        h('h2', { style: 'font-size:40px;margin:0' }, 'Fish hole after hole until the clock runs out'),
        h(
          'div',
          { style: 'font-size:18px' },
          `Move the mouse to aim, hold and let go to cast (bubbles bite fast), click when it bites, hold to keep the fish in the green bar. Each hole has a mission: meet it and the hole scores ×1.5. ${game.shopOpen ? 'Between holes, take one thing from the bait shop.' : 'The bait shop is closed today.'}`,
        ),
        h('div.hud-label', 'Your kit'),
        kitRow(),
        h('div.hud-label', 'Today’s modifiers'),
        modList(),
        h('div.card.col', { style: 'gap:2px;padding:8px 14px' }, h('div.hud-label', 'Hole 1'), h('b', { style: 'font-size:20px' }, holeLine(first)), missionLine(first)),
        h('div.center.dim', { style: 'font-size:20px;font-weight:700' }, 'Get ready…'),
      ),
    ),
  );
  warmUp();
  // development only: the run, for checking things from the console (and the browser checks)
  if (import.meta.env.DEV) (window as unknown as { __flash: unknown }).__flash = { game, fishing: () => fishing };

  await F.ready();
  if (over) return;
  started = true;
  window.focus();
  startHole();
}
