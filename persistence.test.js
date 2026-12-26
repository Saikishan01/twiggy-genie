import { strict as assert } from "node:assert";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID, randomBytes } from "node:crypto";
import { openStore } from "./storage.js";
import { run } from "./commerce.js";

const directory = await mkdtemp(join(tmpdir(), "twiggy-test-"));
const options = {
  DB_PATH: join(directory, "isolated.db"),
  DATABASE_URL: process.env.TEST_DATABASE_URL,
};
const email = randomUUID() + "@example.invalid";
const password = randomBytes(64);
const hash = randomBytes(32).toString("hex");
const state = {
  profile: {
    city: "Bengaluru",
    diet: "veg",
    allergens: ["peanut"],
    budget: 500,
  },
  orders: [],
  lines: {},
};
await assert.rejects(openStore({ REQUIRE_POSTGRES: "1" }), /DATABASE_URL/);
let db = await openStore(options);
try {
  const id = await db.insert(state, email, "test-salt", password);
  await db.saveSession(hash, id, Date.now() + 60000);
  await db.transact(id, (u) => run(u, "add_to_cart", { dish_id: "D0001" }));
  const { confirmation_id } = await db.transact(id, (u) =>
    run(u, "preview_order"),
  );
  await db.close();

  db = await openStore(options);
  assert.equal((await db.session(hash)).uid, id);
  assert.deepEqual(Buffer.from((await db.account(email)).password), password);
  assert.equal((await db.read(id)).lines.D0001, 1);
  await assert.rejects(
    async () =>
      db.transact(id, (u) => {
        run(u, "place_order", { confirmation_id });
        throw new Error("Simulated failure");
      }),
    /Simulated failure/,
  );
  assert.equal((await db.read(id)).orders.length, 0);
  const { order } = await db.transact(id, (u) =>
    run(u, "place_order", { confirmation_id }),
  );
  await db.close();

  db = await openStore(options);
  const saved = await db.read(id);
  assert.deepEqual(saved.profile, state.profile);
  assert.deepEqual(saved.orders, [order]);
  assert.deepEqual(saved.lines, {});
  assert.equal(saved.preview, null);
  await db.revoke(hash);
  assert.equal(await db.session(hash), undefined);
  console.log(
    db.kind,
    "reconnect, session, profile, cart, approval, rollback and order checks passed",
  );
} finally {
  await db.close();
  await rm(directory, { recursive: true, force: true });
}
