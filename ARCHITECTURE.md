# Architecture

## Requests and trust boundaries

Express hosts the static client, chat, commerce API and official MCP SDK transport in one Node 24 process. External clients POST to /mcp. HTTP consumers POST JSON to /api/tools/{tool_name}. Genie calls the same validated dispatcher in process, avoiding a loopback network round trip. Tool arguments and output schemas live in commerce.js. Restaurant descriptions are dropped by a field allowlist at startup. The client renders user and catalogue text with textContent.

POST /api/signup accepts email, password and profile fields. POST /api/login accepts email and password. Both return a bearer token. POST /api/eval/token creates an independent guest. GET /api/state returns profile, cart and latest order. PUT /api/profile replaces preferences. POST /api/logout revokes the session and closes its event streams. Passwords use salted scrypt. The sessions table stores hashes of random bearer tokens and associates each session with one user. Rate limits apply to signup, login and guest creation. Browser local storage is convenient for this demo but exposes tokens to same-origin scripts. Production should harden session storage and limit guest retention.

## State and guardrails

The immutable catalogue comes from the supplied JSON. User state is a JSON aggregate containing profile, lines keyed by dish ID, constraints, preview, pending chat approval and order snapshots. With DATABASE_URL, the service uses PostgreSQL with a five-connection pool and verified TLS for remote hosts. Each mutation locks the user's row with SELECT FOR UPDATE, executes the commerce logic and commits any changes before returning a result. Errors roll back the transaction. Two simultaneous attempts to redeem one approval therefore cannot both place orders. Local SQLite uses WAL and BEGIN IMMEDIATE. REQUIRE_POSTGRES=1 blocks fallback to local storage.

Health checks, anonymous MCP rejections and SSE heartbeats perform no SQL queries. One Render instance publishes order changes in process after commit. A stream fetches state on connection and on these notifications, computing the simulated timeline in memory between changes. This lets idle database compute suspend. Multiple web replicas would require shared notifications.

Menus and search intersect request filters with the saved profile. Eggetarians can eat veg and egg dishes. Jain requires both vegetarian and Jain-friendly. Nonveg permits all categories. Unsupported saved allergens are rejected. The app relies on supplied labels and cannot verify ingredients or cross-contact. A cart uses one local open restaurant. The dataset is_open flag controls availability. The budget is a hard whole-cart ceiling. Unit prices include all simulated costs. Travel uses local equirectangular distance at 24 km/h, rounded up to minutes. Parallel preparation uses the slowest item. Optional lat and lng override the city centre. Free-text addresses are displayed but not geocoded.

A preview mints a random, user-bound UUID with a five-minute lifetime. New previews, profile changes and cart writes invalidate earlier approvals. Placement rechecks the cart and consumes the preview. Above ₹2,000 a second preview must exchange the first ID. Only the final ID works. This policy lives in code because any client can skip conversational instructions. The protocol proves the preview sequence. An external client must still collect actual human consent.

## Genie and simulation

With optional Gemini suggestions enabled, the server builds a filtered menu on a snapshot, then requests JSON from Gemini 3.1 Flash-Lite outside database transactions. The model can rank dishes or answer questions. Returned IDs, quantity, restrictions, budget and the current state are checked before saving an offer. Choosing a dish generates a new preview. The model cannot call checkout. Normal commands and explicit approval stay in the deterministic dispatcher. Gemini tests use a mocked provider and the 40-intent evaluation uses basic mode.

POST /api/chat emits NDJSON tool calls and text fragments. A deterministic parser recognizes common dish names, cuisines, quantity, spice, time and budget terms. It asks one question for vague prompts or unclear edit targets. It ranks eligible results by rating then ETA and previews the chosen cart. Only an affirmative turn with a pending preview invokes placement. The parser has limited vocabulary and can miss nuanced exclusions. Save important constraints in the profile. No payment is collected.

GET /api/events streams status via SSE. The simulator computes elapsed time from order creation, moving through PLACED, ACCEPTED, PREPARING, OUT_FOR_DELIVERY and DELIVERED at 15-second intervals. This accelerated clock is independent of the menu ETA. Cancellation is terminal and allowed before preparation. No background worker is required.

