import express from "express";
import { rateLimit } from "express-rate-limit";
import { openStore } from "./storage.js";
import { EventEmitter } from "node:events";
import { randomBytes, createHash, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { profile, run, tools, check } from "./commerce.js";
import { enabled, plan, converse } from "./gemini.js";
const app = express();
const db = await openStore();
const changes = new EventEmitter();
const random = () => randomBytes(32).toString("hex");
const digest = (t) => createHash("sha256").update(t).digest("hex");
const fresh = (profile) => ({ profile, lines: {}, orders: [] });
async function issue(res, id) {
  const token = random();
  await db.saveSession(digest(token), id, Date.now() + 86400000 * 7);
  res.json({ token });
}
async function transact(id, fn) {
  let changed = false;
  const result = await db.transact(id, (u) => {
    const before = u.orders[0];
    const status = before?.status;
    const value = fn(u);
    changed = before !== u.orders[0] || status !== u.orders[0]?.status;
    return value;
  });
  if (changed) changes.emit("order:" + id);
  return result;
}
app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use((req, res, next) => {
  res.set("X-Content-Type-Options", "nosniff");
  if (
    req.headers.origin &&
    new URL(req.headers.origin).host !== req.get("host")
  )
    return res.sendStatus(403);
  next();
});
app.use(express.static("public"), express.json({ limit: "32kb" }));
// Liveness checks must not prevent idle Postgres compute from sleeping.
app.get("/health", (_, res) => res.json({ ok: true, storage: db.kind }));
app.get("/api/features", (_, res) =>
  res.set("Cache-Control", "no-store").json({ gemini: enabled() }),
);
app.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
app.post(
  "/api/eval/token",
  rateLimit({ limit: 300, windowMs: 60000 }),
  async (req, res) =>
    issue(res, await db.insert(fresh(profile.parse(req.body)))),
);
app.post(
  ["/api/signup", "/api/login"],
  rateLimit({ limit: 20, windowMs: 60000 }),
  async (req, res) => {
    const { email, password } = z
      .object({
        email: z.email().toLowerCase(),
        password: z.string().min(8).max(128),
      })
      .parse(req.body);
    const row = await db.account(email);
    const salt = row?.salt ?? random(),
      pass = await promisify(scrypt)(password, salt, 64);
    if (req.path.endsWith("signup")) {
      check(!row, "Email already registered");
      await issue(
        res,
        await db.insert(fresh(profile.parse(req.body)), email, salt, pass),
      );
    } else {
      check(
        row && timingSafeEqual(pass, row.password),
        "Incorrect credentials",
      );
      await issue(res, row.id);
    }
  },
);
app.use(async (req, res, next) => {
  const token = req
    .get("authorization")
    ?.match(/^Bearer ([0-9a-f]{64})$/i)?.[1];
  req.hash = token && digest(token);
  const session = token && (await db.session(req.hash));
  if (!session) return res.status(401).json({ error: "Bearer token required" });
  req.uid = session.uid;
  req.expires = Number(session.expires);
  next();
});
app.post("/api/logout", async (req, res) => {
  await db.revoke(req.hash);
  changes.emit("logout:" + req.hash);
  res.sendStatus(204);
});
app.put("/api/profile", async (req, res) =>
  res.json(
    await transact(req.uid, (u) => {
      const p = profile.parse(req.body);
      Object.assign(u, fresh(p), {
        orders: u.orders,
        preview: null,
        pending: null,
        constraints: {},
        dialogue: [],
        offer: null,
      });
      return p;
    }),
  ),
);
app.get("/api/state", async (req, res) =>
  res.json(
    await transact(req.uid, (u) => ({
      profile: u.profile,
      ...run(u, "view_cart"),
      order: u.orders.length ? run(u, "track_order").order : null,
    })),
  ),
);
function invoke(id, name, args) {
  return transact(id, (u) => {
    const result = run(u, name, args);
    if (["add_to_cart", "place_order", "preview_order"].includes(name))
      u.offer = null;
    if (
      name === "place_order" ||
      (name === "add_to_cart" && !result.cart.items.length)
    )
      u.constraints = {};
    return result;
  });
}
app.post("/api/tools/:name", async (req, res) =>
  res.json(await invoke(req.uid, req.params.name, req.body)),
);
const message = (e) =>
  e instanceof z.ZodError
    ? e.issues.map((i) => i.path.join(".") + " " + i.message).join(", ")
    : e.code || e instanceof TypeError
      ? "Invalid request"
      : e.message;
app.post("/mcp", async (req, res) => {
  const mcp = new McpServer({ name: "twiggy", version: "1.0.0" });
  for (const [name, [description, inputSchema, outputSchema]] of Object.entries(
    tools,
  )) {
    mcp.registerTool(
      name,
      {
        description,
        inputSchema: z.strictObject(inputSchema),
        outputSchema: z.object(outputSchema),
      },
      async (args) => {
        try {
          const result = await invoke(req.uid, name, args);
          return {
            content: [{ type: "text", text: JSON.stringify(result) }],
            structuredContent: result,
          };
        } catch (e) {
          return {
            isError: true,
            content: [{ type: "text", text: message(e) }],
          };
        }
      },
    );
  }
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  res.on("close", () => mcp.close());
  await mcp.connect(transport);
  await transport.handleRequest(req, res, req.body);
});
app.all("/mcp", (_, res) => res.set("Allow", "POST").sendStatus(405));
app.post("/api/reset", async (req, res) => {
  await transact(req.uid, (u) => {
    u.pending = u.preview = null;
    u.dialogue = [];
    u.offer = null;
  });
  res.json({ ok: true });
});
app.post(
  "/api/chat",
  rateLimit({ limit: 40, windowMs: 60000 }),
  async (req, res) => {
    const text = z.string().trim().min(1).max(600).parse(req.body.message);
    res.type("application/x-ndjson");
    const emit = (data) => res.write(JSON.stringify(data) + "\n");
    let reply;
    try {
      const trace = [];
      let proposal = null;
      if (req.body.gemini === true && enabled()) {
        try {
          proposal = await plan(await db.read(req.uid), text);
        } catch {
          emit({ engine: "Basic mode · Gemini unavailable" });
        }
      }
      reply = await transact(req.uid, (u) => {
        if (req.body.gemini !== true) u.dialogue = [];
        const answer = converse(
          u,
          text,
          (event) => trace.push(event),
          proposal,
        );
        if (!Object.keys(u.lines).length) u.constraints = {};
        return answer;
      });
      if (proposal) emit({ engine: "Gemini · menu suggestions" });
      trace.forEach(emit);
    } catch (e) {
      reply = message(e);
      await transact(req.uid, (u) => {
        u.pending = u.preview = null;
      });
    }
    for (const token of reply.match(/\S+\s*/g)) {
      emit({ token });
      if (!process.env.FAST) await new Promise((r) => setTimeout(r, 24));
    }
    res.end();
  },
);
app.get("/api/events", (req, res) => {
  res.type("text/event-stream");
  res.flushHeaders();
  let last = "";
  let current,
    revision = 0;
  const end = () => res.end();
  const tick = () => {
    if (res.destroyed || res.writableEnded) return;
    if (Date.now() >= req.expires) return end();
    if (!current?.orders.length) return res.write(": ping\n\n");
    const order = run(current, "track_order").order;
    if (last !== order.order_id + order.status) {
      last = order.order_id + order.status;
      res.write("data: " + JSON.stringify(order) + "\n\n");
    } else res.write(": ping\n\n");
  };
  // A single Render process handles the stream. Only refresh from Postgres
  // on connection and committed order changes, never on every heartbeat.
  const refresh = async () => {
    const request = ++revision;
    try {
      const state = await db.read(req.uid);
      if (revision !== request) return;
      current = state;
      tick();
    } catch {
      end();
    }
  };
  const timer = setInterval(tick, 2500);
  changes.on("order:" + req.uid, refresh);
  changes.on("logout:" + req.hash, end);
  res.on("close", () => {
    clearInterval(timer);
    changes.off("order:" + req.uid, refresh);
    changes.off("logout:" + req.hash, end);
  });
  refresh();
});
app.use((err, req, res, next) => res.status(400).json({ error: message(err) }));
export const server = app.listen(Number(process.env.PORT ?? 3000), () =>
  console.log("Twiggy on port", server.address().port),
);
server.once("close", () => db.close());
