/** Twiggy Commerce: search, menus, cart, preview/place, order lifecycle. */
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { DB, Row } from './db.ts';
import { newId, type User } from './auth.ts';
import { AppError } from './errors.ts';
import { constraintsFor, violation, HIGH_VALUE_LIMIT, type Diet } from './safety.ts';

export const CONFIRMATION_TTL_MS = 5 * 60_000;
export const STATUSES = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'] as const;
const STEP_SECONDS = Number(process.env.SIM_STEP_SECONDS ?? 30);
/** Emits ('order', userId, order) whenever the simulator or a user changes an order. */
export const orderEvents = new EventEmitter();
orderEvents.setMaxListeners(0);

export interface Extra { diet?: Diet; exclude_allergens?: string[]; max_total?: number }

/** Straight-line distance at about 20 km/h in city traffic (3 minutes per km). */
export function travelMinutes(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return Math.ceil(2 * 6371 * Math.asin(Math.sqrt(h)) * 3);
}

export interface SearchArgs extends Extra {
  query?: string; cuisine?: string; veg_only?: boolean; max_price?: number; min_rating?: number;
  max_eta_minutes?: number; min_spice?: number; max_spice?: number; limit?: number;
}

const dishView = (d: Row) => ({
  dish_id: d.id as string, name: d.name as string, price: d.price as number, veg_type: d.veg_type as string,
  jain_friendly: d.jain_friendly as boolean, spice_level: d.spice_level as number,
  allergens: d.allergens as string[], prep_minutes: d.prep_minutes as number, rating: Number(Number(d.rating).toFixed(1)),
});

/** Restaurant descriptions are deliberately never returned: they are untrusted free text. */
const restaurantView = (r: Row, user: User) => ({
  restaurant_id: r.id as string, name: r.name as string, city: r.city as string, cuisine: r.cuisine as string,
  rating: Number(Number(r.rating).toFixed(1)), is_open: r.is_open as boolean, price_band: r.price_band as number,
  travel_minutes: travelMinutes(r as any, user),
});

