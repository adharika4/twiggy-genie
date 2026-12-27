/** Postgres. Uses DATABASE_URL if set, else SQLite. */
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { DatabaseSync } from 'node:sqlite';

export type Row = Record<string, any>;
export interface DB { query<T = Row>(sql: string, params?: unknown[]): Promise<T[]>; close(): Promise<void> }

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (
     id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, name TEXT NOT NULL,
     diet TEXT NOT NULL CHECK (diet IN ('veg','jain','eggetarian','nonveg')),
     allergens JSONB NOT NULL DEFAULT '[]', city TEXT NOT NULL, address TEXT NOT NULL DEFAULT '',
     lat DOUBLE PRECISION NOT NULL, lng DOUBLE PRECISION NOT NULL, budget INTEGER NOT NULL DEFAULT 500,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS tokens (
     token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires_at TIMESTAMPTZ NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS restaurants (
     id TEXT PRIMARY KEY, name TEXT NOT NULL, city TEXT NOT NULL, cuisine TEXT NOT NULL, description TEXT NOT NULL,
     lat DOUBLE PRECISION NOT NULL, lng DOUBLE PRECISION NOT NULL, rating REAL NOT NULL,
     open_hours TEXT NOT NULL, is_open BOOLEAN NOT NULL, price_band INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS dishes (
     id TEXT PRIMARY KEY, restaurant_id TEXT NOT NULL REFERENCES restaurants(id), name TEXT NOT NULL,
     veg_type TEXT NOT NULL, jain_friendly BOOLEAN NOT NULL, spice_level INTEGER NOT NULL,
     allergens JSONB NOT NULL, price INTEGER NOT NULL, prep_minutes INTEGER NOT NULL, rating REAL NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS dishes_restaurant ON dishes(restaurant_id)`,
  `CREATE TABLE IF NOT EXISTS cart_items (
     user_id TEXT NOT NULL REFERENCES users(id), dish_id TEXT NOT NULL REFERENCES dishes(id),
     quantity INTEGER NOT NULL CHECK (quantity > 0), PRIMARY KEY (user_id, dish_id))`,
  `CREATE TABLE IF NOT EXISTS confirmations (
     id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), cart_hash TEXT NOT NULL,
     total INTEGER NOT NULL, expires_at TIMESTAMPTZ NOT NULL, used_at TIMESTAMPTZ)`,
  `CREATE TABLE IF NOT EXISTS orders (
     id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), restaurant_id TEXT NOT NULL REFERENCES restaurants(id),
     confirmation_id TEXT UNIQUE NOT NULL REFERENCES confirmations(id), status TEXT NOT NULL,
     items JSONB NOT NULL, total INTEGER NOT NULL, address TEXT NOT NULL, eta_minutes INTEGER NOT NULL,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS chat_sessions (user_id TEXT PRIMARY KEY REFERENCES users(id), state JSONB NOT NULL)`,
];

const dataFile = (name: string) => JSON.parse(readFileSync(new URL(`../data/${name}`, import.meta.url), 'utf8'));

/** Bulk insert with numbered placeholders, idempotent. */
async function insert(db: DB, table: string, cols: string[], rows: unknown[][]) {
  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200);
    const values = chunk.map((r, n) => `(${r.map((_, c) => `$${n * cols.length + c + 1}`).join(',')})`).join(',');
    await db.query(`INSERT INTO ${table} (${cols.join(',')}) VALUES ${values} ON CONFLICT (id) DO NOTHING`, chunk.flat());
  }
}

async function seed(db: DB) {
  const [{ n }] = await db.query<{ n: string }>('SELECT count(*) AS n FROM dishes');
  if (Number(n) >= 3000) return;
  const r = ['id', 'name', 'city', 'cuisine', 'description', 'lat', 'lng', 'rating', 'open_hours', 'is_open', 'price_band'];
  await insert(db, 'restaurants', r, dataFile('restaurants.json').map((x: Row) => r.map((k) => x[k])));
  const d = ['id', 'restaurant_id', 'name', 'veg_type', 'jain_friendly', 'spice_level', 'allergens', 'price', 'prep_minutes', 'rating'];
  await insert(db, 'dishes', d, dataFile('dishes.json').map((x: Row) => d.map((k) => (k === 'allergens' ? JSON.stringify(x[k]) : x[k]))));
}

export async function openDb(url = process.env.DATABASE_URL): Promise<DB> {
  let db: DB;
  if (url) {
    const pool = new pg.Pool({ connectionString: url, max: 5 });
    pool.on('error', (e) => console.error('db pool error', e.message));
    db = { query: async (s, p) => (await pool.query(s, p as any[])).rows as any, close: () => pool.end() };
  } else {
    const lite = new DatabaseSync(process.env.SQLITE_PATH || ':memory:');
    lite.function('now', () => new Date().toISOString());
    db = {
      async query(sql, params = []) {
        const values: any[] = [];
        const statement = sql.replaceAll('DEFAULT now()', 'DEFAULT (now())')
          .replace(/\$(\d+)/g, (_, index) => {
            const value = params[Number(index)-1];
            values.push(typeof value === 'boolean' ? Number(value) : value);
            return '?';
          });
        const rows = lite.prepare(statement).all(...values) as Row[];
        for (const row of rows) {
          for (const key of ['allergens','items','state']) if (typeof row[key] === 'string') row[key] = JSON.parse(row[key]);
          for (const key of ['is_open','jain_friendly']) if (key in row) row[key] = Boolean(row[key]);
        }
        return rows as any;
      },
      async close() { lite.close(); }
    };
  }
  for (const statement of SCHEMA) await db.query(statement);
  await seed(db);
  return db;
}
