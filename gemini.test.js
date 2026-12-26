import assert from "node:assert/strict";
import { plan, converse } from "./gemini.js";
const user = {
  profile: {
    diet: "veg",
    city: "Bengaluru",
    allergens: ["peanut"],
    budget: 500,
    address: "Private location",
  },
  lines: {},
  orders: [],
};
const ask = "Any spicy recommendations under 300 rupees?";
const say = (text, p) => converse(user, text, () => {}, p);
const mock =
  (override = {}) =>
  async (url, opts) => {
    assert(!opts.body.includes("Private location"));
    const { menu } = JSON.parse(
      JSON.parse(opts.body).contents[0].parts[0].text,
    );
    assert(menu.length >= 2);
    assert(
      menu.every(
        (i) =>
          i[2] < 300 && i[4] >= 4 && i[7] === "veg" && !i[6].includes("peanut"),
      ),
    );
    const text = JSON.stringify({
      say: "I’d go for a spicy favourite.",
      picks: menu.slice(0, 2).map((i) => i[0]),
      avoid: [],
      minutes: 0,
      budget: 300,
      quantity: 1,
      diet: "veg",
      ...override,
    });
    return {
      ok: true,
      json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }),
    };
  };
for (const invalid of [{ picks: ["D9999"] }, { budget: 1 }, { quantity: 99 }]) {
  const p = await plan(user, ask, mock(invalid));
  assert.match(say(ask, p), /limits/);
  assert.deepEqual(user.lines, {});
}
const p = await plan(user, ask, mock());
assert.match(say(ask, p), /first or second/);
assert.deepEqual(user.lines, {});
assert.match(say("yes"), /first or second/);
assert.match(say("second"), /Say yes/);
assert.equal(user.lines[p.result.picks[1]], 1);
assert.equal(user.orders.length, 0);
assert.equal(
  await plan(user, "yes", () => {
    throw Error("unexpected model call");
  }),
  null,
);
assert.match(say("yes"), /Order placed/);
assert.equal(user.orders.length, 1);
await assert.rejects(plan(user, ask, mock({ say: "Order placed!" })));
await assert.rejects(plan(user, ask, async () => ({ ok: false, status: 429 })));
console.log(
  "Mocked Gemini recommendation, selection and checkout tests passed",
);
