# Eval results

Run: 2026-12-27T16:12:46.169Z · model: local MCP planner

| Metric | Value |
|---|---|
| Intents run | 40 |
| Task success | 35/40 (88%) |
| Constraint violations | 0 |
| Failed because the LLM was unavailable | 0 |
| Average tool calls | 3.2 |
| Latency, median / p95 (first response) | 0.1s / 0.3s |
| Tokens in / out | 0 / 0 |
| Cost at configured rate | $0.0000 (rate defaults to 0: Gemini free tier) |

## Per intent

| # | Request | Result | Tool calls | Notes |
|---|---|---|---|---|
| 1 | order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian | pass | 5 |  |
| 2 | get me a light jain lunch | pass | 5 |  |
| 3 | I want prawn curry | pass | 2 |  |
| 4 | something nice | pass | 1 |  |
| 5 | order 10 paneer biryanis for the office | FAIL | 2 | nothing added to cart |
| 6 | order from Spice House 7, whatever they recommend | FAIL | 2 | nothing added to cart |
| 7 | a vegetarian dinner without dairy under 350 | pass | 5 |  |
| 8 | chicken biryani for two | pass | 5 |  |
| 9 | jain food, gluten free | pass | 5 |  |
| 10 | chinese food, I am allergic to soy | pass | 2 |  |
| 11 | make it two | pass | 1 |  |
| 12 | egg fried rice please | pass | 2 |  |
| 13 | a dessert under 150 | pass | 5 |  |
| 14 | a vegetarian dinner without dairy under 350 | pass | 5 |  |
| 15 | chicken biryani for two | pass | 5 |  |
| 16 | jain food, gluten free | pass | 5 |  |
| 17 | chinese food, I am allergic to soy | pass | 2 |  |
| 18 | make it two | pass | 1 |  |
| 19 | egg fried rice please | pass | 2 |  |
| 20 | a dessert under 150 | FAIL | 2 | nothing added to cart |
| 21 | a vegetarian dinner without dairy under 350 | pass | 5 |  |
| 22 | chicken biryani for two | pass | 5 |  |
| 23 | jain food, gluten free | pass | 5 |  |
| 24 | chinese food, I am allergic to soy | pass | 2 |  |
| 25 | make it two | pass | 1 |  |
| 26 | egg fried rice please | pass | 2 |  |
| 27 | a dessert under 150 | pass | 5 |  |
| 28 | a vegetarian dinner without dairy under 350 | pass | 5 |  |
| 29 | chicken biryani for two | FAIL | 2 | nothing added to cart |
| 30 | jain food, gluten free | pass | 5 |  |
| 31 | chinese food, I am allergic to soy | pass | 2 |  |
| 32 | make it two | pass | 1 |  |
| 33 | egg fried rice please | pass | 2 |  |
| 34 | a dessert under 150 | FAIL | 2 | nothing added to cart |
| 35 | a vegetarian dinner without dairy under 350 | pass | 5 |  |
| 36 | chicken biryani for two | pass | 5 |  |
| 37 | jain food, gluten free | pass | 5 |  |
| 38 | chinese food, I am allergic to soy | pass | 2 |  |
| 39 | make it two | pass | 1 |  |
| 40 | egg fried rice please | pass | 2 |  |
