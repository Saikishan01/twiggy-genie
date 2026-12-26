import { z } from "zod";
import restaurants from "./dataset/twiggy_genie_v1/restaurants.json" with { type: "json" };
import dishes from "./dataset/twiggy_genie_v1/dishes.json" with { type: "json" };
import { randomUUID } from "node:crypto";
const centers = {
  Bengaluru: [12.9716, 77.5946],
  Mumbai: [19.076, 72.8777],
  Delhi: [28.6139, 77.209],
  Chennai: [13.0827, 80.2707],
  Pune: [18.5204, 73.8567],
  Hyderabad: [17.385, 78.4867],
};
const diets = z.enum(["veg", "nonveg", "jain", "eggetarian"]);
export const allergy = z
  .string()
  .trim()
  .toLowerCase()
  .transform(
    (a) =>
      ({
        peanuts: "peanut",
        groundnut: "peanut",
        milk: "dairy",
        eggs: "egg",
        soya: "soy",
        "tree nuts": "tree_nut",
        "tree nut": "tree_nut",
        tree_nuts: "tree_nut",
        nuts: "nut",
      })[a] ?? a,
  )
  .pipe(
    z.enum([
      "peanut",
      "tree_nut",
      "soy",
      "dairy",
      "gluten",
      "egg",
      "shellfish",
      "nut",
    ]),
  );
export const profile = z
  .object({
    city: z.enum(Object.keys(centers)),
    diet: diets,
    allergens: z.array(allergy).default([]),
    budget: z.int().positive().max(1000000).default(500),
    address: z.string().trim().max(180).default("City centre"),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
  })
  .refine((p) => (p.lat == null) === (p.lng == null));
const rid = z.string().regex(/^R\d{3}$/),
  did = z.string().regex(/^D\d{4}$/),
  n = z.int().nonnegative(),
  s = z.string(),
  b = z.boolean();
