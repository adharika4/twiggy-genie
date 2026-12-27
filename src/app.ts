import express, { type Request, type Response, type NextFunction } from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z, ZodError } from 'zod';
import { fileURLToPath } from 'node:url';
import type { DB } from './db.ts';
import * as auth from './auth.ts';
import * as shop from './commerce.ts';
import { buildMcpServer } from './mcp.ts';
import { loadState, resetChat, runTurn } from './genie.ts';
import type { Llm } from './llm.ts';
import { AppError } from './errors.ts';

const DAY = 86_400_000;
const bearer = (req: Request) => req.headers.authorization?.match(/^Bearer\s+(\S+)$/i)?.[1];
const cookie = (req: Request) => req.headers.cookie?.match(/(?:^|;\s*)tg_session=([^;]+)/)?.[1];

/** Small in-memory fixed-window limiter. */
function limit(max: number, windowMs: number) {
  const hits = new Map<string, { n: number; until: number }>();
  return (req: Request, _res: Response, next: NextFunction) => {
    const now = Date.now();
    const key = req.ip ?? '';
    const h = hits.get(key);
    if (!h || h.until < now) hits.set(key, { n: 1, until: now + windowMs });
    else if (++h.n > max) return next(new AppError('RATE_LIMITED', 'Too many requests. Try again shortly.', 429));
    if (hits.size > 5000) hits.clear();
    next();
  };
}

