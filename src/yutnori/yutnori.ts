import { createTableExecutor, type OptionValues, type Table, type TableGame } from '@perabel-hub/game-core';
import { back, DONE, HOME, walk } from './path.js';

export const options = {
  pieces: { values: [2, 3, 4], default: 4 },
  teams: { values: [false, true], default: false },
  backDo: { values: [true, false], default: true },
  nak: { values: [false, true], default: false },
} as const;

/** Steps of a throw: back-do is -1, do to mo are 1-5 and a fallen stick is 0. */
export type Throw = -1 | 0 | 1 | 2 | 3 | 4 | 5;
/** `trail` lists the spots a piece came along, so that every back-do retraces its way. */
export interface Piece { at: number; trail?: number[] }
export interface YutView {
  /** Team of each seat; pieces belong to a side. */
  sides: number[];
  pieces: Piece[][];
  throws: Throw[];
  throwsLeft: number;
  /** Flat sides of the last throw, the marked stick first. */
  sticks: boolean[];
  last: Throw | null;
  thrown: number;
  moves: { piece: number; use: number; path: number[] }[];
}
type T = Table<YutView, object, object, OptionValues<typeof options>>;

function throwSticks(t: T): Throw {
  const v = t.view;
  v.sticks = [0, 1, 2, 3].map(() => t.random(2) === 1);
  v.thrown++;
  if (t.options.nak && t.random(20) === 0) return 0;
  const flat = v.sticks.filter(Boolean).length;
  if (t.options.backDo && flat === 1 && v.sticks[0]) return -1;
  return (flat || 5) as Throw;
}

function pathOf(piece: Piece, steps: Throw): number[] {
  if (piece.at === DONE) return [];
  if (steps > 0) return walk(piece.at, steps);
  // Back-do cannot bring a waiting piece onto the board.
  return piece.at === HOME ? [] : [back(piece.at, piece.trail?.at(-1))];
}

function moves(t: T, seat: number) {
  const v = t.view, side = v.sides[seat], seen = new Set<string>();
  return v.throws.flatMap((steps, use) => v.pieces[side].flatMap((piece, index) => {
    const path = pathOf(piece, steps), key = `${steps}/${piece.at === HOME ? 'home' : piece.at}`;
    // Stacked pieces move together, and waiting pieces are interchangeable.
    if (!path.length || seen.has(key)) return [];
    seen.add(key);
    return [{ piece: index, use, path }];
  }));
}

function turn(t: T, seat: number) {
  Object.assign(t.view, { throws: [], throwsLeft: 1, moves: [], last: null });
  t.ask('throw', seat);
}

/** Decides what the same seat does next, or passes the turn on. */
function proceed(t: T, seat: number) {
  const v = t.view;
  v.moves = [];
  if (v.throwsLeft) {
    t.ask('throw', seat);
    return;
  }
  v.moves = moves(t, seat);
  if (v.moves.length) t.ask('move', seat);
  // A fallen stick or a throw that cannot be used stays visible for a moment.
  else if (v.throws.length || v.last === 0) t.pause('passed', 1500);
  else turn(t, (seat + 1) % t.count);
}

export const yutnori: TableGame<YutView, object, object, typeof options> = {
  gameType: 'yutnori',
  counts: [2, 3, 4],
  options,
  setup(t) {
    const paired = !!t.options.teams;
    if (paired && t.count !== 4) throw new Error('팀전은 4명이 모여야 시작할 수 있어요.');
    const sides = t.seats.map(i => paired ? i % 2 : i);
    if (paired) t.state.teams = sides;
    t.state.view = {
      sides, throws: [], throwsLeft: 1, sticks: [], last: null, thrown: 0, moves: [],
      pieces: Array.from({ length: paired ? 2 : t.count }, () => Array.from({ length: Number(t.options.pieces) }, () => ({ at: HOME }))),
    };
    turn(t, 0);
  },
  act(t, seat, action) {
    const v = t.view, side = v.sides[seat];
    if (t.stage === 'throw' && action.type === 'throw') {
      const result = throwSticks(t);
      v.last = result;
      v.throwsLeft--;
      t.event('throw', { seat, steps: result });
      if (result !== 0) v.throws.push(result);
      if (result >= 4) v.throwsLeft++;
      proceed(t, seat);
      return;
    }
    if (t.stage !== 'move' || action.type !== 'move') throw new Error('지금은 할 수 없는 동작이에요.');
    const move = v.moves.find(m => m.piece === action.piece && m.use === action.use);
    if (!move) throw new Error('움직일 수 없는 말이에요.');
    const steps = v.throws[move.use], from = v.pieces[side][move.piece].at, to = move.path.at(-1)!;
    const behind = v.pieces[side][move.piece].trail ?? [];
    const trail = steps < 0 ? behind.slice(0, -1) : [...behind, ...(from === HOME ? [] : [from]), ...move.path.slice(0, -1)];
    v.pieces[side].forEach((piece, i) => {
      if (from === HOME ? i === move.piece : piece.at === from) Object.assign(piece, { at: to, trail });
    });
    v.throws.splice(move.use, 1);
    t.event('move', { seat, side, piece: move.piece, from, path: move.path });
    if (to !== DONE) {
      let caught = 0;
      v.pieces.forEach((pieces, other) => {
        if (other !== side) for (const piece of pieces) if (piece.at === to) {
          piece.at = HOME;
          delete piece.trail;
          caught++;
        }
      });
      if (caught) {
        t.event('catch', { seat, caught });
        // Yut and mo have already earned their extra throw.
        if (steps < 4) v.throwsLeft++;
      }
    } else {
      const home = v.pieces[side].filter(piece => piece.at === DONE).length;
      t.seats.forEach(i => { if (v.sides[i] === side) t.scores[i] = home; });
      if (home === v.pieces[side].length)
        return t.finish(t.seats.filter(i => v.sides[i] === side), '모든 말이 먼저 났어요.');
    }
    proceed(t, seat);
  },
  resume(t) {
    // The last throw decides whose turn just ended.
    const seat = t.state.log.findLast(e => e.kind === 'throw')!.seat!;
    turn(t, (seat + 1) % t.count);
  },
  auto(t) {
    if (t.stage === 'throw') return { type: 'throw' };
    const best = t.view.moves.reduce((a, b) => value(t, b) > value(t, a) ? b : a);
    return { type: 'move', piece: best.piece, use: best.use };
  },
};
function value(t: T, move: YutView['moves'][number]) {
  const to = move.path.at(-1)!, seat = t.pending[0], side = t.view.sides[seat];
  if (to === DONE) return 50;
  return (t.view.pieces.some((pieces, i) => i !== side && pieces.some(p => p.at === to)) ? 100 : 0) + move.path.length;
}
export const execute = createTableExecutor(yutnori);