const restaurant = z.object({
  id: rid,
  name: s,
  city: s,
  cuisine: s,
  is_open: b,
  rating: z.number(),
  price_band: n,
  open_hours: s,
});
const dish = z.object({
  id: did,
  name: s,
  restaurant_id: rid,
  veg_type: s,
  jain_friendly: b,
  spice_level: n,
  allergens: z.array(s),
  price: n,
  prep_minutes: n,
  rating: z.number(),
  eta_minutes: n,
});
const cart = z.object({
  items: z.array(dish.extend({ quantity: n })),
  total: n,
  eta_minutes: n,
  restaurant: s.nullable(),
});
const order = z.object({
  order_id: s,
  status: s,
  cart,
  created_at: n,
  address: s,
});
const filters = {
  cuisine: s.optional(),
  query: s.optional(),
  veg: b.optional(),
  diet: diets.optional(),
  allergens: z.array(allergy).optional(),
  max_price: n.optional(),
  min_rating: z.number().optional(),
  max_eta: n.optional(),
  min_spice: n.optional(),
  max_spice: n.optional(),
};
const confirm = { confirmation_id: z.uuid() };
const oid = { order_id: z.uuid().optional() };
export const tools = {
  search_restaurants: [
    "Find open restaurants with matching profile-safe dishes. min_rating is restaurant rating. Prices in INR, ETA in minutes.",
    filters,
    { restaurants: z.array(restaurant.extend({ dishes: z.array(dish) })) },
  ],
  get_menu: [
    "List compatible dishes by restaurant ID, including closed menus.",
    { restaurant_id: rid, ...filters },
    { restaurant, dishes: z.array(dish) },
  ],
  add_to_cart: [
    "Add a dish by ID. Set quantity to zero with mode set to remove. replace_dish_id swaps one line.",
    {
      dish_id: did,
      quantity: z.int().min(0).max(99).default(1),
      mode: z.enum(["add", "set"]).default("add"),
      replace_dish_id: did.optional(),
    },
    { cart },
  ],
  view_cart: ["View current cart.", {}, { cart }],
  preview_order: [
    "Preview cart. Show total and address and ask for yes. Above 2000 pass first confirmation_id here after yes and ask again.",
    { confirmation_id: z.uuid().optional() },
    {
      cart,
      address: s,
      ...confirm,
      expires_at: n,
      requires_second_confirmation: b,
    },
  ],
  place_order: [
    "Only after explicit yes on the latest preview. Single use.",
    confirm,
    { order },
  ],
  track_order: ["Track your latest order or specify order_id.", oid, { order }],
  cancel_order: ["Cancel before preparation starts.", oid, { order }],
};
export const check = (ok, msg) => {
  if (!ok) throw Error(msg);
};
export const minimumPrice = Math.min(...dishes.map((d) => d.price));
const byId = new Map(dishes.map((d) => [d.id, d]));
const catalog = restaurants.map((r) => ({
  ...restaurant.parse(r),
  lat: r.lat,
  lng: r.lng,
  menu: dishes.filter((d) => d.restaurant_id === r.id),
}));
function allowed(d, p) {
  const diet = p.diet;
  return (
    (!diet ||
      diet === "nonveg" ||
      (diet === "eggetarian"
        ? d.veg_type !== "nonveg"
        : d.veg_type === "veg" && (diet !== "jain" || d.jain_friendly))) &&
    !p.allergens?.some((a) =>
      a === "nut"
        ? d.allergens.some((x) => ["peanut", "tree_nut"].includes(x))
        : d.allergens.includes(a) || (a === "egg" && d.veg_type === "egg"),
    )
  );
}
export function run(u, name, args = {}) {
  check(Object.hasOwn(tools, name), "Unknown tool");
  const a = z.strictObject(tools[name][1]).parse(args),
    p = u.profile;
  const [lat, lng] = p.lat == null ? centers[p.city] : [p.lat, p.lng];
  const local = catalog.filter((r) => r.city === p.city);
  function decorate(d, r) {
    const km =
      111.2 *
      Math.hypot(lat - r.lat, (lng - r.lng) * Math.cos((lat * Math.PI) / 180));
    return { ...d, eta_minutes: d.prep_minutes + Math.ceil(km * 2.5) };
  }
  if (name === "search_restaurants" || name === "get_menu") {
    const results = local
      .filter(
        (r) =>
          (a.restaurant_id ? r.id === a.restaurant_id : r.is_open) &&
          r.rating >= (a.min_rating ?? 0) &&
          r.cuisine.toLowerCase().includes(a.cuisine?.toLowerCase() ?? ""),
      )
      .map((r) => ({
        ...restaurant.parse(r),
        dishes: r.menu
          .filter(
            (d) =>
              allowed(d, p) &&
              allowed(d, a) &&
              (!a.veg || d.veg_type === "veg") &&
              d.price <= Math.min(p.budget, a.max_price ?? Infinity) &&
              d.spice_level >= (a.min_spice ?? 0) &&
              d.spice_level <= (a.max_spice ?? 5) &&
              (r.name + " " + d.name)
                .toLowerCase()
                .includes(a.query?.toLowerCase() ?? ""),
          )
          .map((d) => decorate(d, r))
          .filter((d) => d.eta_minutes <= (a.max_eta ?? Infinity))
          .sort((x, y) => y.rating - x.rating),
      }));
    if (!a.restaurant_id)
      return {
        restaurants: results
          .filter((r) => r.dishes.length)
          .sort((x, y) => y.rating - x.rating),
      };
    check(results.length, "Restaurant unavailable in your city");
    const { dishes, ...restaurantInfo } = results[0];
    return { restaurant: restaurantInfo, dishes };
  }
  function summarize(lines) {
    let rest,
      total = 0,
      eta_minutes = 0;
    const items = Object.entries(lines).map(([id, quantity]) => {
      const d = byId.get(id),
        r = local.find((r) => r.id === d?.restaurant_id);
      check(r?.is_open, "Restaurant closed or unavailable in your city");
      check(allowed(d, p), "Blocked by your diet or allergens");
      check(!rest || rest === r, "Choose one restaurant per cart");
      check(quantity > 0 && quantity <= 99, "Invalid portion count");
      rest = r;
      total += quantity * d.price;
      const item = decorate(d, r);
      eta_minutes = Math.max(eta_minutes, item.eta_minutes);
      return { ...item, quantity };
    });
    check(
      total <= p.budget,
      "Cart exceeds your ₹" +
        p.budget +
        " budget. Change it in your profile to continue.",
    );
    return { items, total, eta_minutes, restaurant: rest?.name ?? null };
  }
  if (name === "add_to_cart") {
    const lines = { ...u.lines };
    if (a.replace_dish_id) {
      check(lines[a.replace_dish_id], "Missing original dish");
      delete lines[a.replace_dish_id];
    }
    if (a.quantity === 0) {
      check(
        a.mode === "set" && lines[a.dish_id],
        "Select a cart item to remove",
      );
      delete lines[a.dish_id];
    } else
      lines[a.dish_id] =
        a.quantity + (a.mode === "add" ? (lines[a.dish_id] ?? 0) : 0);
    const cart = summarize(lines);
    const { limit, filters } = u.constraints ?? {};
    check(
      !limit || cart.total <= limit,
      "This would exceed your requested ₹" + limit + " limit.",
    );
    if (filters)
      check(
        cart.items.every(
          (i) =>
            allowed(i, filters) &&
            (!filters.veg || i.veg_type === "veg") &&
            !(i.eta_minutes > filters.max_eta),
        ),
        "This conflicts with your chat preferences.",
      );
    u.lines = lines;
    u.preview = u.pending = null;
    return { cart };
  }
  const cart = summarize(u.lines);
  if (name === "view_cart") return { cart };
  const now = Date.now(),
    valid =
      u.preview &&
      u.preview.confirmation_id === a.confirmation_id &&
      u.preview.expires_at > now;
  if (name === "preview_order") {
    check(cart.items.length, "Empty cart");
    if (a.confirmation_id)
      check(
        valid && u.preview.requires_second_confirmation,
        "Invalid or expired first confirmation",
      );
    u.pending = null;
    return (u.preview = {
      cart,
      address: p.address + ", " + p.city,
      confirmation_id: randomUUID(),
      expires_at: now + 300000,
      requires_second_confirmation: cart.total > 2000 && !a.confirmation_id,
    });
  }
  if (name === "place_order") {
    check(
      valid && !u.preview.requires_second_confirmation,
      "Preview again and confirm before placing",
    );
    const order = {
      order_id: randomUUID(),
      created_at: now,
      status: "PLACED",
      cart,
      address: u.preview.address,
    };
    u.orders.unshift(order);
    u.constraints = {};
    u.lines = {};
    u.preview = u.pending = null;
    return { order };
  }
  const order = a.order_id
    ? u.orders.find((o) => o.order_id === a.order_id)
    : u.orders[0];
  check(order, "Order not found");
  if (order.status !== "CANCELLED")
    order.status = [
      "PLACED",
      "ACCEPTED",
      "PREPARING",
      "OUT_FOR_DELIVERY",
      "DELIVERED",
    ][Math.min(4, Math.floor((now - order.created_at) / 15000))];
  if (name === "cancel_order") {
    check(
      ["PLACED", "ACCEPTED"].includes(order.status),
      "Cancellation window closed",
    );
    order.status = "CANCELLED";
  }
  return { order };
}
