'use strict';

// Run with: node --test test/connection.test.js
// Uses the real hap-controller, with only its network calls replaced.
const test = require('node:test');
const assert = require('node:assert');
const { HttpClient } = require('hap-controller');
const { Fp2Client } = require('../lib/Fp2Client');

const OCCUPANCY = '00000086-0000-1000-8000-0026BB765291';
const OCCUPANCY_DETECTED = '00000071-0000-1000-8000-0026BB765291';
const accessories = [{
  aid: 1,
  services: [{ type: OCCUPANCY, iid: 10, characteristics: [{ type: OCCUPANCY_DETECTED, iid: 11, value: 1 }] }],
}];

function setup(t, { getAccessories, subscribe }) {
  const open = new Set();
  t.mock.method(HttpClient.prototype, 'getAccessories', async function get() {
    open.add(this);
    return getAccessories();
  });
  t.mock.method(HttpClient.prototype, 'subscribeCharacteristics', subscribe);
  t.mock.method(HttpClient.prototype, 'close', async function close() { open.delete(this); });
  const client = new Fp2Client({ id: 'AA', address: '127.0.0.1', port: 1, pairingData: {} });
  return { client, open };
}

test('closes the connection when subscribing fails', async (t) => {
  const cause = new Error('socket hang up');
  let used;
  const { client, open } = setup(t, {
    getAccessories: async () => ({ accessories }),
    async subscribe() { used = this; throw cause; },
  });
  for (let i = 0; i < 5; i++) {
    await assert.rejects(client.connect(), (err) => err.i18nKey === 'error.unreachable' && err.cause === cause);
  }
  assert.equal(open.size, 0);
  assert.equal(client.connected, false);
  assert.equal(used.listenerCount('event-disconnect'), 0);
});

test('closes the connection when reading the zones fails', async (t) => {
  const { client, open } = setup(t, {
    getAccessories: async () => { throw new Error('ECONNRESET'); },
    subscribe: async () => {},
  });
  await assert.rejects(client.connect(), (err) => err.i18nKey === 'error.unreachable');
  assert.equal(open.size, 0);
});

test('connects after a failed attempt, and still reports a lost connection', async (t) => {
  let fail = true;
  let used;
  const { client, open } = setup(t, {
    getAccessories: async () => ({ accessories }),
    async subscribe() { used = this; if (fail) throw new Error('timeout'); },
  });
  await assert.rejects(client.connect());
  fail = false;
  const state = await client.connect();
  assert.equal(state.zones[0].occupied, true);
  assert.equal(open.size, 1);

  let lost = 0;
  client.on('disconnect', () => { lost += 1; });
  used.emit('event-disconnect', []);
  assert.equal(lost, 1);
  await client.close();
  assert.equal(open.size, 0);
});
