import assert from 'node:assert/strict';
import { createTableExecutor, Table } from '@perabel-hub/game-core';

export function generator(seed) {
  let a = seed + 1;
  return max => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % max;
  };
}
export const names = count => Array.from({ length: count }, (_, i) => 'p' + i);
export function room(game, count = game.counts[0], gameOptions = {}) {
  const players = names(count);
  return { id: 'room', roomCode: 'ABCDEF', name: 'test', hostId: 'p0', maxPlayer: 16, chat: [], players,
    spectatorIds: ['watcher'], status: 'watting', readyPlayerIds: [], gameType: game.gameType, gameOptions };
}
/** A table whose clock and dice belong to the test. */
export function table(game, { count, options, seed = 1 } = {}) {
  let now = 1_000_000;
  const random = generator(seed);
  const execute = createTableExecutor(game, { random, clock: () => now });
  // Every reply crosses the wire as JSON, as it does in production.
  const request = (operation, actor, data) => JSON.parse(JSON.stringify(
    execute({ version: 1, gameType: game.gameType, operation, actor, data, room: api.room })));
  const api = {
    room: room(game, count, options), random, execute,
    get state() { return api.room.tableGame; },
    get view() { return api.state.view; },
    get hands() { return api.state.hands; },
    start() { api.room = request('start', 'p0'); return api; },
    send(seat, action) {
      const { id, step } = api.state;
      api.room = request('tableAction', 'p' + seat, { id, step, action });
      return api;
    },
    /** Lets the clock run until the table wants attention. */
    advance() { now = Math.max(now, api.state.wakeAt ?? now); api.room = request('advance', ''); return api; },
    settle() { while (api.state.phase === 'playing' && !api.state.turnIds.length) api.advance(); return api; },
    auto(seat) { return game.auto(new Table(structuredClone(api.state), random, now), seat); },
    /** Replaces parts of the state to set up a position. */
    edit(change) { const next = structuredClone(api.room); change(next.tableGame); api.room = next; return api; },
  };
  return api;
}
/** Plays to the end, choosing for a random pending seat each time. */
export function playOut(t, choose = () => undefined, check = () => {}, limit = 20_000) {
  t.start();
  let steps = 0;
  while (t.state.phase === 'playing') {
    assert.ok(steps++ < limit, 'the game does not end');
    check(t);
    if (!t.state.turnIds.length) { assert.ok(t.state.wakeAt, 'nobody can continue'); t.advance(); continue; }
    const id = t.state.turnIds[t.random(t.state.turnIds.length)], seat = t.state.players.indexOf(id);
    t.send(seat, choose(t, seat) ?? t.auto(seat));
  }
  assert.ok(t.state.winnerIds.length && t.state.result && t.state.finishedAt);
  assert.equal(t.state.wakeAt, undefined);
  return t;
}
/** Checks every game has to pass. */
export function contract(test, game, choose) {
  test('plays complete games with every number of players', () => {
    for (const count of game.counts) for (let seed = 0; seed < 6; seed++) playOut(table(game, { count, seed }), choose);
  });
  test('finishes with every option', () => {
    for (const [key, spec] of Object.entries(game.options)) for (const value of spec.values)
      playOut(table(game, { count: game.counts.at(-1), options: { [key]: value }, seed: 9 }), choose);
    assert.throws(() => table(game, { options: { [Object.keys(game.options)[0]]: 'nonsense' } }).start());
    assert.throws(() => table(game, { options: { turnSeconds: 3 } }).start());
  });
  test('the clock and absent players never stop a game', () => {
    const t = table(game, { count: game.counts.at(-1), options: { turnSeconds: 15 }, seed: 3 }).start();
    for (let i = 0; t.state.phase === 'playing'; i++) { assert.ok(i < 20_000); t.advance(); }
    const left = table(game, { count: game.counts.at(-1), options: { turnSeconds: 0 }, seed: 4 }).start();
    left.edit(state => { state.absent = [...state.players]; state.wakeAt = 1; });
    for (let i = 0; left.state.phase === 'playing'; i++) { assert.ok(i < 20_000); left.advance(); }
  });
  test('rejects outsiders, stale requests and unknown actions without touching the input', () => {
    const t = table(game, { seed: 5 }).start().settle();
    const before = structuredClone(t.room), seat = t.state.players.indexOf(t.state.turnIds[0]), action = t.auto(seat);
    const send = (actor, data) => t.execute({ version: 1, gameType: game.gameType, operation: 'tableAction', actor, data, room: t.room });
    const { id, step } = t.state;
    for (const [actor, data] of [['watcher', { id, step, action }], ['p' + seat, { id: 'old', step, action }],
      ['p' + seat, { id, step: step - 1, action }], ['p' + seat, { id, step, action: { type: 'nonsense' } }],
      ['p' + seat, { id, step }], ['p' + seat, undefined]]) assert.throws(() => send(actor, data));
    assert.throws(() => t.execute({ version: 1, gameType: game.gameType, operation: 'tableAction', actor: 'p' + seat,
      data: { id, step, action }, room: { ...t.room, disconnected: { p0: 1 } } }));
    send('p' + seat, { id, step, action });
    assert.deepEqual(t.room, before);
  });
}
