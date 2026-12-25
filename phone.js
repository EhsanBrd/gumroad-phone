// Sales of all stores on a phone. It only reads, and talks to nobody but Gumroad's official API.
import { ApiError, GumroadApi } from "./api.js";
import { allDays, change, identity, readStore, totals } from "./digest.js";
import { agoText, dateText, isEnglish, setLanguage, t } from "./words.js";

const $ = (selector) => document.querySelector(selector);
const load = (key, none) => {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? none;
  } catch {
    return none;
  }
};
const save = (key, value) => localStorage.setItem(key, JSON.stringify(value));

const state = {
  view: "home",
  stores: load("stores", []), // [{ host, name, token }]
  digests: load("digests", {}), // host -> see readStore()
  errors: {}, // host -> why it couldn't be read
  seen: load("seen", 0), // when the sales were last looked at
  day: null, // the tapped bar
  busy: false, message: "", bad: false,
  shop: "", products: {}, query: "", // products: host -> list, read when asked for
};
setLanguage(load("language", "fa"));

function h(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith("on")) element.addEventListener(key.slice(2), value);
    else if (key in element && !["list", "dir"].includes(key)) element[key] = value;
    else element.setAttribute(key, value === true ? "" : value);
  }
  element.append(...children.flat(3).filter((child) => child !== null && child !== undefined && child !== false && child !== ""));
  return element;
}

const money = (cents) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: cents % 100 ? 2 : 0 });
const amount = (cents, props = {}) => h("bdi", props, money(cents));
const named = (name) => h("div", {}, h("bdi", {}, name)); // keeps an English name on the reading side

const ERRORS = {
  token: "Gumroad این کلید را قبول نکرد. کلید تازه‌ای بسازید.", scope: "این کلید اجازهٔ دیدن فروش را ندارد. در Gumroad گزینهٔ Read only را انتخاب کنید.",
  rate: "Gumroad موقتاً درخواست‌ها را محدود کرده است. چند دقیقه بعد دوباره امتحان کنید.", offline: "به Gumroad وصل نشد. اینترنت را بررسی کنید.",
};
function describe(error) {
  if (!(error instanceof ApiError)) console.error(error);
  if (error.code === "refused") return t("Gumroad جواب داد: {text}", { text: error.text });
  return t(ERRORS[error.code] ?? "جواب Gumroad قابل خواندن نبود.");
}
const say = (message, bad = false) => Object.assign(state, { message, bad });

async function work(job) {
  if (state.busy) return;
  state.busy = true;
  say("");
  draw();
  try {
    await job();
  } catch (error) {
    say(describe(error), true);
  }
  state.busy = false;
  draw();
}

/** Reads every store. One that can't be read keeps what was read before. */
const refresh = () =>
  work(async () => {
    await Promise.all(state.stores.map(async ({ host, token }) => {
      try {
        const digest = await readStore(new GumroadApi(token));
        if (!state.stores.some((store) => store.host === host)) return; // removed meanwhile
        state.digests[host] = digest;
        delete state.errors[host];
      } catch (error) {
        state.errors[host] = describe(error);
      }
    }));
    save("digests", state.digests);
  });

const readable = () => state.stores.map(({ host }) => state.digests[host]).filter(Boolean);

function addStore(event) {
  event.preventDefault();
  const token = $("#token").value.trim();
  if (!token || state.busy) return;
  return work(async () => {
    const digest = await readStore(new GumroadApi(token));
    const { host, name } = digest;
    state.stores = [...state.stores.filter((store) => store.host !== host), { host, name, token }];
    state.digests[host] = digest;
    delete state.errors[host];
    save("stores", state.stores);
    save("digests", state.digests);
    say(t("«{name}» اضافه شد.", { name }));
    state.view = "home";
  });
}

function removeStore({ host, name }) {
  if (!confirm(t("«{name}» از این گوشی حذف شود؟ در Gumroad چیزی عوض نمی‌شود.", { name }))) return;
  state.stores = state.stores.filter((store) => store.host !== host);
  for (const list of [state.digests, state.products, state.errors]) delete list[host];
  save("stores", state.stores);
  save("digests", state.digests);
  draw();
}

