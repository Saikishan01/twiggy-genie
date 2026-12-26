# Twiggy Genie

Chat to build a simulated food delivery order across six Indian cities. Genie and external MCP clients use the same eight typed tools. The supplied seed contains 120 restaurants and 3,000 dishes. No payment or real delivery occurs.

## Run locally

Use Node 24.13 or newer in the 24 series. No model keys or database setup required.

```sh
npm ci
npm test
npm run eval
npm start
```

Open http://localhost:3000. A guest starts vegetarian in Bengaluru with a ₹500 limit. Set your preferences before ordering. Sign in or create an account to return to saved orders. Creating an account copies the guest preferences only. Changing the profile clears the cart and pending approval.

Try “something spicy under ₹300 in 30 minutes, no peanuts”. Review the tool trace. Try “make it two” or “swap it for something less spicy”. A hard budget may prevent increasing quantity. Type “yes” to order, “track order” for status or “cancel order” during the first 30 seconds. Order updates also stream automatically. “My usual” tries the first item of the most recent non-cancelled order. Voice dictation and spoken responses depend on browser speech support. Limited Hinglish includes “ek”, “do”, “teekha” and “haan”.

## Test token and MCP Inspector

Replace the base URL with the deployed origin for remote use. In PowerShell run

```powershell
$base = 'http://localhost:3000'
$body = '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
$token = (Invoke-RestMethod "$base/api/eval/token" -Method Post -ContentType application/json -Body $body).token
$token
npx @modelcontextprotocol/inspector
```

Select Streamable HTTP, URL `http://localhost:3000/mcp`, and set the Authorization header to `Bearer <token>`. Each token creates a fresh user. Treat tokens as secrets. Sessions last seven days. The server uses stateless POST requests and JSON responses. It does not require an MCP session ID.

| Tool | Sample input |
| --- | --- |
| search_restaurants | `{"cuisine":"South Indian","veg":true,"min_rating":4,"max_price":350,"max_eta":45,"min_spice":3}` |
| get_menu | `{"restaurant_id":"R001"}` |
| add_to_cart | `{"dish_id":"D0001","quantity":1}` |
| view_cart | `{}` |
| preview_order | `{}` |
| place_order | `{"confirmation_id":"<latest UUID>"}` |
| track_order | `{}` or `{"order_id":"<UUID>"}` |
| cancel_order | `{"order_id":"<UUID>"}` |

Show the preview and obtain consent before placement. If requires_second_confirmation is true, pass that confirmation_id to preview_order after the first yes. Show the refreshed total and get another yes before using the new ID in place_order. To test this flow use a ₹5,000 profile and six D0001 portions. To remove a line use mode set and quantity 0. To swap use replace_dish_id with the old ID and dish_id with the new one.

## Evaluation

A local Node 24.13 run on 26 December 2026 measured **36/40 first turns passed (90%)**, **0 measured constraint violations**, **2.675 mean tool calls**, **2.07 ms mean local chat latency** and **$0 model cost**. Hosting is excluded. The deterministic parser needs no inference service.

The script creates a fresh profile via HTTP for each supplied intent, sends the actual chat message and checks the stream and resulting cart/order. Timing excludes profile creation, verification, public network and artificial word pacing. Repeated phrasings count separately. Checks cover applicable diet, listed allergens, budget and premature placement. Task checks include dish, quantity, clarification, refusal or preview where applicable. These are automated checks on known examples, not a general safety guarantee. A refusal can pass when allowed. Intent 5 scores a budget warning and request to reconsider, not a completed bulk purchase. Intent 6 names a missing restaurant. The SDK test separately checks the actual injected R007 record.

Failures 15 and 29 request chicken biryani in Delhi and Pune. Failures 20 and 34 request desserts in Mumbai and Hyderabad. No open restaurant in those respective cities serves the requested category. Genie asks for another dish. The scorer still records failure. A follow-up improvement would offer a specific in-budget alternative for approval.

The separate npm test suite uses the official SDK client over HTTP and checks schemas, authentication, filters, blocked dishes, isolation, expired and replayed approvals, edits, double confirmation, cancellation and lifecycle transitions. It also drives a multi-turn chat through placement.

## Deployment

[Deploy this repository on Render](https://render.com/deploy?repo=https://github.com/Saikishan01/twiggy-genie) using the included Docker blueprint. Use one replica. Check /health and run the token and Inspector steps against the public URL. The free demo configuration can sleep and uses ephemeral storage. Redeployments and restarts can erase accounts and carts. For durable use mount a persistent disk at /data with write access for the node user or migrate state to a managed database. Continuous availability through judging requires an appropriate hosting plan.

See [architecture and limitations](ARCHITECTURE.md).

## Three-line submission

Twiggy Genie builds a food order from chat, respects saved diet, allergy and budget limits, and asks before checkout.  
Node, SQLite and eight authenticated MCP tools power the web chat, voice input, live cart and order tracking.  
Next I’d improve language coverage and suggest safe alternatives when a city lacks the requested dish.
