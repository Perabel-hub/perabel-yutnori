import assert from 'node:assert/strict';
import test from 'node:test';
import { yutnori } from '../dist/yutnori/yutnori.js';
import { back, DONE, HOME, walk } from '../dist/yutnori/path.js';
import { contract, table } from './table.mjs';

const choose = t => {
  const { moves } = t.view;
  if (t.state.stage === 'move') { const m = moves[t.random(moves.length)]; return { type: 'move', piece: m.piece, use: m.use }; }
};
// Pair play needs four people; the contract runs options with the largest table.
contract(test, yutnori, choose);

test('follows the outside, the shortcuts and the way home', () => {
  assert.deepEqual(walk(HOME, 5), [1, 2, 3, 4, 5]);
  assert.deepEqual(walk(4, 3), [5, 6, 7]);
  assert.deepEqual(walk(5, 5), [20, 21, 22, 23, 24]);
  assert.deepEqual(walk(5, 3), [20, 21, 22]);
  assert.deepEqual(walk(10, 5), [25, 26, 22, 27, 28]);
  assert.deepEqual(walk(22, 3), [27, 28, 0]);
  assert.deepEqual(walk(21, 3), [22, 23, 24]);
  assert.deepEqual(walk(26, 2), [22, 27]);
  assert.deepEqual(walk(24, 2), [15, 16]);
  assert.deepEqual(walk(18, 2), [19, 0]);
  assert.deepEqual(walk(18, 5), [19, 0, DONE]);
  assert.deepEqual(walk(0, 1), [DONE]);
});
test('steps back along the way a piece came', () => {
  assert.equal(back(1), 0);
  assert.equal(back(0, 19), 19);
  assert.equal(back(0, 28), 28);
  assert.equal(back(22, 26), 26);
  assert.equal(back(22, 21), 21);
  assert.equal(back(15, 24), 24);
  assert.equal(back(15, 14), 14);
  assert.equal(back(7), 6);
});
const ready = (throws, pieces, edit = () => {}) => table(yutnori).start().edit(s => {
  Object.assign(s.view, { throws, throwsLeft: 0, pieces, moves: throws.flatMap((n, use) => pieces[0].map((p, piece) => ({ piece, use, path: walk(p.at, n) }))) });
  s.stage = 'move'; s.log.push({ n: 99, kind: 'throw', seat: 0 }); edit(s);
});
const home = { at: HOME };
test('stacks move together and catching gives another throw', () => {
  const t = ready([2], [[{ at: 3 }, { at: 3 }, home, home], [{ at: 5 }, { at: 5 }, home, home]]).send(0, { type: 'move', piece: 0, use: 0 });
  assert.deepEqual(t.view.pieces[0].map(p => p.at), [5, 5, HOME, HOME]);
  assert.ok(t.view.pieces[1].every(p => p.at === HOME));
  assert.deepEqual([t.state.stage, t.state.turnIds[0]], ['throw', 'p0']);
});
test('catching with yut gives nothing extra', () => {
  const t = ready([4], [[{ at: 1 }, home, home, home], [{ at: 5 }, home, home, home]]).send(0, { type: 'move', piece: 0, use: 0 });
  assert.deepEqual(t.state.turnIds, ['p1']);
});
test('the side that brings every piece home wins', () => {
  const done = { at: DONE }, t = ready([5], [[{ at: 18 }, done, done, done], [home, home, home, home]]).send(0, { type: 'move', piece: 0, use: 0 });
  assert.deepEqual(t.state.winnerIds, ['p0']);
  assert.throws(() => table(yutnori, { count: 3, options: { teams: true } }).start());
});

test('several back-dos in a row retrace the way', () => {
  const step = (t, steps) => t.edit(s => {
    const { at, trail } = s.view.pieces[0][0];
    Object.assign(s.view, { throws: [steps], throwsLeft: 0, moves: [{ piece: 0, use: 0, path: steps > 0 ? walk(at, steps) : [back(at, trail?.at(-1))] }] });
    Object.assign(s, { stage: 'move', turnIds: ['p0'] });
  }).send(0, { type: 'move', piece: 0, use: 0 }).view.pieces[0][0].at;
  const visit = (at, ...steps) => { const t = ready([1], [[{ at }, home, home, home], [home, home, home, home]]); return steps.map(n => step(t, n)); };
  assert.deepEqual(visit(24, 2, -1, -1, -1), [16, 15, 24, 23]);
  assert.deepEqual(visit(10, 3, 1, -1, -1, -1), [22, 27, 22, 26, 25]);
  assert.deepEqual(visit(13, 3, -1, -1), [16, 15, 14]);
});