const shopOf = () => state.stores.find(({ host }) => host === state.shop) ?? state.stores[0];
const readProducts = () =>
  work(async () => {
    const { host, token } = shopOf();
    const products = await new GumroadApi(token).products();
    state.products[host] = products.map(({ name, published, formatted_price, sales_count, short_url }) => ({ name, published, price: formatted_price ?? "", sales: sales_count, url: /^https:\/\//.test(short_url) ? short_url : "" }));
  });

// ---------- views ----------

const compared = (now, before) => {
  const percent = change(now.cents, before.cents);
  return percent === null ? null : h("div", { class: percent < 0 ? "small bad" : "small good" }, h("bdi", {}, `${percent < 0 ? "▼" : "▲"} ${Math.abs(percent)}%`));
};
const tile = (title, now, before) =>
  h("div", { class: "card tile" }, h("div", { class: "small muted" }, title), h("div", { class: "big" }, amount(now.cents)), h("div", { class: "small muted" }, t("{n} فروش", { n: now.units })), before && compared(now, before));

function chart(days) {
  const most = Math.max(...days.map(({ cents }) => cents), 1);
  const shown = days[state.day ?? days.length - 1];
  return h("section", { class: "card" },
    h("h2", {}, t("فروش ۳۰ روز اخیر")),
    h("p", { id: "day", class: "small" }, dateText(shown.date, { weekday: "long", day: "numeric", month: "long" }), ": ", amount(shown.cents, { class: "strong" }), " · ", t("{n} فروش", { n: shown.units })),
    h("div", { class: "bars", dir: "ltr" }, days.map(({ date, cents, units }, i) => {
      const bar = h("i", {});
      bar.style.height = cents > 0 ? `max(3px, ${(cents / most) * 100}%)` : "1px";
      return h("button", { class: i === (state.day ?? days.length - 1) ? "slot on" : "slot", "aria-label": `${dateText(date)}: ${money(cents)}, ${t("{n} فروش", { n: units })}`, onclick: () => { state.day = i; draw(); } }, bar);
    })),
    h("div", { class: "ends small muted", dir: "ltr" }, h("bdi", {}, dateText(days[0].date)), h("bdi", {}, t("امروز"))),
    h("details", {}, h("summary", { class: "small" }, t("همهٔ روزها")),
      h("table", {}, h("thead", {}, h("tr", {}, [t("روز"), t("درآمد"), t("تعداد")].map((title) => h("th", {}, title)))),
        h("tbody", {}, [...days].reverse().map(({ date, cents, units }) => h("tr", {}, h("td", {}, dateText(date)), h("td", {}, amount(cents)), h("td", {}, units)))))));
}

function homeView() {
  const stores = readable();
  if (!stores.length) return state.busy ? null : Object.entries(state.errors).map(([, text]) => h("p", { class: "card bad" }, text));
  const days = allDays(stores);
  const sum = totals(days);
  const best = stores.flatMap(({ best }) => best).sort((a, b) => b.cents - a.cents).slice(0, 8);
  return [
    h("section", { class: "card hero" },
      h("div", { class: "muted" }, t("امروز")), h("div", { class: "huge", id: "today" }, amount(sum.today.cents)), h("div", {}, t("{n} فروش", { n: sum.today.units })),
      h("div", { class: "small muted" }, t("دیروز"), ": ", amount(sum.yesterday.cents), " · ", t("{n} فروش", { n: sum.yesterday.units }))),
    h("div", { class: "tiles" }, tile(t("۷ روز"), sum.week, sum.weekBefore), tile(t("۳۰ روز"), sum.month, sum.monthBefore)),
    chart(days.slice(-30)),
    h("section", { class: "card", id: "stores" }, h("h2", {}, t("فروشگاه‌ها")), state.stores.map(({ host, name }) => {
      const digest = state.digests[host];
      const own = digest && totals(digest.days);
      return h("div", { class: "line" },
        h("div", { class: "between" }, h("b", {}, h("bdi", {}, name)), own && amount(own.today.cents, { class: "strong" })),
        own && h("div", { class: "small muted" }, t("۷ روز"), ": ", amount(own.week.cents), " · ", t("۳۰ روز"), ": ", amount(own.month.cents)),
        digest?.payout && h("div", { class: "small muted" }, t("پرداخت بعدی: {amount} در {date}", { amount: `\u2068${digest.payout.amount} ${digest.payout.currency}\u2069`, date: dateText(digest.payout.date) })),
        state.errors[host] && h("div", { class: "small bad" }, state.errors[host]));
    })),
    h("section", { class: "card" }, h("h2", {}, t("پرفروش‌های ۳۰ روز")),
      best.length ? best.map(({ name, cents, units }) => h("div", { class: "line between" }, h("span", { class: "grow" }, named(name)), h("span", { class: "end" }, amount(cents, { class: "strong" }), h("div", { class: "small muted" }, t("{n} فروش", { n: units }))))) : h("p", { class: "muted" }, t("در ۳۰ روز اخیر فروشی نبوده."))),
  ];
}

function salesView() {
  const several = state.stores.length > 1;
  const sales = readable().flatMap(({ host, sales }) => sales.map((sale) => ({ ...sale, store: state.stores.find((store) => store.host === host).name }))).sort((a, b) => b.time - a.time).slice(0, 60);
  return h("section", { class: "card", id: "sales" }, h("h2", {}, t("آخرین فروش‌ها")),
    sales.length ? sales.map(({ name, cents, country, time, refunded, store }) => h("div", { class: "line between" },
      h("span", { class: "grow" }, named(name), h("div", { class: "small muted" }, [agoText(time), country, several ? store : ""].filter(Boolean).map((text, i) => [i ? " · " : "", h("bdi", {}, text)]))),
      h("span", { class: "end" }, cents ? amount(cents, { class: refunded ? "gone" : "strong" }) : t("رایگان"),
        refunded ? h("div", { class: "small bad" }, t("برگشت خورده")) : time > state.fresh ? h("div", { class: "small good" }, t("تازه")) : null))) : h("p", { class: "muted" }, t("هنوز فروشی نیست.")));
}

function productsView() {
  const shop = shopOf();
  const products = state.products[shop.host];
  const found = products?.filter(({ name }) => name.toLowerCase().includes(state.query.toLowerCase()));
  return h("section", { class: "card", id: "products" },
    state.stores.length > 1 && h("select", { id: "shop", "aria-label": t("انتخاب فروشگاه"), onchange: (event) => { state.shop = event.target.value; draw(); } }, state.stores.map(({ host, name }) => h("option", { value: host, selected: host === shop.host }, name))),
    products
      ? [
          h("input", { id: "query", type: "search", dir: "auto", placeholder: t("جست‌وجو"), "aria-label": t("جست‌وجو"), value: state.query, oninput: (event) => { state.query = event.target.value; draw(); } }),
          h("p", { class: "small muted" }, t("{n} محصول", { n: found.length })),
          found.slice(0, 200).map(({ name, published, price, sales, url }) => h("div", { class: "line between" },
            h("span", { class: "grow" }, named(name), h("div", { class: "small muted" }, published ? t("منتشر") : h("span", { class: "bad" }, t("منتشر نشده")), sales === undefined ? "" : [" · ", t("{n} فروش", { n: sales })])),
            h("span", { class: "end" }, h("bdi", { class: "strong" }, price), url && h("div", { class: "small" }, h("a", { href: url, target: "_blank", rel: "noopener" }, t("باز کردن")))))),
          !found.length && h("p", { class: "muted" }, t("چیزی پیدا نشد.")),
        ]
      : h("button", { id: "read-products", class: "primary wide", disabled: state.busy, onclick: readProducts }, t("خواندن محصول‌ها")));
}

function settingsView() {
  return [
    h("form", { class: "card", id: "add", onsubmit: addStore },
      h("h2", {}, state.stores.length ? t("افزودن فروشگاه دیگر") : t("یک فروشگاه اضافه کنید")),
      h("ol", {},
        h("li", {}, t("در همین گوشی وارد حساب Gumroad شوید و این صفحه را باز کنید:"), " ", h("a", { href: "https://gumroad.com/settings/advanced", target: "_blank", rel: "noopener", dir: "ltr" }, "gumroad.com/settings/advanced")),
        h("li", {}, t("پایین صفحه، در بخش Applications، یک برنامه با نام دلخواه و آدرس http://127.0.0.1 بسازید (Create application).")),
        h("li", {}, t("گزینهٔ Read only را انتخاب کنید و Generate access token را بزنید.")),
        h("li", {}, t("کلید را کپی کنید و اینجا بگذارید."))),
      h("input", { id: "token", type: "password", dir: "ltr", autocomplete: "off", autocapitalize: "off", spellcheck: false, placeholder: t("کلید (Access token)"), "aria-label": t("کلید (Access token)"), disabled: state.busy }),
      h("button", { class: "primary wide", disabled: state.busy }, t("افزودن")),
      h("p", { class: "small muted" }, t("کلید فقط روی همین گوشی می‌ماند و فقط به خود Gumroad فرستاده می‌شود. با کلید Read only نمی‌شود محصول یا قیمتی را عوض کرد، ولی فروش‌ها و خریدارها دیده می‌شوند؛ آن را به کسی ندهید."))),
    state.stores.length > 0 && h("section", { class: "card", id: "my-stores" }, h("h2", {}, t("فروشگاه‌ها")), state.stores.map((store) => h("div", { class: "line between" },
      h("span", { class: "grow" }, named(store.name), h("div", { class: "small muted" }, h("bdi", {}, store.host))), h("button", { onclick: () => removeStore(store) }, t("حذف"))))),
    h("section", { class: "card small" },
      h("p", {}, t("برای داشتن آیکن روی صفحهٔ گوشی: در منوی مرورگر «Add to Home screen» را بزنید.")),
      h("p", {}, t("برای تغییر دادن فروشگاه یا اعلان هر فروش، برنامهٔ رسمی Gumroad را هم نصب کنید.")),
      h("p", {}, t("گوشی گم شد؟ همان Application را در Gumroad پاک کنید تا کلید از کار بیفتد.")),
      h("button", { id: "language", onclick: () => { save("language", isEnglish() ? "fa" : "en"); setLanguage(load("language")); say(""); draw(); } }, isEnglish() ? "فارسی" : "English")),
  ];
}

const VIEWS = { home: ["خلاصه", homeView], sales: ["فروش‌ها", salesView], products: ["محصول‌ها", productsView], settings: ["تنظیمات", settingsView] };

function show(view) {
  if (view === "sales") {
    // What came since the last look is marked until the page is left.
    state.fresh = state.seen || Infinity;
    state.seen = Math.max(state.seen, ...readable().flatMap(({ sales }) => sales.map(({ time }) => time)), 0);
    save("seen", state.seen);
  }
  state.view = view;
  say("");
  draw();
  scrollTo(0, 0);
}

function draw() {
  const active = document.activeElement?.id === "query" ? $("#query").selectionStart : null;
  const typed = $("#token")?.value ?? "";
  const open = !!$("main details")?.open;
  const view = state.stores.length ? state.view : "settings";
  const stores = readable();
  const oldest = Math.min(...stores.map(({ read }) => read));
  const since = Math.max(state.seen, 0);
  const waiting = since ? stores.flatMap(({ sales }) => sales).filter(({ time }) => time > since).length : 0;
  document.title = t("فروش من");
  $("header").replaceChildren(...[
    h("div", { class: "grow" }, h("h1", {}, t("فروش من")), h("div", { class: "small muted", id: "status" }, state.busy ? t("در حال خواندن…") : stores.length ? t("خوانده شد: {when}", { when: agoText(oldest) }) : "")),
    state.stores.length > 0 && h("button", { id: "refresh", disabled: state.busy, onclick: refresh }, t("تازه کردن")),
  ].filter(Boolean));
  $("main").replaceChildren(...[state.message && h("p", { id: "message", class: state.bad ? "card bad" : "card", role: "status" }, state.message), VIEWS[view][1]()].flat(2).filter(Boolean));
  $("nav").hidden = !state.stores.length;
  $("nav").replaceChildren(...Object.entries(VIEWS).map(([key, [name]]) => h("button", { "data-view": key, "aria-current": key === view ? "page" : null, onclick: () => show(key) }, t(name), key === "sales" && waiting && view !== "sales" ? h("b", { class: "badge" }, waiting) : null)));
  if (typed && $("#token")) $("#token").value = typed;
  if (open && $("main details")) $("main details").open = true;
  if (active !== null && $("#query")) {
    $("#query").focus();
    $("#query").setSelectionRange(active, active);
  }
}

draw();
const stale = () => state.stores.length > 0 && Date.now() - Math.min(...state.stores.map(({ host }) => state.digests[host]?.read ?? 0)) > 60e3;
if (stale()) refresh();
document.addEventListener("visibilitychange", () => { if (!document.hidden && stale()) refresh(); });
setInterval(() => { if (!document.hidden && stale()) refresh(); }, 5 * 60e3);
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
