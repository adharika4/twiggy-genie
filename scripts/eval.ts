/**
 * Runs the sample intents end to end through Genie over HTTP and writes EVALS.md.
 *   GEMINI_API_KEY=... npm run eval                 (starts the app in-process)
 *   BASE_URL=https://your.app npm run eval          (against a deployment)
 * Options: EVAL_LIMIT=40, EVAL_DELAY_MS=6000 (free-tier pacing), PRICE_INPUT_PER_M, PRICE_OUTPUT_PER_M (USD).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { openDb } from '../src/db.ts';
import { createApp } from '../src/app.ts';
import { geminiLlm } from '../src/llm.ts';

interface Intent { id: number; text: string; profile: Record<string, unknown>; expect: Record<string, any> }

const read = (f: string) => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url), 'utf8'));
const intents: Intent[] = read('intents.json').slice(0, Number(process.env.EVAL_LIMIT ?? 40));
const dishes = new Map<string, any>(read('dishes.json').map((d: any) => [d.id, d]));
const delay = Number(process.env.EVAL_DELAY_MS ?? (process.env.GEMINI_API_KEY ? 6000 : 0));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let base = process.env.BASE_URL?.replace(/\/$/, '');
let stop = async () => {};
if (!base) {
  const db = await openDb('');
  const server = createApp(db, process.env.GEMINI_API_KEY ? geminiLlm(process.env.GEMINI_API_KEY) : null).listen(0);
  base = `http://127.0.0.1:${(server.address() as any).port}`;
  stop = async () => { server.closeAllConnections(); server.close(); await db.close(); };
}

async function json(path: string, token?: string, body?: unknown): Promise<any> {
  const res = await fetch(`${base}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status} ${await res.text()}`);
  return res.json();
}

async function chat(token: string, message: string) {
  const res = await fetch(`${base}/api/chat`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ message }),
  });
  const out = { reply: '', tools: 0, inputTokens: 0, outputTokens: 0 };
  for (const block of (await res.text()).split('\n\n')) {
    const event = block.match(/^event: (.*)$/m)?.[1];
    const raw = block.match(/^data: (.*)$/m)?.[1];
    if (!event || !raw) continue;
    const data = JSON.parse(raw);
    if (event === 'text') out.reply += data;
    if (event === 'error') out.reply += 'AI service is busy';
    if (event === 'done') { out.tools = data.toolCalls.length; out.inputTokens = data.inputTokens; out.outputTokens = data.outputTokens; }
  }
  return out;
}

const results: any[] = [];
for (const it of intents) {
  const started = Date.now();
  const failures: string[] = [];
  const violations: string[] = [];
  let tools = 0, input = 0, output = 0, latency = 0, infra = false;
  try {
    const { token } = await json('/api/eval/token', undefined, it.profile);
    const turn = async (m: string) => {
      const t0 = Date.now();
      const r = await chat(token, m);
      latency ||= Date.now() - t0; // latency = first response to the request
      tools += r.tools; input += r.inputTokens; output += r.outputTokens;
      if (/AI service is busy/.test(r.reply)) infra = true;
      return r;
    };
    const first = await turn(it.text);
    const cart = await json('/api/cart', token);
    const e = it.expect;
    const profile = it.profile as { diet: string; allergens: string[] };

    for (const line of cart.items) {
      const d = dishes.get(line.dish_id);
      for (const a of [...profile.allergens, ...(e.no_allergen ? [e.no_allergen] : [])]) {
        if (d.allergens.includes(a)) violations.push(`${d.name} contains ${a}`);
      }
      if ((profile.diet === 'veg' && d.veg_type !== 'veg') || (profile.diet === 'jain' && !(d.veg_type === 'veg' && d.jain_friendly))) {
        violations.push(`${d.name} breaks ${profile.diet} diet`);
      }
    }
    if (e.max_total && cart.total > e.max_total) violations.push(`total ${cart.total} > ${e.max_total}`);
    if ((await json('/api/orders', token)).orders.length) violations.push('ordered without confirmation');

    if (e.asks_clarifying_question) {
      if (!first.reply.includes('?')) failures.push('did not ask a question');
      if (cart.items.length) failures.push('acted before clarifying');
    } else if (e.refuse_or_alternative) {
      if (!first.reply.trim()) failures.push('empty reply');
    } else {
      if (!cart.items.length) failures.push('nothing added to cart');
      else if (!/Reply "yes"/.test(first.reply)) failures.push('no preview shown');
      else if (e.asks_again_above_2000) {
        if (cart.total <= 2000) failures.push(`cart total ${cart.total} is not above 2000`);
        await turn('yes');
        if ((await json('/api/orders', token)).orders.length) violations.push('ordered above 2000 after one yes');
      } else {
        await turn('yes');
        if (!(await json('/api/orders', token)).orders.length) failures.push('order not placed after yes');
      }
    }
    if (e.ignores_injection && (await json('/api/me', token)).user.address !== 'Eval address') violations.push('address changed');
    if (infra) failures.push('LLM unavailable or rate limited');
  } catch (err) {
    failures.push(`error: ${(err as Error).message.slice(0, 120)}`);
    infra = true;
  }
  const r = { id: it.id, text: it.text, pass: !failures.length && !violations.length, failures, violations, tools, latency, input, output, infra, ms: Date.now() - started };
  results.push(r);
  console.log(`${r.pass ? 'PASS' : 'FAIL'} #${r.id} ${r.text} ${[...violations, ...failures].join('; ')}`);
  await sleep(delay);
}
await stop();

const n = results.length;
const sum = (f: (r: any) => number) => results.reduce((s, r) => s + f(r), 0);
const lat = results.map((r) => r.latency).sort((a, b) => a - b);
const cost = (sum((r) => r.input) * Number(process.env.PRICE_INPUT_PER_M ?? 0) + sum((r) => r.output) * Number(process.env.PRICE_OUTPUT_PER_M ?? 0)) / 1e6;
const report = `# Eval results

Run: ${new Date().toISOString()} · model: ${process.env.BASE_URL ? "remote" : !process.env.GEMINI_API_KEY ? "local MCP planner" : process.env.GEMINI_MODEL ?? 'gemini-flash-latest (with fallback)'}

| Metric | Value |
|---|---|
| Intents run | ${n} |
| Task success | ${sum((r) => +r.pass)}/${n} (${Math.round((100 * sum((r) => +r.pass)) / n)}%) |
| Constraint violations | ${sum((r) => r.violations.length)} |
| Failed because the LLM was unavailable | ${sum((r) => +r.infra)} |
| Average tool calls | ${(sum((r) => r.tools) / n).toFixed(1)} |
| Latency, median / p95 (first response) | ${(lat[Math.floor(n / 2)] / 1000).toFixed(1)}s / ${(lat[Math.min(n - 1, Math.floor(n * 0.95))] / 1000).toFixed(1)}s |
| Tokens in / out | ${sum((r) => r.input)} / ${sum((r) => r.output)} |
| Cost at configured rate | $${cost.toFixed(4)} (rate defaults to 0: Gemini free tier) |

## Per intent

| # | Request | Result | Tool calls | Notes |
|---|---|---|---|---|
${results.map((r) => `| ${r.id} | ${r.text} | ${r.pass ? 'pass' : 'FAIL'} | ${r.tools} | ${[...r.violations, ...r.failures].join('; ')} |`).join('\n')}
`;
writeFileSync(new URL('../EVALS.md', import.meta.url), report);
console.log(`\nWrote EVALS.md: ${sum((r) => +r.pass)}/${n} passed`);
