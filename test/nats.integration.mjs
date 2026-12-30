import assert from 'node:assert/strict';
import test from 'node:test';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { once } from 'node:events';
import { connect, JSONCodec } from 'nats';
import { Table } from '@perabel-hub/game-core';

const type = JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).name.replace('@perabel/', '').replace('-server', '');
const game = (await import(`../dist/${type}/${type}.js`))[type];

test('independent replicas process NATS requests and survive a worker restart', { skip: !process.env.NATS_TEST_SERVERS, timeout: 30_000 }, async t => {
  const nc = await connect({ servers: process.env.NATS_TEST_SERVERS.split(','), token: process.env.NATS_TOKEN, waitOnFirstConnect: true, maxReconnectAttempts: 20, reconnectTimeWait: 100 });
  const codec = JSONCodec(), children = [], subject = `perabel.games.v1.${type}.command`;
  t.after(async () => { children.forEach(child => child.kill()); await nc.close(); });
  async function worker() {
    const child = spawn(process.execPath, ['dist/main.js'], {
      cwd: new URL('..', import.meta.url),
      env: { ...process.env, NATS_SERVERS: process.env.NATS_TEST_SERVERS, HEALTH_PORT: '0' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    children.push(child);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Worker startup timed out')), 10_000);
      let stderr = '';
      child.stderr.on('data', data => { stderr += data; });
      child.once('error', error => { clearTimeout(timer); reject(error); });
      child.once('exit', code => { clearTimeout(timer); reject(new Error('Worker exited ' + code + ': ' + stderr)); });
      child.stdout.on('data', data => {
        if (String(data).includes('Game worker ready:')) { clearTimeout(timer); resolve(); }
      });
    });
    return child;
  }
  async function command(room, operation, actor, data) {
    const response = await nc.request(subject, codec.encode({ version: 1, gameType: type, room, operation, actor, data }), { timeout: 5000 });
    return codec.decode(response.data);
  }
  const first = await worker();
  await worker();
  const players = Array.from({ length: game.counts[0] }, (_, i) => 'p' + i);
  const snapshot = { id: 'integration-room', roomCode: 'ABCDEF', name: 'test', hostId: 'p0', maxPlayer: 8,
    chat: [], players, spectatorIds: ['watcher'], status: 'watting', readyPlayerIds: [], gameType: type, gameOptions: {} };
  let reply = await command(snapshot, 'start', 'p0');
  assert.equal(reply.success, true, reply.message);
  const started = reply.room;
  const exited = once(first, 'exit'); first.kill(); await exited;
  const state = started.tableGame, actor = state.turnIds[0], seat = players.indexOf(actor);
  const action = game.auto(new Table(structuredClone(state), () => 0, Date.now()), seat);
  const data = { id: state.id, step: state.step, action };
  reply = await command(started, 'tableAction', actor, data);
  assert.equal(reply.success, true, reply.message);
  assert.notDeepEqual(reply.room, started);
  assert.equal((await command(started, 'tableAction', 'watcher', data)).success, false);
  assert.equal((await command(started, 'wrong-command', 'p0')).success, false);
  const malformed = await nc.request(subject, new TextEncoder().encode('{'), { timeout: 5000 });
  assert.equal(codec.decode(malformed.data).success, false);
  assert.equal((await command(started, 'advance', '')).success, true);
});
