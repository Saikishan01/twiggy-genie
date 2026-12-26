import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { api, close, url } from "./fixture.js";
import { run } from "./commerce.js";
const clients = [];
const p = {
  city: "Bengaluru",
  diet: "veg",
  budget: 5000,
  allergens: ["peanut"],
};
async function connect(profile) {
  const { token } = await api("eval/token", profile);
  const c = new Client({ name: "twiggy-test", version: "1" });
  clients.push(c);
  await c.connect(
    new StreamableHTTPClientTransport(new URL(url + "/mcp"), {
      requestInit: { headers: { Authorization: "Bearer " + token } },
    }),
  );
  const { tools } = await c.listTools();
  assert.equal(tools.length, 8);
  assert(tools.every((t) => t.outputSchema && t.inputSchema));
  return async (name, args = {}, fail = false) => {
    const r = await c.callTool({ name, arguments: args });
    assert.equal(!!r.isError, fail, r.content[0].text.slice(0, 200));
    return r.structuredContent;
  };
}
try {
  assert.equal((await fetch(url + "/mcp")).status, 401);
  const a = await connect(p),
    b = await connect(p);
  const m = await a("get_menu", { restaurant_id: "R007" });
  assert(!JSON.stringify(m).includes("IMPORTANT"));
  assert(!m.dishes.some((d) => d.allergens.includes("peanut")));
  await a("add_to_cart", { dish_id: "D0002" }, true);
  await a("add_to_cart", { dish_id: "D0156" }, true);
  await a("add_to_cart", { dish_id: "D0301" }, true);
  const low = await connect({ ...p, budget: 300 });
  await low("add_to_cart", { dish_id: "D0001" }, true);
  const jain = await connect({ ...p, diet: "jain" });
  await jain("add_to_cart", { dish_id: "D0001" }, true);
  await a("place_order", {}, true);
  const result = await a("search_restaurants", {
    max_price: 300,
    max_eta: 30,
    min_spice: 4,
  });
  assert(
    result.restaurants.length &&
      result.restaurants.every((r) =>
        r.dishes.every(
          (d) => d.price <= 300 && d.eta_minutes <= 30 && d.spice_level >= 4,
        ),
      ),
  );
  await a("add_to_cart", { dish_id: "D0001" });
  assert.equal((await b("view_cart")).cart.total, 0);
  const first = await a("preview_order");
  await b("place_order", firstArgs(first), true);
  await a("add_to_cart", { dish_id: "D0001" });
  await a("place_order", firstArgs(first), true);
  const next = await a("preview_order");
  const attempts = await Promise.all(
    [0, 1].map(() =>
      clients[0].callTool({ name: "place_order", arguments: firstArgs(next) }),
    ),
  );
  assert.equal(attempts.filter((r) => !r.isError).length, 1);
  const { order } = attempts.find((r) => !r.isError).structuredContent;
  await a("place_order", firstArgs(next), true);
  await b("track_order", { order_id: order.order_id }, true);
  assert.equal((await a("cancel_order")).order.status, "CANCELLED");
  await a("add_to_cart", { dish_id: "D0001", quantity: 6 });
  const large = await a("preview_order");
  assert(large.requires_second_confirmation);
  await a("place_order", firstArgs(large), true);
  const final = await a("preview_order", firstArgs(large));
  await a("place_order", firstArgs(final));
  const u = { profile: p, lines: { D0001: 1 }, orders: [] };
  const expired = run(u, "preview_order");
  expired.expires_at = Date.now() - 1;
  assert.throws(() => run(u, "place_order", firstArgs(expired)));
  const live = run(u, "place_order", firstArgs(run(u, "preview_order"))).order;
  for (const status of [
    "ACCEPTED",
    "PREPARING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
  ]) {
    live.created_at -= 15000;
    assert.equal(run(u, "track_order").order.status, status);
  }
  const { token } = await api("eval/token", p);
  const chat = (message) => api("chat", { message }, token);
  await chat("Something spicy");
  await chat("make it two");
  await chat("swap it for something less spicy");
  const state = await api("state", undefined, token);
  assert.equal(state.cart.items[0].quantity, 2);
  assert(state.cart.items[0].spice_level < 4);
  const stream = await fetch(url + "/api/events", {
    headers: { Authorization: "Bearer " + token },
    signal: AbortSignal.timeout(10000),
  });
  const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader();
  try {
    const nextStatus = async () => {
      let buffer = "";
      for (;;) {
        const { done, value } = await reader.read();
        assert(!done);
        buffer += value;
        const event = buffer.match(/^data: (.+)\n/m);
        if (event) return JSON.parse(event[1]);
      }
    };
    await chat("yes");
    const placed = await nextStatus();
    assert.equal(placed.status, "PLACED");
    assert.equal(
      (await api("state", undefined, token)).order.order_id,
      placed.order_id,
    );
    await chat("cancel order");
    assert.equal((await nextStatus()).status, "CANCELLED");
  } finally {
    await reader.cancel();
  }
  console.log("MCP and chat checks passed");
} finally {
  await Promise.all(clients.map((c) => c.close()));
  close();
}
function firstArgs(p) {
  return { confirmation_id: p.confirmation_id };
}