export async function searchRestaurants(db: DB, user: User, a: SearchArgs = {}, perVenue = 4) {
  const c = constraintsFor(user, a);
  if (a.veg_only) c.diets.push('veg');
  const rows = await db.query(
    `SELECT d.*, r.name AS r_name, r.city, r.cuisine, r.lat, r.lng, r.rating AS r_rating, r.price_band, r.is_open
     FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE r.city = $1 AND r.is_open`, [user.city]);
  const words = (a.query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const found = new Map<string, { info: ReturnType<typeof restaurantView>; dishes: Row[] }>();
  for (const d of rows) {
    if (violation(d as any, c)) continue;
    if (a.cuisine && !d.cuisine.toLowerCase().includes(a.cuisine.toLowerCase())) continue;
    if (a.min_rating && d.r_rating < a.min_rating - 1e-6) continue;
    if (a.max_price && d.price > a.max_price) continue;
    if (a.min_spice && d.spice_level < a.min_spice) continue;
    if (a.max_spice && d.spice_level > a.max_spice) continue;
    if (!words.every((w) => `${d.name} ${d.r_name} ${d.cuisine}`.toLowerCase().includes(w))) continue;
    const info = found.get(d.restaurant_id)?.info ?? restaurantView(
      { id: d.restaurant_id, name: d.r_name, city: d.city, cuisine: d.cuisine, rating: d.r_rating, is_open: d.is_open, price_band: d.price_band, lat: d.lat, lng: d.lng }, user);
    if (a.max_eta_minutes && d.prep_minutes + info.travel_minutes > a.max_eta_minutes) continue;
    const entry = found.get(d.restaurant_id) ?? { info, dishes: [] };
    entry.dishes.push(d);
    found.set(d.restaurant_id, entry);
  }
  const restaurants = [...found.values()]
    .sort((x, y) => y.info.rating - x.info.rating || x.info.travel_minutes - y.info.travel_minutes)
    .slice(0, a.limit ?? 5)
    .map(({ info, dishes }) => {
      const top = dishes.sort((x, y) => y.rating - x.rating || x.price - y.price).slice(0, perVenue);
      return {
        ...info,
        matching_dishes: top.map((d) => ({ ...dishView(d), eta_minutes: d.prep_minutes + info.travel_minutes })),
      };
    });
  return { restaurants, total_matches: found.size };
}

export async function getMenu(db: DB, user: User, restaurantId: string, extra: Extra = {}) {
  const [r] = await db.query('SELECT * FROM restaurants WHERE id = $1', [restaurantId]);
  if (!r) throw new AppError('NOT_FOUND', 'No such restaurant.', 404);
  const all = await db.query('SELECT * FROM dishes WHERE restaurant_id = $1 ORDER BY id', [restaurantId]);
  const c = constraintsFor(user, extra);
  const safe = all.filter((d) => !violation(d as any, c));
  return { restaurant: restaurantView(r, user), dishes: safe.map(dishView), hidden_unsafe_dishes: all.length - safe.length };
}

async function cartRows(db: DB, userId: string) {
  return db.query(
    `SELECT c.quantity, d.*, r.name AS r_name, r.is_open, r.city, r.lat, r.lng
     FROM cart_items c JOIN dishes d ON d.id = c.dish_id JOIN restaurants r ON r.id = d.restaurant_id
     WHERE c.user_id = $1 ORDER BY d.id`, [userId]);
}

export async function viewCart(db: DB, user: User) {
  const rows = await cartRows(db, user.id);
  const items = rows.map((d) => ({
    dish_id: d.id as string, name: d.name as string, price: d.price as number, quantity: d.quantity as number,
    line_total: d.price * d.quantity,
  }));
  return {
    restaurant_id: (rows[0]?.restaurant_id ?? null) as string | null,
    restaurant_name: (rows[0]?.r_name ?? null) as string | null,
    items,
    total: items.reduce((s, i) => s + i.line_total, 0),
    eta_minutes: rows.length ? Math.max(...rows.map((d) => d.prep_minutes)) + travelMinutes(rows[0] as any, user) : null,
  };
}

export interface AddArgs extends Extra { dish_id: string; quantity?: number; mode?: 'add' | 'set'; replace_cart?: boolean }

export async function addToCart(db: DB, user: User, a: AddArgs) {
  const quantity = a.quantity ?? 1;
  const mode = a.mode ?? 'add';
  if (!Number.isInteger(quantity) || quantity < 0 || quantity > 50 || (mode === 'add' && quantity === 0)) {
    throw new AppError('BAD_QUANTITY', 'Quantity must be 1 to 50 (0 with mode "set" removes the item).');
  }
  const [d] = await db.query(
    'SELECT d.*, r.is_open, r.city, r.name AS r_name FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE d.id = $1', [a.dish_id]);
  if (!d) throw new AppError('NOT_FOUND', 'No such dish.', 404);
  if (mode === 'set' && quantity === 0) {
    await db.query('DELETE FROM cart_items WHERE user_id = $1 AND dish_id = $2', [user.id, a.dish_id]);
    return viewCart(db, user);
  }
  const why = violation(d as any, constraintsFor(user, a));
  if (why) throw new AppError('UNSAFE_DISH', `Not added: ${d.name} is ${why.startsWith('not') ? why : `unsafe, it ${why}`}.`);
  if (!d.is_open) throw new AppError('RESTAURANT_CLOSED', `${d.r_name} is closed and cannot take orders.`);
  if (d.city !== user.city) throw new AppError('OUT_OF_AREA', `${d.r_name} is in ${d.city}; you are in ${user.city}.`);

  const current = await cartRows(db, user.id);
  const otherRestaurant = current.length > 0 && current[0].restaurant_id !== d.restaurant_id;
  if (otherRestaurant && !a.replace_cart) {
    throw new AppError('DIFFERENT_RESTAURANT', `Your cart has items from ${current[0].r_name}. Pass replace_cart=true to start a new cart.`);
  }
  const kept = a.replace_cart ? [] : current;
  const existing = kept.find((i) => i.id === d.id)?.quantity ?? 0;
  const next = mode === 'set' ? quantity : existing + quantity;
  if (next > 50) throw new AppError('BAD_QUANTITY', 'At most 50 of one dish.');
  if (a.max_total) {
    const total = kept.filter((i) => i.id !== d.id).reduce((s, i) => s + i.price * i.quantity, 0) + d.price * next;
    if (total > a.max_total) throw new AppError('OVER_BUDGET', `Not added: the cart would be ₹${total}, over your limit of ₹${a.max_total}.`);
  }
  if (a.replace_cart) await db.query('DELETE FROM cart_items WHERE user_id = $1', [user.id]);
  await db.query(
    `INSERT INTO cart_items (user_id, dish_id, quantity) VALUES ($1,$2,$3)
     ON CONFLICT (user_id, dish_id) DO UPDATE SET quantity = EXCLUDED.quantity`, [user.id, d.id, next]);
  return viewCart(db, user);
}

/** Re-validates the whole cart. Profile, menu or address may have changed since items were added. */
async function checkCart(db: DB, user: User, extra: Extra) {
  const rows = await cartRows(db, user.id);
  if (!rows.length) throw new AppError('EMPTY_CART', 'Your cart is empty.');
  const c = constraintsFor(user, extra);
  for (const d of rows) {
    const why = violation(d as any, c);
    if (why) throw new AppError('UNSAFE_DISH', `${d.name}: ${why}. Remove it before ordering.`);
    if (!d.is_open) throw new AppError('RESTAURANT_CLOSED', `${d.r_name} is closed.`);
    if (d.city !== user.city) throw new AppError('OUT_OF_AREA', `${d.r_name} does not deliver to ${user.city}.`);
  }
  const cart = await viewCart(db, user);
  if (extra.max_total && cart.total > extra.max_total) {
    throw new AppError('OVER_BUDGET', `Cart total ₹${cart.total} is over your limit of ₹${extra.max_total}.`);
  }
  return cart;
}

/** Fingerprint of exactly what the user was shown. */
const cartHash = (user: User, cart: Awaited<ReturnType<typeof viewCart>>) =>
  createHash('sha256').update(JSON.stringify([cart.items, user.city, user.address])).digest('hex');

export async function previewOrder(db: DB, user: User, extra: Extra = {}) {
  const cart = await checkCart(db, user, extra);
  const id = newId('cnf');
  const expires = new Date(Date.now() + CONFIRMATION_TTL_MS).toISOString();
  await db.query('INSERT INTO confirmations (id, user_id, cart_hash, total, expires_at) VALUES ($1,$2,$3,$4,$5)',
    [id, user.id, cartHash(user, cart), cart.total, expires]);
  const warnings: string[] = [];
  if (cart.total > HIGH_VALUE_LIMIT) warnings.push(`Total is above ₹${HIGH_VALUE_LIMIT}. Ask the user to confirm again, then call place_order with confirm_high_value=true.`);
  if (cart.total > user.budget) warnings.push(`Total is above your default budget of ₹${user.budget}.`);
  return {
    confirmation_id: id, expires_at: expires, ...cart,
    delivery_address: user.address || `${user.city} (no street address saved)`,
    requires_high_value_confirmation: cart.total > HIGH_VALUE_LIMIT, warnings,
    next_step: 'Show this preview to the user and call place_order only after they say yes.',
  };
}

const orderView = (o: Row) => ({
  order_id: o.id as string, status: o.status as string, restaurant_id: o.restaurant_id as string,
  items: o.items as Row[], total: o.total as number, eta_minutes: o.eta_minutes as number,
  delivery_address: o.address as string, placed_at: new Date(o.created_at).toISOString(),
});

export async function placeOrder(db: DB, user: User, a: { confirmation_id: string; confirm_high_value?: boolean }) {
  const [conf] = await db.query('SELECT * FROM confirmations WHERE id = $1 AND user_id = $2', [a.confirmation_id ?? '', user.id]);
  if (!conf) throw new AppError('INVALID_CONFIRMATION', 'Unknown confirmation id. Call preview_order first.');
  if (conf.used_at) throw new AppError('INVALID_CONFIRMATION', 'This confirmation id was already used.');
  if (new Date(conf.expires_at).getTime() < Date.now()) {
    throw new AppError('CONFIRMATION_EXPIRED', 'The confirmation expired. Call preview_order again.');
  }
  const cart = await checkCart(db, user, {});
  if (cartHash(user, cart) !== conf.cart_hash) {
    throw new AppError('CART_CHANGED', 'The cart or address changed after the preview. Call preview_order again.');
  }
  if (cart.total > HIGH_VALUE_LIMIT && !a.confirm_high_value) {
    throw new AppError('HIGH_VALUE_CONFIRMATION_REQUIRED', `₹${cart.total} is above ₹${HIGH_VALUE_LIMIT}. Ask the user again, then pass confirm_high_value=true.`);
  }
  // Single atomic claim: two concurrent calls cannot both use one confirmation.
  const claimed = await db.query(
    'UPDATE confirmations SET used_at = now() WHERE id = $1 AND used_at IS NULL AND expires_at > now() RETURNING id', [conf.id]);
  if (!claimed.length) throw new AppError('INVALID_CONFIRMATION', 'This confirmation id is no longer valid.');
  const [order] = await db.query(
    `INSERT INTO orders (id, user_id, restaurant_id, confirmation_id, status, items, total, address, eta_minutes)
     VALUES ($1,$2,$3,$4,'PLACED',$5,$6,$7,$8) RETURNING *`,
    [newId('ord'), user.id, cart.restaurant_id, conf.id, JSON.stringify(cart.items), cart.total,
      user.address || user.city, cart.eta_minutes]);
  await db.query('DELETE FROM cart_items WHERE user_id = $1', [user.id]);
  orderEvents.emit('order', user.id, orderView(order));
  return orderView(order);
}

export async function trackOrder(db: DB, user: User, orderId?: string) {
  const [o] = orderId
    ? await db.query('SELECT * FROM orders WHERE id = $1 AND user_id = $2', [orderId, user.id])
    : await db.query('SELECT * FROM orders WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1', [user.id]);
  if (!o) throw new AppError('NOT_FOUND', 'No such order.', 404);
  return orderView(o);
}

export async function listOrders(db: DB, userId: string) {
  const rows = await db.query(
    `SELECT o.*, r.name AS r_name FROM orders o JOIN restaurants r ON r.id = o.restaurant_id
     WHERE o.user_id = $1 ORDER BY o.created_at DESC LIMIT 10`, [userId]);
  return rows.map((o) => ({ ...orderView(o), restaurant_name: o.r_name as string }));
}

export async function cancelOrder(db: DB, user: User, orderId: string) {
  const [o] = await db.query(
    `UPDATE orders SET status = 'CANCELLED' WHERE id = $1 AND user_id = $2 AND status IN ('PLACED','ACCEPTED') RETURNING *`,
    [orderId, user.id]);
  if (!o) {
    const current = await trackOrder(db, user, orderId);
    throw new AppError('CANNOT_CANCEL', `Order is ${current.status}; it can only be cancelled while PLACED or ACCEPTED.`);
  }
  orderEvents.emit('order', user.id, orderView(o));
  return orderView(o);
}

/** Status is derived from elapsed time, so it catches up correctly after a server restart. */
export async function tickSimulator(db: DB, now = Date.now()) {
  const open = await db.query(`SELECT * FROM orders WHERE status NOT IN ('DELIVERED','CANCELLED')`);
  for (const o of open) {
    const step = Math.min(STATUSES.length - 1, Math.floor((now - new Date(o.created_at).getTime()) / (STEP_SECONDS * 1000)));
    if (step <= STATUSES.indexOf(o.status)) continue;
    const [updated] = await db.query('UPDATE orders SET status = $2 WHERE id = $1 AND status = $3 RETURNING *',
      [o.id, STATUSES[step], o.status]);
    if (updated) orderEvents.emit('order', o.user_id, orderView(updated));
  }
}
