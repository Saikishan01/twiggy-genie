import express from "express";
import { rateLimit } from "express-rate-limit";
import { DatabaseSync } from "node:sqlite";
import { randomBytes, createHash, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { profile, run, tools, check } from "./commerce.js";
import { respond } from "./genie.js";
const app = express(),
  db = new DatabaseSync(process.env.DB_PATH || "twiggy.db");
db.exec(
  "PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,email TEXT UNIQUE,salt TEXT,password BLOB,state TEXT NOT NULL); CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,uid INTEGER REFERENCES users(id),expires INTEGER)",
);
const random = () => randomBytes(32).toString("hex");
const digest = (t) => createHash("sha256").update(t).digest("hex");
const fresh = (profile) => ({ profile, lines: {}, orders: [] });
const insert = (p, email = null, salt = null, pass = null) =>
  db
    .prepare("INSERT INTO users(email,salt,password,state) VALUES(?,?,?,?)")
    .run(email, salt, pass, JSON.stringify(fresh(p))).lastInsertRowid;
function issue(res, id) {
  const token = random();
  db.prepare("INSERT INTO sessions VALUES(?,?,?)").run(
    digest(token),
    id,
    Date.now() + 86400000 * 7,
  );
  res.json({ token });
}
// All state transitions complete synchronously on one Node event loop.
function transact(id, fn) {
  const u = JSON.parse(
    db.prepare("SELECT state FROM users WHERE id=?").get(id).state,
  );
  const result = fn(u);
  db.prepare("UPDATE users SET state=? WHERE id=?").run(JSON.stringify(u), id);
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
app.get("/health", (_, res) => res.json({ ok: true }));
app.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
app.post(
  "/api/eval/token",
  rateLimit({ limit: 300, windowMs: 60000 }),
  (req, res) => issue(res, insert(profile.parse(req.body))),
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
    const row = db
      .prepare("SELECT id,salt,password FROM users WHERE email=?")
      .get(email);
    const salt = row?.salt ?? random(),
      pass = await promisify(scrypt)(password, salt, 64);
    if (req.path.endsWith("signup")) {
      check(!row, "Email already registered");
      issue(res, insert(profile.parse(req.body), email, salt, pass));
    } else {
      check(
        row && timingSafeEqual(pass, row.password),
        "Incorrect credentials",
      );
      issue(res, row.id);
    }
  },
);
app.use((req, res, next) => {
  req.hash = digest(
    req.get("authorization")?.match(/^Bearer (.+)$/i)?.[1] ?? "",
  );
  req.uid = db
    .prepare("SELECT uid FROM sessions WHERE hash=? AND expires>?")
    .get(req.hash, Date.now())?.uid;
  if (!req.uid) return res.status(401).json({ error: "Bearer token required" });
  next();
});
app.post("/api/logout", (req, res) => {
  db.prepare("DELETE FROM sessions WHERE hash=?").run(req.hash);
  res.sendStatus(204);
});
app.put("/api/profile", (req, res) =>
  res.json(
    transact(req.uid, (u) => {
      const p = profile.parse(req.body);
      Object.assign(u, fresh(p), {
        orders: u.orders,
        preview: null,
        pending: null,
        constraints: {},
      });
      return p;
    }),
  ),
);
app.get("/api/state", (req, res) =>
  res.json(
    transact(req.uid, (u) => ({
      profile: u.profile,
      ...run(u, "view_cart"),
      order: u.orders.length ? run(u, "track_order").order : null,
    })),
  ),
);
function invoke(id, name, args) {
  return transact(id, (u) => {
    const result = run(u, name, args);
    if (
      name === "place_order" ||
      (name === "add_to_cart" && !result.cart.items.length)
    )
      u.constraints = {};
    return result;
  });
}
app.post("/api/tools/:name", (req, res) =>
  res.json(invoke(req.uid, req.params.name, req.body)),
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
          const result = invoke(req.uid, name, args);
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
app.post("/api/reset", (req, res) => {
  transact(req.uid, (u) => {
    u.pending = u.preview = null;
  });
  res.json({ ok: true });
});
app.post("/api/chat", async (req, res) => {
  const text = z.string().trim().min(1).max(600).parse(req.body.message);
  res.type("application/x-ndjson");
  const emit = (data) => res.write(JSON.stringify(data) + "\n");
  let reply;
  try {
    reply = transact(req.uid, (u) => {
      const answer = respond(u, text, emit);
      if (!Object.keys(u.lines).length) u.constraints = {};
      return answer;
    });
  } catch (e) {
    reply = message(e);
    transact(req.uid, (u) => {
      u.pending = u.preview = null;
    });
  }
  for (const token of reply.match(/\S+\s*/g)) {
    emit({ token });
    if (!process.env.FAST) await new Promise((r) => setTimeout(r, 24));
  }
  res.end();
});
app.get("/api/events", (req, res) => {
  res.type("text/event-stream");
  res.flushHeaders();
  let last = "";
  const timer = setInterval(() => {
    const u = JSON.parse(
      db.prepare("SELECT state FROM users WHERE id=?").get(req.uid).state,
    );
    if (!u.orders.length) return res.write(": ping\n\n");
    const order = run(u, "track_order").order;
    if (last !== order.order_id + order.status) {
      last = order.order_id + order.status;
      res.write("data: " + JSON.stringify(order) + "\n\n");
    } else res.write(": ping\n\n");
  }, 2500);
  res.on("close", () => clearInterval(timer));
});
app.use((err, req, res, next) => res.status(400).json({ error: message(err) }));
export const server = app.listen(Number(process.env.PORT ?? 3000), () =>
  console.log("Twiggy on port", server.address().port),
);
