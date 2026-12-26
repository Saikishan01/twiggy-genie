import { run, minimumPrice } from "./commerce.js";
const count = { one: 1, two: 2, three: 3, four: 4, five: 5, ek: 1, do: 2 };
export function respond(u, input, emit, explore = false) {
  const call = (name, args = {}) => {
    emit({ tool: name, args });
    return run(u, name, args);
  };
  const t = input
    .trim()
    .toLowerCase()
    .replace(/[.!?]+$/, "");
  function preview(first) {
    const p = call("preview_order", first ? { confirmation_id: first } : {});
    u.pending = p.confirmation_id;
    const c = p.cart;
    return (
      c.restaurant +
      " • " +
      c.items.map((i) => i.quantity + " × " + i.name).join(", ") +
      " — ₹" +
      c.total +
      " · " +
      c.eta_minutes +
      " min to " +
      p.address +
      ". " +
      (p.requires_second_confirmation
        ? "Above ₹2,000. Say yes to review again."
        : first
          ? "Final check above ₹2,000. Say yes again to place it."
          : "Say yes to place this order.")
    );
  }
  if (/^(yes|haan|ha|yes please)$/.test(t)) {
    if (!u.pending || u.pending !== u.preview?.confirmation_id)
      return "Please ask for a cart preview first.";
    if (u.preview.requires_second_confirmation) return preview(u.pending);
    const { order } = call("place_order", { confirmation_id: u.pending });
    return (
      "Order placed! " +
      order.cart.restaurant +
      " · ₹" +
      order.cart.total +
      ". I’ll keep you updated here."
    );
  }
  u.pending = null;
  u.preview = null;
  if (
    !explore &&
    /^(hi|hello|hey|namaste|help|what can you do)( genie)?$/.test(t)
  )
    return "Hi, I’m Genie! I can find food, change your cart and track a demo order. Try “something spicy under 300 rupees”. What would you like?";
  if (/^(no|stop|nah|nahi)$/.test(t))
    return "Okay, I’ll leave the cart as it is.";
  if (/cancel.*order|track|status|where.*order/.test(t))
    return (
      "Your order is " +
      call(t.includes("cancel") ? "cancel_order" : "track_order")
        .order.status.replaceAll("_", " ")
        .toLowerCase() +
      "."
    );
  const { cart } = call("view_cart");
  if (/clear|empty cart/.test(t)) {
    for (const i of cart.items)
      call("add_to_cart", { dish_id: i.id, mode: "set", quantity: 0 });
    u.constraints = {};
    return "Cart cleared.";
  }
  if (/^(preview|checkout|show cart|place order|cart|order now)$/.test(t))
    return preview();
  const edit = /make (it|that)|swap|replace|less spicy|milder|instead/.test(t);
  const original = cart.items.filter((d) =>
    t.includes(d.name.split(" ")[0].toLowerCase()),
  );
  const old =
    original.length === 1
      ? original[0]
      : cart.items.length === 1
        ? cart.items[0]
        : null;
  if (edit && !old) return "Which dish should I change?";
  const quantity = t.match(
    /(?:^|order |for |make it |make that |get |add |want )(\d+|one|two|three|four|five|ek|do)\b(?!\s*(min|rupee))/,
  )?.[1];
  const q =
    count[quantity] ?? (quantity ? Number(quantity) : edit ? old.quantity : 1);
  if (q < 1 || q > 99) return "How many portions would you like, from 1 to 99?";
  const cap =
    t.match(
      /(?:under|below|within|budget(?: of)?|up to|max)\s*(?:₹|rs\.?)?\s*([\d,]+)/,
    )?.[1] ?? t.match(/₹\s*([\d,]+)/)?.[1];
  const limit = Math.min(
    u.profile.budget,
    Number(cap?.replaceAll(",", "") ?? Infinity) -
      (/under|below/.test(t) ? 1 : 0),
    u.constraints?.limit ?? Infinity,
  );
  const remaining = limit - cart.total + (edit ? old.price * old.quantity : 0);
  if (edit && /^make (it|that)/.test(t) && quantity) {
    if (q * old.price > remaining)
      return "That exceeds ₹" + limit + ". Would you like a cheaper dish?";
    call("add_to_cart", { dish_id: old.id, mode: "set", quantity: q });
    return preview();
  }
  const f = { ...u.constraints?.filters };
  const allergens = new Set(f.allergens);
  for (const [word, a] of Object.entries({
    peanut: "peanut",
    groundnut: "peanut",
    dairy: "dairy",
    milk: "dairy",
    gluten: "gluten",
    soy: "soy",
    "tree nut": "tree_nut",
    egg: "egg",
    shellfish: "shellfish",
    nut: "nut",
  })) {
    if (
      new RegExp(
        "(no |without |avoid |allergic to |free of )" +
          word +
          "s?\\b|\\b" +
          word +
          "s?[- ]free",
      ).test(t)
    )
      allergens.add(a);
  }
  f.allergens = [...allergens];
  if (/jain/.test(t)) f.diet = "jain";
  else if (/\bveg(etarian)?\b/.test(t.replace(/non[- ]veg/g, ""))) f.veg = true;
  const mins = t.match(/(\d+)\s*min/);
  if (mins) f.max_eta = Number(mins[1]);
  if (/less spicy|milder/.test(t)) {
    delete f.min_spice;
    f.max_spice = old.spice_level - 1;
  } else if (/mild|not spicy/.test(t)) f.max_spice = 2;
  else if (/spicy|teekha|tikha/.test(t)) f.min_spice = 4;
  const cuisine = [
    "south indian",
    "north indian",
    "chinese",
    "street food",
    "healthy",
    "seafood",
    "dessert",
  ].find((x) => t.includes(x));
  const target = edit ? t.split(/\b(?:for|with|to)\b/).at(-1) : t;
  const words =
    edit && !/ for | with | to /.test(t)
      ? []
      : (target
          .replace(/biryanis/g, "biryani")
          .replace(/dosas/g, "dosa")
          .replace(/(no |without |avoid )eggs?/g, "")
          .match(
            /\b(paneer|biryani|chicken|egg|fried|rice|prawn|curry|dosa|idli|salad|noodles|pizza|burger|pasta|mutton|dal|chole|fish|thali|brownie|jamun|chaat|puri|rasmalai|vada|khichdi|paratha|manchurian|roll|upma|tikka|butter|masala|sambar|lemon|bhaji|crab|chikki|custard)\b/g,
          ) ?? []);
  const from = t.match(/from (.+?)(?:,|$)/)?.[1];
  const usual = /usual|reorder/.test(t)
    ? u.orders.find((o) => o.status !== "CANCELLED")?.cart.items[0]
    : null;
  if (
    !explore &&
    !edit &&
    !usual &&
    !from &&
    !words.length &&
    !cuisine &&
    !/jain|spicy|mild|lunch|dinner|breakfast|vegetarian|teekha|tikha|recommend|surprise/.test(
      t,
    )
  )
    return "What dish or cuisine are you in the mood for?";
  if (q > 1 && q * minimumPrice > remaining && remaining <= 2000)
    return (
      "Even the cheapest portions exceed your ₹" +
      limit +
      " limit. Can you confirm a larger profile budget first? Above ₹2,000 I’ll ask twice."
    );
  if (remaining <= 0) return "That would exceed your budget.";
  if (
    cart.items.some(
      (i) =>
        (!edit || i.id !== old.id) &&
        (i.allergens.some((a) => allergens.has(a)) ||
          (f.veg && i.veg_type !== "veg") ||
          (f.diet === "jain" && !i.jain_friendly) ||
          i.eta_minutes > f.max_eta),
    )
  )
    return "Your existing cart conflicts with this request. Clear it first?";
  const { restaurants } = call("search_restaurants", {
    ...f,
    cuisine,
    max_price: Math.floor(remaining / q),
  });
  const candidates = restaurants
    .filter(
      (r) =>
        (!from || r.name.toLowerCase() === from) &&
        (!cart.items.length ||
          (edit && cart.items.length === 1) ||
          r.name === cart.restaurant),
    )
    .flatMap((r) => r.dishes)
    .filter(
      (d) =>
        words.every((w) => d.name.toLowerCase().includes(w)) &&
        (!usual || usual.id === d.id) &&
        (!edit || d.id !== old.id),
    );
  candidates.sort((a, b) =>
    /light/.test(t)
      ? a.price - b.price
      : b.rating - a.rating || a.eta_minutes - b.eta_minutes,
  );
  if (explore) return { candidates, filters: f, limit, quantity: q };
  if (!candidates.length)
    return "I can’t find a matching option within your diet, allergy, availability and budget limits. Want to try another dish?";
  const d = candidates[0];
  call("add_to_cart", {
    dish_id: d.id,
    quantity: q,
    replace_dish_id: edit ? old.id : undefined,
  });
  u.constraints = { filters: f, limit };
  return preview();
}
