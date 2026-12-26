# Twiggy Genie

[Live demo](https://twiggy-genie-saikishan01.onrender.com) · [Health](https://twiggy-genie-saikishan01.onrender.com/health) · [Live checks](https://github.com/Saikishan01/twiggy-genie/actions/workflows/live-check.yml)

Chat to build a simulated food delivery order across six Indian cities. Genie and external MCP clients use the same eight typed tools. The supplied seed contains 120 restaurants and 3,000 dishes. No payment or real delivery occurs.

## Run locally

### Optional Gemini recommendations

Use a dedicated Google AI Studio project on the Free tier with billing disabled. Set the server secrets `GEMINI_API_KEY` and `GEMINI_FREE_ONLY=1` only after verifying the project has no billing account. The flag records that operator check. It cannot detect later billing changes. Leave either setting unset to disable Gemini. Never commit a key. See [Gemini pricing and data use](https://ai.google.dev/gemini-api/docs/pricing).

Turn on Gemini suggestions in the chat, tap Talk to Genie and try “What would you recommend for a light lunch under 300?” Say “first” or “second” to build the cart, then confirm the preview separately. Text, up to three recent recommendation exchanges, cart dish IDs and a filtered menu are shared with Google when enabled. Free services may use prompts for product improvement. Avoid personal information. Voice recognition and speech playback still use browser services. Basic ordering works without a key and when the free quota runs out.

Use Node 24.13 or newer in the 24 series. No model keys or database setup required.

```sh
npm ci
npm test
npm run eval
npm start
```

Open http://localhost:3000. A guest starts vegetarian in Bengaluru with a ₹500 limit. Set your preferences before ordering. Sign in or create an account to return to saved orders. Creating an account copies the guest preferences only. Changing the profile clears the cart and pending approval.

Try “something spicy under ₹300 in 30 minutes, no peanuts”. Review the tool trace. Try “make it two” or “swap it for something less spicy”. A hard budget may prevent increasing quantity. Type “yes” to order, “track order” for status or “cancel order” during the first 30 seconds. Order updates also stream automatically. “My usual” tries the first item of the most recent non-cancelled order. Tap Talk to Genie, allow microphone access, and speak after the greeting. Each final transcript sends automatically. Genie reads the preview, then listens for a separate yes, no, or edit. End voice stops listening. Browser speech services may process audio remotely. If unavailable, use text, the preview buttons and Read aloud. The app only sends text to its commerce server. Limited Hinglish includes “ek”, “do”, “teekha” and “haan”.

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

[Deploy this repository on Render](https://render.com/deploy?repo=https://github.com/Saikishan01/twiggy-genie) using the included free Docker blueprint. Use one replica. Use the public origin as the base URL for the token endpoint and append `/mcp` for the Streamable HTTP server.

### Durable storage

1. Create a dedicated database on the [Neon Free plan](https://neon.com/pricing). Select the closest available region to your web service and leave idle suspension enabled.
2. In the Render service environment, set `DATABASE_URL` to the private pooled PostgreSQL connection string and `REQUIRE_POSTGRES` to `1`. Keep the URL out of Git, logs and chat. Deploy the latest commit. The service initializes its tables automatically and fails startup if the required database is missing or unreachable.
3. Check that `/health` reports `"storage":"postgres"`. Create a test user, add a cart item, restart the web service, then call `view_cart` with the same token to verify persistence. The liveness route does not query Postgres.

Without these settings, the app uses SQLite. [Free Render web services](https://render.com/docs/free) lose local files on spin-down, restart and redeploy. Switching databases starts a new store and does not import earlier SQLite rows. Sessions expire after seven days. Use a registered account to sign back in. Tests default to isolated SQLite and only use PostgreSQL when `TEST_DATABASE_URL` points to a separate disposable database.

### Monitoring

This public repository schedules a check every six minutes through January 31, 2027 UTC. The workflow validates the health response and a 401 for anonymous MCP access, without creating users or touching Postgres. [Schedules can be delayed](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule), so occasional cold starts are possible. [Render provides 750 free hours per workspace per month](https://render.com/articles/do-render-apps-sleep-or-have-cold-starts). One service running for all of January consumes 744 hours. Avoid sharing that allowance with another active service.

See [architecture and limitations](ARCHITECTURE.md).

## Three-line submission

Twiggy Genie builds a food order from chat, respects saved diet, allergy and budget limits, and asks before checkout.  
Node and eight authenticated MCP tools power the web chat, voice input, live cart and order tracking.
Next I’d improve language coverage and suggest safe alternatives when a city lacks the requested dish.