export function createApp(db: DB, llm: Llm | null) {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin' });
    next();
  });
  app.use(express.json({ limit: '64kb' }));
  app.use(express.static(fileURLToPath(new URL('../public', import.meta.url))));
  app.get('/healthz', (_req, res) => { res.json({ ok: true, genie: true, planner: llm ? "gemini" : "local" }); });

  // ---- MCP (Streamable HTTP, stateless, bearer token per user) ----
  app.all('/mcp', async (req, res) => {
    const user = await auth.userForToken(db, bearer(req));
    if (!user) {
      res.status(401).set('WWW-Authenticate', 'Bearer').json({ jsonrpc: '2.0', error: { code: -32001, message: 'Missing or invalid bearer token' }, id: null });
      return;
    }
    if (req.method !== 'POST') {
      res.status(405).set('Allow', 'POST').json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed' }, id: null });
      return;
    }
    const server = buildMcpServer(db, user.id);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => { void transport.close(); void server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });

  // ---- Auth ----
  const signIn = async (req: Request, res: Response, user: auth.User) => {
    const token = await auth.issueToken(db, user.id, 30);
    res.cookie('tg_session', token, { httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: 30 * DAY });
    res.json({ user });
  };
  const Credentials = z.object({ email: z.string().email().max(120), password: z.string().min(8).max(72) });

  app.post('/api/auth/signup', limit(20, 60_000), async (req, res) => {
    const { email, password } = Credentials.parse(req.body);
    await signIn(req, res, await auth.createUser(db, email, password, req.body));
  });
  app.post('/api/auth/login', limit(20, 60_000), async (req, res) => {
    const { email, password } = Credentials.parse(req.body);
    await signIn(req, res, await auth.login(db, email, password));
  });
  app.post('/api/auth/logout', async (req, res) => {
    const token = cookie(req);
    if (token) await auth.revokeToken(db, token);
    res.clearCookie('tg_session').json({ ok: true });
  });

  /** Test hook required by the brief: a fresh user with the given profile. */
  app.post('/api/eval/token', limit(120, 60_000), async (req, res) => {
    const p = z.object({
      diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).default('nonveg'),
      allergens: z.array(z.string()).default([]),
      city: z.string().default('Bengaluru'),
      budget: z.number().positive().default(500),
    }).parse(req.body ?? {});
    const user = await auth.createUser(db, `${auth.newId('eval')}@eval.invalid`, auth.newId('pw'),
      { ...p, budget: Math.round(p.budget), name: 'Eval user', address: 'Eval address' });
    res.json({ token: await auth.issueToken(db, user.id) });
  });

  // ---- Commerce API (cookie for the web app, or bearer token) ----
  const api = express.Router();
  api.use(async (req, res, next) => {
    const user = await auth.userForToken(db, bearer(req) ?? cookie(req));
    if (!user) throw new AppError('UNAUTHORIZED', 'Please log in.', 401);
    res.locals.user = user;
    next();
  });
  const me = (res: Response) => res.locals.user as auth.User;
  const num = z.coerce.number().optional();
  const SearchQuery = z.object({
    query: z.string().optional(), cuisine: z.string().optional(), veg_only: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
    max_price: num, min_rating: num, max_eta_minutes: num, min_spice: num, max_spice: num, limit: num,
  });

  api.get('/me', (_req, res) => { res.json({ user: me(res) }); });
  api.put('/me', async (req, res) => { res.json({ user: await auth.updateProfile(db, me(res).id, req.body) }); });
  api.post('/me/mcp-token', async (_req, res) => { res.json({ token: await auth.issueToken(db, me(res).id) }); });
  api.get('/discover', async (_req, res) => {
    res.json(await shop.searchRestaurants(db, me(res), {limit: 20}, 25));
  });
  api.get('/restaurants', async (req, res) => { res.json(await shop.searchRestaurants(db, me(res), SearchQuery.parse(req.query))); });
  api.get('/restaurants/:id/menu', async (req, res) => { res.json(await shop.getMenu(db, me(res), String(req.params.id))); });
  api.get('/cart', async (_req, res) => { res.json(await shop.viewCart(db, me(res))); });
  api.post('/cart/items', async (req, res) => {
    const body = z.object({ dish_id: z.string(), quantity: z.number().int().optional(), mode: z.enum(['add', 'set']).optional(), replace_cart: z.boolean().optional() }).parse(req.body);
    res.json(await shop.addToCart(db, me(res), body));
  });
  api.post('/orders/preview', async (_req, res) => { res.json(await shop.previewOrder(db, me(res))); });
  api.post('/orders', async (req, res) => {
    const body = z.object({ confirmation_id: z.string(), confirm_high_value: z.boolean().optional() }).parse(req.body);
    res.json(await shop.placeOrder(db, me(res), body));
  });
  api.get('/orders', async (_req, res) => { res.json({ orders: await shop.listOrders(db, me(res).id) }); });
  api.get('/orders/:id', async (req, res) => { res.json(await shop.trackOrder(db, me(res), String(req.params.id))); });
  api.post('/orders/:id/cancel', async (req, res) => { res.json(await shop.cancelOrder(db, me(res), String(req.params.id))); });

  const sse = (res: Response) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' });
    return (event: string, data: unknown) => { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
  };

  // ---- Genie ----
  const busy = new Set<string>(); // one turn at a time per user, so a double "yes" cannot race
  api.post('/chat', limit(60, 60_000), async (req, res) => {
    const { message, selection } = z.object({ selection: z.string().max(64).optional(), message: z.string().trim().min(1).max(1000) }).parse(req.body);
    const user = me(res);
    if (busy.has(user.id)) throw new AppError('BUSY', 'Still working on your last message.', 429);
    busy.add(user.id);
    const emit = sse(res);
    try {
      await runTurn(db, llm, user, message, emit, selection);
    } catch (e) {
      console.error(e);
      emit('error', { message: 'Something went wrong. Please try again.' });
    } finally {
      busy.delete(user.id);
      res.end();
    }
  });
  api.get('/chat', async (_req, res) => {
    const state = await loadState(db, me(res).id);
    const messages = state.history.flatMap((c) => {
      const text = c.parts.filter((p) => p.text && !p.thought).map((p) => p.text).join('');
      return text ? [{ role: c.role, text }] : [];
    });
    res.json({ messages, pending: state.pending ?? null });
  });
  api.delete('/chat', async (_req, res) => { await resetChat(db, me(res).id); res.json({ ok: true }); });

  // ---- Live order tracking ----
  api.get('/events', (req, res) => {
    const userId = me(res).id;
    const emit = sse(res);
    const onOrder = (id: string, order: unknown) => { if (id === userId) emit('order', order); };
    shop.orderEvents.on('order', onOrder);
    const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
    req.on('close', () => { clearInterval(ping); shop.orderEvents.off('order', onOrder); });
  });

  app.use('/api', api);
  app.use((err: any, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(err);
    if (err instanceof AppError) return void res.status(err.status).json({ error: { code: err.code, message: err.message } });
    if (err instanceof ZodError) return void res.status(400).json({ error: { code: 'BAD_REQUEST', message: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') } });
    if (err?.type === 'entity.parse.failed') return void res.status(400).json({ error: { code: 'BAD_REQUEST', message: 'Invalid JSON.' } });
    console.error(err);
    res.status(500).json({ error: { code: 'INTERNAL', message: 'Something went wrong.' } });
  });
  return app;
}
