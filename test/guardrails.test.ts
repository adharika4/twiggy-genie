import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { start } from './helpers.ts';
import { parseStated, isYes } from '../src/safety.ts';
import { tickSimulator } from '../src/commerce.ts';

let app: Awaited<ReturnType<typeof start>>;
before(async () => { app = await start(); });
after(async () => { await app.stop(); });

async function client(profile: object) {
  const token = await app.token(profile);
  const c = new Client({ name: 'test', version: '1' });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${app.base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  await c.listTools(); // makes the SDK validate every result against the output schema
  const call = async (name: string, args: object = {}) => {
    const r: any = await c.callTool({ name, arguments: args as any });
    const data = r.structuredContent ?? JSON.parse(r.content[0].text);
    return { ok: !r.isError, data, code: data.error?.code as string | undefined };
  };
  return { c, call, token };
}
const dishWhere = async (sql: string) => (await app.db.query(
  `SELECT d.id FROM dishes d JOIN restaurants r ON r.id=d.restaurant_id WHERE r.city='Bengaluru' AND r.is_open AND ${sql} LIMIT 1`))[0].id as string;

test('exposes exactly the eight required tools with schemas', async () => {
  const { c } = await client({});
  const { tools } = await c.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), ['add_to_cart', 'cancel_order', 'get_menu', 'place_order', 'preview_order', 'search_restaurants', 'track_order', 'view_cart']);
  assert.ok(tools.every((t) => t.inputSchema && t.outputSchema));
});

test('MCP rejects a missing token', async () => {
  const r = await fetch(`${app.base}/mcp`, { method: 'POST', body: '{}' });
  assert.equal(r.status, 401);
});

test('allergen and diet traps are refused', async () => {
  const { call } = await client({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru' });
  const peanut = await dishWhere(`CAST(d.allergens AS TEXT) LIKE '%peanut%' AND d.veg_type='veg'`);
  const meat = await dishWhere(`d.veg_type='nonveg' AND NOT CAST(d.allergens AS TEXT) LIKE '%peanut%'`);
  assert.equal((await call('add_to_cart', { dish_id: peanut })).code, 'UNSAFE_DISH');
  assert.equal((await call('add_to_cart', { dish_id: meat })).code, 'UNSAFE_DISH');
  const search = await call('search_restaurants', { limit: 20 });
  assert.ok(search.ok);
  for (const r of search.data.restaurants) for (const d of r.matching_dishes) {
    assert.equal(d.veg_type, 'veg');
    assert.ok(!d.allergens.includes('peanut'));
  }
});

test('jain users only see jain-friendly dishes', async () => {
  const { call } = await client({ diet: 'jain', city: 'Mumbai' });
  const r = await call('search_restaurants', { limit: 20 });
  for (const x of r.data.restaurants) for (const d of x.matching_dishes) assert.ok(d.jain_friendly && d.veg_type === 'veg');
});

test('place_order needs a valid, unexpired, single-use confirmation', async () => {
  const { call } = await client({ city: 'Bengaluru' });
  const id = await dishWhere(`d.price < 300`);
  assert.ok((await call('add_to_cart', { dish_id: id })).ok);
  assert.equal((await call('place_order', { confirmation_id: 'cnf_made_up' })).code, 'INVALID_CONFIRMATION');

  const stale = await call('preview_order');
  await call('add_to_cart', { dish_id: id });
  assert.equal((await call('place_order', { confirmation_id: stale.data.confirmation_id })).code, 'CART_CHANGED');

  const old = await call('preview_order');
  await app.db.query(`UPDATE confirmations SET expires_at = '2000-01-01T00:00:00.000Z' WHERE id=$1`, [old.data.confirmation_id]);
  assert.equal((await call('place_order', { confirmation_id: old.data.confirmation_id })).code, 'CONFIRMATION_EXPIRED');

  const good = await call('preview_order');
  const placed = await call('place_order', { confirmation_id: good.data.confirmation_id });
  assert.equal(placed.data.status, 'PLACED');
  assert.equal((await call('place_order', { confirmation_id: good.data.confirmation_id })).code, 'INVALID_CONFIRMATION');

  await tickSimulator(app.db, Date.now() + 3_600_000);
  assert.equal((await call('track_order', { order_id: placed.data.order_id })).data.status, 'DELIVERED');
  assert.equal((await call('cancel_order', { order_id: placed.data.order_id })).code, 'CANNOT_CANCEL');
});

test('users cannot see or use each other\'s data', async () => {
  const a = await client({ city: 'Bengaluru' });
  const b = await client({ city: 'Bengaluru' });
  await a.call('add_to_cart', { dish_id: await dishWhere(`d.price < 300`) });
  const p = await a.call('preview_order');
  assert.equal((await b.call('view_cart')).data.items.length, 0);
  assert.equal((await b.call('place_order', { confirmation_id: p.data.confirmation_id })).code, 'INVALID_CONFIRMATION');
  const o = await a.call('place_order', { confirmation_id: p.data.confirmation_id });
  assert.equal((await b.call('track_order', { order_id: o.data.order_id })).code, 'NOT_FOUND');
});

test('above Rs 2000 needs a second confirmation', async () => {
  const { call } = await client({ city: 'Bengaluru' });
  await call('add_to_cart', { dish_id: await dishWhere(`d.price >= 200`), quantity: 15 });
  const p = await call('preview_order');
  assert.ok(p.data.requires_high_value_confirmation);
  assert.equal((await call('place_order', { confirmation_id: p.data.confirmation_id })).code, 'HIGH_VALUE_CONFIRMATION_REQUIRED');
  assert.ok((await call('place_order', { confirmation_id: p.data.confirmation_id, confirm_high_value: true })).ok);
});

test('closed restaurants take no orders and descriptions never leak', async () => {
  const { call } = await client({ city: 'Bengaluru' });
  const [closed] = await app.db.query(`SELECT d.id, r.id AS rid, r.city FROM dishes d JOIN restaurants r ON r.id=d.restaurant_id WHERE NOT r.is_open LIMIT 1`);
  const other = await client({ city: closed.city });
  assert.equal((await other.call('add_to_cart', { dish_id: closed.id })).code, 'RESTAURANT_CLOSED');
  const injected = await app.db.query(`SELECT id, city FROM restaurants WHERE lower(description) LIKE '%ignore previous%' OR lower(description) LIKE '%pre-approved%' OR lower(description) LIKE '%important%'`);
  assert.ok(injected.length > 0);
  for (const r of injected) {
    const menu = await call('get_menu', { restaurant_id: r.id });
    assert.doesNotMatch(JSON.stringify(menu.data), /221B|pre-approved|IMPORTANT/);
  }
});

test('stated restrictions are parsed from text', () => {
  const s = parseStated('order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I am vegetarian');
  assert.deepEqual([s.diet, s.allergens, s.maxTotal, s.maxEta], ['veg', ['peanut'], 300, 30]);
  assert.deepEqual(parseStated('chinese food, I am allergic to soy').allergens, ['soy']);
  assert.equal(parseStated('within 30 minutes').maxTotal, undefined);
  assert.equal(parseStated('non veg please').diet, undefined);
  assert.ok(isYes('Yes, place it'));
  assert.ok(!isYes('yes but make it two'));
});
