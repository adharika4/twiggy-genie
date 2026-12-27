# Architecture

```mermaid
flowchart LR
  Browser[Genie web app] -- "REST + SSE (session cookie)" --> App
  Client[Claude / Cursor / Inspector] -- "Streamable HTTP + bearer" --> MCP
  subgraph Service[One Node service]
    App[Express API] --> Genie[Genie agent]
    Genie -- "MCP, in-memory transport" --> MCP[MCP server, 8 tools]
    App --> Commerce
    MCP --> Commerce[Commerce + guardrails]
    Sim[Order simulator] --> Commerce
  end
  Genie <--> LLM[Gemini API]
  Commerce --> DB[(SQLite or Postgres)]
```

| File | Role |
|---|---|
| `src/safety.ts` | Diet and allergen rules, parsing of stated limits, what counts as "yes" |
| `src/commerce.ts` | Search, cart, preview/place, lifecycle, simulator |
| `src/mcp.ts` | Tool schemas and error mapping |
| `src/genie.ts` | Agent loop and confirmation gate |
| `src/auth.ts`, `src/app.ts`, `src/db.ts` | Users and tokens, HTTP, schema and seed |

## Data model

`users` (profile, bcrypt hash) · `tokens` (SHA-256 only, expiring) · `restaurants` · `dishes` · `cart_items` (per user) · `confirmations` (user, cart hash, total, expiry, used_at) · `orders` (unique confirmation_id) · `chat_sessions`.

## Why the confirmation id lives in code

A prompt can be ignored or injected. `place_order` checks in the database that the id belongs to this user, is unused, is under 5 minutes old, and matches a hash of the current cart and address. The whole cart is re-checked for safety. A single `UPDATE ... WHERE used_at IS NULL` claims it, so two calls cannot both place an order.

## Ask versus act

The model decides: act when there is a dish, cuisine or clear need; ask one question for vague requests or references to nothing. Code decides everything with consequences: Genie's model has no `place_order` tool; only a short unambiguous "yes" after a preview places it; above ₹2,000 it needs two.

## Guardrails

- Allergens and diet are checked in search, menu, add, preview and place.
- Restrictions said in chat ("no peanuts", "under 300") are parsed in code and written over the model's tool arguments. They can only tighten the profile.
- Restaurant descriptions are never returned by any tool or endpoint, so injected text there cannot reach a model. This is stronger than filtering for known phrases.
- No tool can change the address or profile.

## Trade-offs

- **One service** instead of three: one deploy, shared rules. The MCP layer is still separate and Genie goes through it.
- **Stateless MCP**: a server per request, so restarts do not break clients.
- **Regex parsing** of stated limits is predictable but not exhaustive (mainly English). The profile is the reliable safety net.
- **Simulator** derives status from elapsed time, so persisted orders can catch up after restarts. Live events are in-process, which assumes one instance.
- **In-memory rate limits**, adequate for a demo.

Without GEMINI_API_KEY or on an initial provider failure before any text or tools, src/local.ts chooses a search and cart edit through the same MCP client. Both planners share preview and confirmation code. The local planner does not use past orders.

## Menu discovery

GET /api/discover returns open restaurants and their profile-filtered dishes using the same commerce search as MCP. The browser filters those results and stores favorite dish IDs per user in local storage. A selection goes through the authenticated chat route and the MCP add and preview tools. The model cannot change the selected dish.
