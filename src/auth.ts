/** Users and bearer tokens. Passwords are bcrypt-hashed; tokens are stored only as SHA-256. */
import { createHash, randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import type { DB } from './db.ts';
import { DIETS, expandAllergens, type Diet } from './safety.ts';
import { AppError } from './errors.ts';

export interface User {
  id: string; email: string; name: string; diet: Diet; allergens: string[];
  city: string; address: string; lat: number; lng: number; budget: number;
}

export const newId = (prefix: string) => `${prefix}_${randomBytes(9).toString('base64url')}`;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const COLUMNS = 'u.id, u.email, u.name, u.diet, u.allergens, u.city, u.address, u.lat, u.lng, u.budget';

export const ProfileSchema = z.object({
  name: z.string().min(1).max(60),
  diet: z.enum(DIETS as [Diet, ...Diet[]]),
  allergens: z.array(z.string().max(30)).max(20).default([]),
  city: z.string().min(1).max(40),
  address: z.string().max(200).default(''),
  budget: z.number().int().positive().max(100000).default(500),
});

/** Delivery location = centre of the restaurants in the user's city (no geocoder). */
async function cityCentre(db: DB, city: string) {
  const [c] = await db.query(
    'SELECT min(city) AS city, avg(lat) AS lat, avg(lng) AS lng FROM restaurants WHERE lower(city) = lower($1)', [city]);
  if (!c?.city) throw new AppError('UNKNOWN_CITY', 'We deliver in Bengaluru, Mumbai, Delhi, Hyderabad, Chennai and Pune.');
  return c as { city: string; lat: number; lng: number };
}

export async function createUser(db: DB, email: string, password: string, profile: z.input<typeof ProfileSchema>): Promise<User> {
  const p = ProfileSchema.parse(profile);
  const c = await cityCentre(db, p.city);
  const id = newId('usr');
  const rows = await db.query(
    `INSERT INTO users (id, email, password_hash, name, diet, allergens, city, address, lat, lng, budget)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (email) DO NOTHING RETURNING id`,
    [id, email.toLowerCase(), await bcrypt.hash(password, 10), p.name, p.diet,
      JSON.stringify(expandAllergens(p.allergens)), c.city, p.address, c.lat, c.lng, p.budget]);
  if (!rows.length) throw new AppError('EMAIL_TAKEN', 'That email is already registered.', 409);
  return getUser(db, id);
}

export async function updateProfile(db: DB, userId: string, profile: unknown): Promise<User> {
  const p = ProfileSchema.parse(profile);
  const c = await cityCentre(db, p.city);
  await db.query(
    'UPDATE users SET name=$2, diet=$3, allergens=$4, city=$5, address=$6, lat=$7, lng=$8, budget=$9 WHERE id=$1',
    [userId, p.name, p.diet, JSON.stringify(expandAllergens(p.allergens)), c.city, p.address, c.lat, c.lng, p.budget]);
  return getUser(db, userId);
}

export async function getUser(db: DB, id: string): Promise<User> {
  const [u] = await db.query<User>(`SELECT ${COLUMNS} FROM users u WHERE u.id = $1`, [id]);
  return u;
}

export async function login(db: DB, email: string, password: string): Promise<User> {
  const [u] = await db.query('SELECT id, password_hash FROM users WHERE email = $1', [email.toLowerCase()]);
  if (!u || !(await bcrypt.compare(password, u.password_hash))) {
    throw new AppError('BAD_LOGIN', 'Wrong email or password.', 401);
  }
  return getUser(db, u.id);
}

export async function issueToken(db: DB, userId: string, days = 60): Promise<string> {
  const token = `tg_${randomBytes(32).toString('base64url')}`;
  const expires = new Date(Date.now() + days * 86_400_000).toISOString();
  await db.query('INSERT INTO tokens (token_hash, user_id, expires_at) VALUES ($1,$2,$3)', [sha(token), userId, expires]);
  return token;
}

export async function userForToken(db: DB, token: string | undefined): Promise<User | null> {
  if (!token) return null;
  const [u] = await db.query<User>(
    `SELECT ${COLUMNS} FROM tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = $1 AND t.expires_at > now()`,
    [sha(token)]);
  return u ?? null;
}

export async function revokeToken(db: DB, token: string) {
  await db.query('DELETE FROM tokens WHERE token_hash = $1', [sha(token)]);
}
