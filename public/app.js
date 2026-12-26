import { conversation } from "./voice.js";
const $ = (id) => document.getElementById(id);
const el = (tag, text, cls = "") => {
  const e = document.createElement(tag);
  e.textContent = text;
  e.className = cls;
  return e;
};
let profile,
  token = localStorage.token,
  busy = false;
let controls;
const voice = conversation(
  window,
  (active, text) => {
    $("voiceStatus").textContent = text;
    $("talk").textContent = active ? "End voice" : "Talk to Genie";
    $("talk").setAttribute("aria-pressed", String(active));
    $("voice").setAttribute("aria-pressed", String(active));
    $("voice").setAttribute(
      "aria-label",
      active ? "End voice" : "Start voice order",
    );
  },
  (message) => send(message, true),
);
function interrupt() {
  if (voice.active) voice.stop();
  controls?.remove();
}
async function api(path, body, method = body ? "POST" : "GET") {
  const res = await fetch("/api/" + path, {
    method,
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (res.status === 401) {
    localStorage.clear();
    location.reload();
  }
  if (!res.ok) throw Error((await res.json()).error);
  return ["chat", "events", "logout"].includes(path) ? res : res.json();
}
function row(a, b) {
  const r = el("div", "", "row");
  r.append(el("span", a), el("b", b));
  return r;
}
function append(node) {
  $("welcome").hidden = true;
  $("thread").append(node);
  $("thread").scrollTop = $("thread").scrollHeight;
  return node;
}
function action(text, fn) {
  const btn = el("button", text);
  btn.onclick = fn;
  return btn;
}
function track(o) {
  $("tracking").hidden = false;
  $("tracking").replaceChildren(
    el("b", o.status.replaceAll("_", " ")),
    row(o.cart.restaurant, "₹" + o.cart.total),
  );
  if (["PLACED", "ACCEPTED"].includes(o.status))
    $("tracking").append(action("Cancel order", () => send("Cancel order")));
}
async function refresh() {
  const { cart, profile: p, order } = await api("state");
  profile = p;
  $("locationBtn").textContent = "⌖ " + p.city;
  $("summary").replaceChildren(
    row(
      "Diet",
      {
        veg: "Vegetarian",
        nonveg: "Non-veg",
        jain: "Jain",
        eggetarian: "Eggetarian",
      }[p.diet],
    ),
    row("Budget", "₹" + p.budget),
    row("Allergens", p.allergens.join(", ") || "None set"),
    row("Deliver to", p.address),
  );
  const box = $("cart");
  box.replaceChildren();
  const n = cart.items.reduce((v, i) => v + i.quantity, 0);
  $("count").textContent = n + (n === 1 ? " item" : " items");
  if (!n)
    box.innerHTML =
      '<div class="empty"><svg width="82" height="82" viewBox="0 0 82 82"><circle cx="41" cy="41" r="40" fill="#fff2e9"/><g stroke="#eb602f" stroke-width="2.5" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M23 33h36l-4 26H27zM33 38v-9a8 8 0 0 1 16 0v9M36 47q5 6 10 0"/></g></svg><b>Your cart is empty</b><p>Ask Genie to add a dish.</p></div>';
  else {
    box.append(el("b", cart.restaurant));
    for (const i of cart.items) {
      const change = async (delta) => {
        if (busy) return;
        interrupt();
        try {
          await api("tools/add_to_cart", {
            dish_id: i.id,
            mode: "set",
            quantity: i.quantity + delta,
          });
          await refresh();
        } catch (e) {
          append(el("div", e.message, "bubble"));
        }
      };
      const r = row(i.name, "₹" + i.price * i.quantity);
      box.append(
        r,
        action("−", () => change(-1)),
        el("b", i.quantity),
        action("+", () => change(1)),
      );
    }
    const btn = action("Review order", () => send("preview"));
    btn.className = "primary";
    box.append(
      row("Total · " + cart.eta_minutes + " min", "₹" + cart.total),
      btn,
      action("Clear cart", () => send("clear cart")),
    );
  }
  if (order) track(order);
}
async function lines(res, fn) {
  let buf = "";
  for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
    const parts = (buf + chunk).split("\n");
    buf = parts.pop();
    parts.forEach(fn);
  }
}
async function send(message, fromVoice = false) {
  if (busy || !message.trim()) return;
  if (!fromVoice) interrupt();
  controls?.remove();
  if (
    /^(yes|haan|ha|yes please)[.!?]*$/i.test(message.trim()) &&
    !$("welcome").hidden
  )
    message = "preview";
  busy = true;
  $("send").disabled = true;
  $("ask").value = "";
  append(el("div", message, "bubble mine"));
  let reply, trace;
  const thinking = append(el("div", "Let me check…", "bubble"));
  try {
    await lines(
      await api("chat", { message, gemini: $("ai").checked }),
      (line) => {
        const e = JSON.parse(line);
        if (e.engine) {
          thinking.before(el("small", e.engine));
          return;
        }
        if (e.tool) {
          if (!trace) {
            trace = el("details", "");
            trace.append(el("summary", "View Genie’s steps"));
            thinking.before(trace);
          }
          trace.append(
            el(
              "div",
              "↳ " + e.tool.replaceAll("_", " ") + " " + JSON.stringify(e.args),
            ),
          );
          return;
        }
        if (!reply) {
          reply = thinking;
          reply.textContent = "";
        }
        reply.textContent += e.token;
        $("thread").scrollTop = $("thread").scrollHeight;
      },
    );
    if (!reply) throw Error("No response. Please try again.");
    const answer = reply.textContent.trim();
    const preview = /Say yes/i.test(answer);
    controls = append(el("div", "", "controls"));
    if (answer.endsWith("first or second?"))
      controls.append(
        action("First", () => send("first")),
        action("Second", () => send("second")),
      );
    if (answer.endsWith("add it to your cart?"))
      controls.append(action("Add to cart", () => send("add it")));
    if (preview)
      controls.append(
        action(
          answer.includes("review again")
            ? "Yes, review again"
            : "Yes, place order",
          () => send("yes"),
        ),
        action("No, keep cart", () => send("no")),
      );
    if (window.speechSynthesis)
      controls.append(action("Read aloud", () => voice.replay(answer)));
    $("thread").scrollTop = $("thread").scrollHeight;
    await refresh();
    if (fromVoice)
      voice.reply(
        answer,
        preview ||
          answer.endsWith("?") ||
          ($("ai").checked && !answer.startsWith("Order placed")),
      );
  } catch (e) {
    if (!reply) thinking.remove();
    interrupt();
    append(el("div", e.message, "bubble"));
  } finally {
    busy = false;
    $("send").disabled = false;
    if (!fromVoice && !window.matchMedia("(pointer: coarse)").matches)
      $("ask").focus();
  }
}
$("composer").onsubmit = (e) => {
  e.preventDefault();
  send($("ask").value);
};
document
  .querySelectorAll("[data-msg]")
  .forEach((b) => (b.onclick = () => send(b.dataset.msg)));
$("fresh").onclick = async () => {
  if (!busy) {
    interrupt();
    await api("reset", {});
    $("thread").replaceChildren($("welcome"));
    $("welcome").hidden = false;
  }
};
$("talk").onclick = $("voice").onclick = () => {
  if (voice.active) return voice.stop();
  if (busy || !profile)
    return ($("voiceStatus").textContent =
      "Please wait for Genie to finish loading.");
  voice.start(
    $("welcome").hidden ? "" : "Hi, I’m Genie. What would you like to order?",
  );
};
$("ask").oninput = () => {
  if (voice.active) voice.stop();
};
document.addEventListener("visibilitychange", () => {
  if (document.hidden && voice.active) voice.stop();
});
window.addEventListener("pagehide", () => {
  if (voice.active) voice.stop();
});
for (const a of [
  "peanut",
  "tree_nut",
  "egg",
  "dairy",
  "soy",
  "shellfish",
  "gluten",
]) {
  const l = el("label", a.replace("_", " ")),
    i = el("input", "");
  i.type = "checkbox";
  i.name = "allergens";
  i.value = a;
  l.prepend(i);
  $("allergies").append(l);
}
function openForm(settings) {
  if (voice.active) voice.stop();
  $("error").textContent = "";
  $("settings").hidden = !settings;
  $("login").hidden = settings;
  for (const i of $("settings").elements)
    if (i.name) {
      if (i.type === "checkbox")
        i.checked = profile.allergens.includes(i.value);
      else i.value = profile[i.name] ?? "";
    }
  $("dialog").showModal();
}
$("prefs").onclick =
  $("edit").onclick =
  $("locationBtn").onclick =
    () => openForm(true);
$("close").onclick = () => $("dialog").close();
$("settings").onsubmit = async (e) => {
  e.preventDefault();
  const form = new FormData(e.target),
    p = Object.fromEntries(form);
  p.allergens = form.getAll("allergens");
  for (const k of ["lat", "lng", "budget"])
    if (p[k] === "") delete p[k];
    else p[k] = Number(p[k]);
  try {
    await api("profile", p, "PUT");
    await refresh();
    $("dialog").close();
    $("fresh").click();
  } catch (e) {
    $("error").textContent = e.message;
  }
};
$("account").textContent = localStorage.member ? "Sign out" : "Sign in";
$("account").onclick = async () => {
  if (!localStorage.member) return openForm(false);
  await api("logout", {});
  localStorage.clear();
  location.reload();
};
$("login").onsubmit = async (e) => {
  e.preventDefault();
  try {
    localStorage.token = (
      await api(e.submitter.value, {
        ...profile,
        ...Object.fromEntries(new FormData(e.target)),
      })
    ).token;
    localStorage.member = "yes";
    location.reload();
  } catch (e) {
    $("error").textContent = e.message;
  }
};
fetch("/api/features")
  .then((r) => r.json())
  .then((features) => {
    $("aiLabel").hidden = !features.gemini;
  })
  .catch(() => {});
try {
  if (!token)
    token = localStorage.token = (
      await api("eval/token", { diet: "veg", city: "Bengaluru" })
    ).token;
  await refresh();
  let previous;
  for (;;) {
    try {
      await lines(await api("events"), (l) => {
        if (l.startsWith("data: ")) {
          const o = JSON.parse(l.slice(6));
          track(o);
          if (previous !== o.status && o.status !== "PLACED")
            append(
              el(
                "div",
                "Order update · " + o.status.replaceAll("_", " "),
                "bubble",
              ),
            );
          previous = o.status;
        }
      });
    } catch {}
    await new Promise((r) => setTimeout(r, 3000));
  }
} catch (e) {
  append(el("div", e.message, "bubble"));
}
