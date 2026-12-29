# Twiggy Genie

## 🍽️ [Live Demo — Open Twiggy Genie](https://twiggy-genie-5gpk.onrender.com/)

**Demo URL** · <https://twiggy-genie-5gpk.onrender.com/>

The free Render instance can take about a minute to wake up. If you see a 502 error, wait a minute and refresh this same link. [Check service health](https://twiggy-genie-5gpk.onrender.com/healthz)

Find a meal, change your mind and track your order in one conversation. Genie searches 3,000 dishes from 120 restaurants across six Indian cities.

[Architecture](ARCHITECTURE.md) · [Evaluation report](EVALS.md) · [Mobile view](docs/mobile.png)

![Personalized dish recommendations in Genie](docs/home.png)

## Explore the menu

Search by dish, restaurant or cuisine. Sort by rating, price, arrival time or spice level. Use **In budget** and **≤ 30 min** together for a quick meal.

![Explore with menu photos, filters, ratings, allergens and price](docs/explore.png)

- **Compare** two or three dishes side by side.
- **Save** a favorite with the heart. [Saved dishes](docs/saved.png) stay in this browser for your account.
- **Surprise me** chooses a random item from the filtered results and adds it for review.
- Check your remaining budget in the cart. Picks use the exact dish ID and still require checkout confirmation.

The AI-generated food images illustrate 46 dishes. Portions and ingredients may differ. Refer to the menu and allergen information.

## Try an order

1. Choose **Create an account**. Use a test email, an eight-character or longer password and a fictional address. Set your city, diet, allergies and budget.
2. Tap a suggestion from your local menu or type “Find a mild Jain lunch under ₹450.”
3. Try “Make it two.” Check the updated total and delivery estimate.
4. Reply **yes** to confirm or **no** to keep editing. Watch the order progress in **Recent orders**.

This is a simulation. No payment or real delivery takes place. The free demo can take a moment to wake up and clears its in-memory data on restart.

<details><summary>Sign-in screen</summary>

![Twiggy Genie sign-in page](docs/login.png)

</details>

## What Genie checks

- Menu suggestions use your city, diet, allergens, budget and restaurant availability.
- Gemini can use recent orders, answer in Hinglish and edit your cart through MCP. Voice input and read-aloud depend on browser support.
- The server checks dietary restrictions and stated spending limits. Your profile budget is a default. An explicit limit in chat is a cap.
- Checkout requires a single-use preview valid for five minutes. Genie asks twice above ₹2,000.

## How it works

```mermaid
flowchart LR
 Web[Chat and live cart] <-->|HTTP and SSE| Genie[Genie]
 Genie <--> Gemini
 Genie --> MCP[MCP tools]
 Client[External assistant] -->|Bearer token| MCP
 MCP --> API[Commerce and safety checks]
 API <--> DB[(SQLite or PostgreSQL)]
 Simulator[Order simulator] --> DB
```

Gemini chooses tools. The server owns checkout. If Gemini is unavailable before any tool runs, Genie can use a simpler catalogue search. See [architecture and trade-offs](ARCHITECTURE.md).

## Connect an MCP client

Create a fresh test profile with the command below or get a token from **Profile** in the app.

```bash
curl https://twiggy-genie-5gpk.onrender.com/api/eval/token \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

In MCP Inspector, select **Streamable HTTP**, enter `https://twiggy-genie-5gpk.onrender.com/mcp` and set `Authorization: Bearer <token>`.

| Task | Tools |
|---|---|
| Browse | `search_restaurants`, `get_menu` |
| Edit | `add_to_cart`, `view_cart` |
| Confirm | `preview_order`, `place_order` |
| Follow up | `track_order`, `cancel_order` |

## Run locally

Use Node.js 24. Set `GEMINI_API_KEY` in your local .env for Gemini and `DATABASE_URL` for PostgreSQL. Both settings are optional.

```bash
npm ci
cp .env.example .env
node --env-file=.env --import tsx src/server.ts
```

Open http://localhost:3000. Run `npm run typecheck`, `npm test` and `npm run eval` in a second terminal. The evaluation uses exported environment variables. Leave the key unset to reproduce the local run.

## Test results

13 automated tests passed. The local planner completed **35 of 40** sample intents with **0 measured constraint violations**, 3.2 traced tool calls on average, 0.1 s median first-turn latency, 0.3 s p95 and $0 model cost. Five cases produced no matching cart, including a request for a restaurant missing from the catalogue. These results cover the local planner. Gemini is tested separately. [All 40 cases](EVALS.md)

## AI usage

Claude Code helped generate the initial app, tests and documentation. Codex updated the interface, database adapter, local search, safety checks and deployment, and ran browser and API tests. Gemini powers the live chat.
