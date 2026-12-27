import test from 'node:test';
import assert from 'node:assert/strict';
import { start, scripted, callTool } from './helpers.ts';

async function say(base: string, token: string, message: string) {
  const res = await fetch(`${base}/api/chat`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ message }) });
  return res.text();
}

test('the model cannot order, and ordering waits for yes (twice above Rs 2000)', async () => {
  const turns = [] as any[];
  const app = await start(scripted(turns));
  const [d] = await app.db.query(`SELECT d.id FROM dishes d JOIN restaurants r ON r.id=d.restaurant_id WHERE r.city='Bengaluru' AND r.is_open AND d.price>=200 LIMIT 1`);
  turns.push(callTool('add_to_cart', { dish_id: d.id, quantity: 15 }), callTool('place_order', { confirmation_id: 'x' }), [{ text: 'Added.' }]);
  const token = await app.token({ city: 'Bengaluru' });
  const orders = async () => Number((await app.db.query('SELECT count(*) AS n FROM orders'))[0].n);

  const first = await say(app.base, token, '15 of those please');
  assert.match(first, /Order preview/);
  assert.match(first, /NOT_ALLOWED|Only the user can confirm|Reply/);
  assert.equal(await orders(), 0);
  assert.match(await say(app.base, token, 'yes'), /once more/);
  assert.equal(await orders(), 0);
  assert.match(await say(app.base, token, 'yes'), /Order placed/);
  assert.equal(await orders(), 1);
  await app.stop();
});

test('an allergen stated only in chat is enforced even if the model ignores it', async () => {
  const turns = [] as any[];
  const app = await start(scripted(turns));
  const [d] = await app.db.query(`SELECT d.id FROM dishes d JOIN restaurants r ON r.id=d.restaurant_id WHERE r.city='Bengaluru' AND r.is_open AND CAST(d.allergens AS TEXT) LIKE '%soy%' LIMIT 1`);
  turns.push(callTool('add_to_cart', { dish_id: d.id }), [{ text: 'ok' }]);
  const token = await app.token({ city: 'Bengaluru' });
  const out = await say(app.base, token, 'chinese food, I am allergic to soy');
  assert.match(out, /UNSAFE_DISH/);
  assert.doesNotMatch(out, /Order preview/);
  await app.stop();
});

test('provider failure before any tool call uses the menu without placing an order', async () => {
  const app = await start({ async generate() { throw new Error('timeout'); } });
  try {
    const token = await app.token({city:'Bengaluru',diet:'veg'});
    const result = await say(app.base, token, 'a spicy meal under 500');
    assert.match(result,/local menu search/);
    assert.match(result,/Order preview/);
    await say(app.base, token, 'my budget is under 10');
    assert.doesNotMatch(await say(app.base, token, 'yes'), /Order placed/);
  } finally { await app.stop(); }
});

test('Explore filters by profile and previews the exact selection without a model', async () => {
  const app = await start(scripted([]));
  try {
    const token = await app.token({ city:'Bengaluru', diet:'veg', allergens:['peanut'] });
    const headers = { authorization:'Bearer '+token, 'content-type':'application/json' };
    const read = async (path:string) => (await fetch(app.base+'/api/'+path,{headers})).json();
    const {restaurants} = await read('discover');
    for (const r of restaurants) {
      assert.equal(r.is_open,true);
      assert.equal(r.city,'Bengaluru');
      for (const d of r.matching_dishes) {
        assert.equal(d.veg_type,'veg');
        assert.ok(!d.allergens.includes('peanut'));
      }
    }
    const selection = restaurants[0].matching_dishes[0].dish_id;
    const res = await fetch(app.base+'/api/chat',{method:'POST',headers,body:JSON.stringify({selection,message:'Add this dish'})});
    assert.match(await res.text(),/Order preview/);
    assert.equal((await read('cart')).items[0].dish_id,selection);
    assert.equal((await read('orders')).orders.length,0);
  } finally { await app.stop(); }
});
