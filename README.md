# Twiggy Genie

Order food from any AI assistant over MCP, or from Twiggy's own chat agent. Built for India AI Open, Round 2 (AI Engineer · Build).

One Node/TypeScript service: Commerce API, remote MCP server (`/mcp`), and the Genie web app. See [ARCHITECTURE.md](ARCHITECTURE.md).

## Run locally with Node 24

```bash
npm ci
cp .env.example .env            # optional Gemini and Postgres settings
node --env-file=.env --import tsx src/server.ts
```
Open http://localhost:3000. Without `DATABASE_URL` SQLite is used and seeded on start.

## Test logins

Sign up in the app (any email, 8+ character password) and pick a diet, allergens, city and budget. It takes a few seconds, and it is better than a shared account.

## Get an MCP test token

```bash
curl -X POST $APP_URL/api/eval/token -H 'content-type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```
Returns `{"token":"tg_..."}`. A signed-in user can also create one from **Profile → Create my MCP token**.

## Connect an MCP client

MCP Inspector: `npx @modelcontextprotocol/inspector`, transport **Streamable HTTP**, URL `$APP_URL/mcp`, header `Authorization: Bearer <token>`.

Cursor (`~/.cursor/mcp.json`):
```json
{ "mcpServers": { "twiggy": { "url": "APP_URL/mcp", "headers": { "Authorization": "Bearer TOKEN" } } } }
```
Claude Desktop (through `mcp-remote`):
```json
{ "mcpServers": { "twiggy": { "command": "npx", "args": ["-y", "mcp-remote", "APP_URL/mcp", "--header", "Authorization: Bearer TOKEN"] } } }
```

## Feature status

| Item | Status |
|---|---|
| M1 Auth and profile | Done |
| M2 Commerce API, ETA, simulator, closed restaurants | Done |
| M3 MCP server, 8 tools, typed input and output | Done |
| M4 Genie agent, multi-turn, clarify, confirm | Done |
| M5 Guardrails in code | Done |
| M6 Eval script | Done. Results in [EVALS.md](EVALS.md) for the local planner |
| G1 Streaming and tool trace | Done |
| G2 Preference memory | Basic: the last 5 orders are given to the agent |
| G3 Live order tracking (SSE) | Done |
| Bonus: voice in and out, Hinglish, time-of-day context | Voice uses the browser's Web Speech API (Chrome, Edge, Safari). Hinglish depends on the LLM |
| Group ordering | Not built |

## API

`POST /api/auth/signup|login|logout`, `GET|PUT /api/me`, `GET /api/restaurants`, `GET /api/restaurants/:id/menu`, `GET /api/cart`, `POST /api/cart/items`, `POST /api/orders/preview`, `POST /api/orders`, `GET /api/orders[/:id]`, `POST /api/orders/:id/cancel`, `GET|POST|DELETE /api/chat`, `GET /api/events`, `POST /api/eval/token`.

## Tests and evals

```bash
npm test          # guardrails, MCP contract, agent confirmation flow (no API key needed)
npm run eval      # local by default; writes EVALS.md
```
Or run the **eval** workflow in GitHub Actions (repository secret `GEMINI_API_KEY`).

## Deploy (Render + Neon)

New → Blueprint → select this repo, then set `DATABASE_URL` and `GEMINI_API_KEY`. The free instance sleeps when idle, so the first request after a pause is slow.

## Known limits

- "Closed" means `is_open: false`. `open_hours` is not enforced, so ordering works at any hour of testing.
- Delivery location is the centre of the user's city (no geocoder). Travel is straight line at 3 minutes per km.
- An external MCP client's model could call `place_order` right after `preview_order`. The server enforces a valid confirmation id, not that a human saw it. Genie does enforce the human "yes".

## AI usage log

- Claude (Claude Code): generated the application code, tests, UI and documentation from the problem statement and dataset, in a session on 27 Dec 2026.
- Gemini API: optional runtime planner.
- Codex reviewed the uploaded code, added the local planner, fixed same-restaurant cart replacement and ran tests and evaluations.

## Keyless deployment and evaluation

Without a Gemini key, Genie uses a rule-based MCP planner. Try “something spicy under 900”, “make it two”, “something less spicy”, then “yes”. It handles a limited vocabulary and single-item edits. Gemini adds open-ended language support and order-history context. Without DATABASE_URL the demo uses volatile SQLite. Accounts, tokens and orders disappear on restart or free-tier spin-down. Use a test address.

Local run across all 40 supplied cases yielded 35/40 successes, zero measured constraint violations, 3.2 average traced tool calls, under 0.05 s median and 0.2 s p95 first-turn latency and $0 model cost. See EVALS.md for misses. The evaluator checks cart and confirmation outcomes and selected safety constraints, not every semantic preference. Some requests have no local match, including paneer biryani in Pune and Spice House 7. Genie asks for an alternative instead of silently substituting.
