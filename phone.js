// The sales of all stores on a phone, and what can be changed from there. It talks to nobody but Gumroad's official API.
import { GumroadApi } from "./api.js";
import { SHORTEST, samePassword } from "./lock.js";
import { Problem, agree, amount, api, chooseShop, current, describe, draw, dropStore, forget, h, hasPassword, isLocked, keepStore, load, lock, mayChange, money, named, notNow, openView, readPage, save, saveStores, say, screen, setPassword, sheet, shownStores, state, tell, unlock, work } from "./core.js";
import { allDays, change, readStore, totals } from "./digest.js";
import { managePages, manageView } from "./manage.js";
import { jobCard, productPages, productsView, resetList } from "./products.js";
import { salePages, salesView } from "./sales.js";
import { agoText, dateText, isEnglish, setLanguage, t } from "./words.js";

const $ = (selector) => document.querySelector(selector);
const STALE = 60e3;
const LOCK_AFTER = 5 * 60e3;

// ---------- reading ----------

/** Reads every store. One that can't be read keeps what was read before. */
const refresh = () =>
  work(async () => {
    await Promise.all(state.stores.map(async (store) => {
      const { host } = store;
      try {
        const digest = await readStore(api(host));
        if (store.full === undefined) {
          store.full = await api(host).mayChange();
          await saveStores();
        }
        if (!state.stores.includes(store)) return; // removed meanwhile
        state.digests[host] = digest;
        delete state.errors[host];
      } catch (error) {
        if (!isLocked()) state.errors[host] = describe(error);
      }
    }));
    if (!isLocked()) save("digests", state.digests);
  });
const isStale = () => state.stores.length > 0 && !isLocked() && !state.job && Date.now() - Math.min(...state.stores.map(({ host }) => state.digests[host]?.read ?? 0)) > STALE;
const readable = (stores = shownStores()) => stores.map(({ host }) => state.digests[host]).filter(Boolean);

// ---------- stores and the password ----------

/** Asks for a new password. true once it is set. */
const askPassword = (title, text) => sheet({
  title, body: h("p", {}, text),
  fields: [{ id: "first", type: "password", label: t("رمز تازه"), hint: t("حداقل {n} حرف یا عدد؛ هر چه طولانی‌تر، امن‌تر", { n: SHORTEST }) }, { id: "second", type: "password", label: t("تکرار رمز") }],
  action: t("گذاشتن رمز"),
  run: async ({ first, second }) => {
    if (first.length < SHORTEST) throw new Problem(t("رمز باید حداقل {n} حرف یا عدد باشد.", { n: SHORTEST }));
    if (!samePassword(first, second)) throw new Problem(t("دو رمز یکی نیستند."));
    await setPassword(first);
    return true;
  },
});
const WHY_PASSWORD = "با کلید Full access می‌شود فروشگاه را عوض کرد؛ برای همین کلیدها با این رمز روی گوشی قفل می‌شوند. رمز را هر بار که صفحه را باز می‌کنید می‌خواهد و جایی ذخیره نمی‌شود.";

function addStore(event) {
  event.preventDefault();
  const token = $("#token").value.trim();
  if (!token || state.busy) return;
  return work(async () => {
    const reader = new GumroadApi(token);
    const digest = await readStore(reader);
    const full = await reader.mayChange();
    if (full && !hasPassword() && !(await askPassword(t("یک رمز برای این صفحه بگذارید"), t(WHY_PASSWORD)))) throw new Problem(t("بدون رمز، کلید Full access ذخیره نمی‌شود."));
    const { host, name } = digest;
    await keepStore({ host, name, full }, token);
    state.digests[host] = digest;
    delete state.errors[host];
    save("digests", state.digests);
    $("#token").value = "";
    state.view = "home";
    history.replaceState({ ...history.state, view: "home", page: null }, "");
    say(full ? t("«{name}» اضافه شد.", { name }) : t("«{name}» اضافه شد؛ فقط برای دیدن.", { name }));
  });
}
async function removeStore({ host, name }) {
  if (notNow() || !(await agree({ title: t("«{name}» از این گوشی حذف شود؟ در Gumroad چیزی عوض نمی‌شود.", { name }), action: t("حذف"), danger: true }))) return;
  await dropStore(host);
  draw();
}
const eraseAll = async () => {
  if (!(await agree({ title: t("همهٔ فروشگاه‌ها از این گوشی پاک شوند؟"), body: h("p", {}, t("در Gumroad چیزی عوض نمی‌شود. بعد باید کلیدها را دوباره وارد کنید.")), action: t("پاک کن"), danger: true }))) return;
  forget();
  draw();
};
async function openLock(event) {
  event.preventDefault();
  const password = $("#password").value;
  if (!password || state.busy) return;
  await work(() => unlock(password));
  if (isLocked()) {
    $("#password").value = "";
    return $("#password").focus();
  }
  if (!state.stores.length) return;
  if (state.page) await readPage();
  if (isStale()) refresh();
}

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
  const shown = shownStores();
  const stores = readable();
  if (!stores.length) return state.busy ? null : shown.map(({ host }) => state.errors[host] && h("p", { class: "card bad" }, state.errors[host]));
  const days = allDays(stores);
  const sum = totals(days);
  const best = stores.flatMap(({ best }) => best).sort((a, b) => b.cents - a.cents).slice(0, 8);
  return [
    jobCard(),
    h("section", { class: "card hero" },
      h("div", { class: "muted" }, t("امروز")), h("div", { class: "huge", id: "today" }, amount(sum.today.cents)), h("div", {}, t("{n} فروش", { n: sum.today.units })),
      h("div", { class: "small muted" }, t("دیروز"), ": ", amount(sum.yesterday.cents), " · ", t("{n} فروش", { n: sum.yesterday.units }))),
    h("div", { class: "tiles" }, tile(t("۷ روز"), sum.week, sum.weekBefore), tile(t("۳۰ روز"), sum.month, sum.monthBefore)),
    chart(days.slice(-30)),
    h("section", { class: "card", id: "stores" }, h("h2", {}, t("فروشگاه‌ها")), shown.map(({ host, name }) => {
      const digest = state.digests[host];
      const own = digest && totals(digest.days);
      return h(shown.length > 1 ? "button" : "div", { class: "line row", onclick: shown.length > 1 && (() => pickShop(host)) },
        h("div", { class: "between" }, h("b", {}, h("bdi", {}, name)), own && amount(own.today.cents, { class: "strong" })),
        own && h("div", { class: "small muted" }, t("۷ روز"), ": ", amount(own.week.cents), " · ", t("۳۰ روز"), ": ", amount(own.month.cents)),
        digest?.payout && h("div", { class: "small muted" }, t("پرداخت بعدی: {amount} در {date}", { amount: `\u2068${digest.payout.amount} ${digest.payout.currency}\u2069`, date: dateText(digest.payout.date) })),
        state.errors[host] && h("div", { class: "small bad" }, state.errors[host]));
    })),
    h("section", { class: "card" }, h("h2", {}, t("پرفروش‌های ۳۰ روز")),
      best.length ? best.map(({ name, cents, units }) => h("div", { class: "line between" }, h("span", { class: "grow" }, named(name)), h("span", { class: "end" }, amount(cents, { class: "strong" }), h("div", { class: "small muted" }, t("{n} فروش", { n: units }))))) : h("p", { class: "muted" }, t("در ۳۰ روز اخیر فروشی نبوده."))),
  ];
}

function settingsView() {
  const unprotected = state.stores.some(({ full }) => full) && !hasPassword();
  return [
    unprotected && h("section", { class: "card", id: "unprotected" }, h("p", {}, t("یکی از کلیدها اجازهٔ تغییر دارد. تا رمز نگذارید، دکمه‌های تغییر نشان داده نمی‌شوند.")), h("button", { class: "primary wide", onclick: protect }, t("گذاشتن رمز"))),
    h("form", { class: "card", id: "add", onsubmit: addStore },
      h("h2", {}, state.stores.length ? t("افزودن فروشگاه دیگر") : t("یک فروشگاه اضافه کنید")),
      h("ol", {},
        h("li", {}, t("در همین گوشی وارد حساب Gumroad شوید و این صفحه را باز کنید:"), " ", h("a", { href: "https://gumroad.com/settings/advanced", target: "_blank", rel: "noopener", dir: "ltr" }, "gumroad.com/settings/advanced")),
        h("li", {}, t("پایین صفحه، در بخش Applications، یک برنامه با نام دلخواه و آدرس http://127.0.0.1 بسازید (Create application).")),
        h("li", {}, t("برای دیدن و تغییر دادن، Full access را انتخاب کنید؛ برای فقط دیدن، Read only. بعد Generate access token را بزنید.")),
        h("li", {}, t("کلید را کپی کنید و اینجا بگذارید."))),
      h("input", { id: "token", type: "password", dir: "ltr", autocomplete: "off", autocapitalize: "off", spellcheck: false, placeholder: t("کلید (Access token)"), "aria-label": t("کلید (Access token)"), disabled: state.busy }),
      h("button", { class: "primary wide", disabled: state.busy }, t("افزودن")),
      h("p", { class: "small muted" }, t("کلید فقط روی همین گوشی می‌ماند و فقط به خود Gumroad فرستاده می‌شود. آن را به کسی ندهید؛ با کلید Full access می‌شود محصول را حذف کرد یا پول خریدار را برگرداند."))),
    state.stores.length > 0 && h("section", { class: "card", id: "my-stores" }, h("h2", {}, t("فروشگاه‌ها")), state.stores.map((store) => h("div", { class: "line between" },
      h("span", { class: "grow" }, named(store.name), h("div", { class: "small muted" }, h("bdi", {}, store.host), " · ", mayChange(store) ? t("دیدن و تغییر") : t("فقط دیدن"))), h("button", { onclick: () => removeStore(store) }, t("حذف"))))),
    hasPassword() && h("section", { class: "card menu", id: "password-card" }, h("button", { id: "lock", onclick: () => notNow() || lock() }, t("قفل کردن")), h("button", { id: "new-password", onclick: async () => { if (!notNow() && (await askPassword(t("رمز تازه"), t("از این به بعد با رمز تازه باز می‌شود.")))) tell(t("رمز عوض شد.")); } }, t("عوض کردن رمز"))),
    h("section", { class: "card small" },
      h("p", {}, t("برای داشتن آیکن روی صفحهٔ گوشی: در منوی مرورگر «Add to Home screen» را بزنید.")),
      h("p", {}, t("برای اعلان هر فروش، برنامهٔ رسمی Gumroad را هم نصب کنید.")),
      h("p", {}, t("گوشی گم شد؟ همان Application را در Gumroad پاک کنید تا کلید از کار بیفتد.")),
      h("button", { id: "language", onclick: () => { save("language", isEnglish() ? "fa" : "en"); setLanguage(load("language")); state.result = null; tell(""); } }, isEnglish() ? "فارسی" : "English")),
  ];
}
async function protect() {
  if (await askPassword(t("یک رمز برای این صفحه بگذارید"), t(WHY_PASSWORD))) tell(t("رمز گذاشته شد."));
}

const lockView = () => h("form", { class: "card", id: "unlock", onsubmit: openLock }, h("h2", {}, t("صفحه قفل است")),
  h("input", { id: "password", type: "password", dir: "ltr", autocomplete: "off", placeholder: t("رمز"), "aria-label": t("رمز"), disabled: state.busy }), h("button", { class: "primary wide", disabled: state.busy }, t("باز کردن قفل")),
  h("button", { type: "button", id: "forgot", class: "plain", onclick: eraseAll }, t("رمز را فراموش کرده‌ام")));

const chooser = () => h("section", { class: "card menu", id: "chooser" }, h("h2", {}, t("کدام فروشگاه؟")), state.stores.map(({ host, name }) => h("button", { onclick: () => pickShop(host) }, h("bdi", {}, name))));

/** one: shows a single store, so it is always clear what a change is made to. */
const VIEWS = { home: ["خلاصه", homeView], sales: ["فروش‌ها", salesView], products: ["محصول‌ها", productsView, "one"], manage: ["مدیریت", manageView, "one"], settings: ["تنظیمات", settingsView] };
Object.assign(screen.pages, productPages, managePages, salePages);

function pickShop(host) {
  if (notNow()) return;
  chooseShop(host);
  resetList();
  state.find = null;
  state.day = null;
  say("");
  if (host && managePages[state.page?.name]) {
    // The same page of the other store. As a new object, so a late answer of the first one isn't shown here.
    Object.assign(state, { page: { ...state.page }, data: null });
    return readPage();
  }
  if (state.page) return openView(state.view);
  draw();
  scrollTo(0, 0);
}
function show(view) {
  if (view === "sales") {
    // What came since the last look is marked until the page is left.
    state.fresh = state.seen || Infinity;
    state.seen = Math.max(state.seen, ...readable(state.stores).flatMap(({ sales }) => sales.map(({ time }) => time)), 0);
    save("seen", state.seen);
  }
  openView(view);
}

function pageView() {
  const page = screen.pages[state.page.name];
  return [
    h("div", { class: "between top" }, h("h2", {}, t(page.title)), h("button", { id: "back", class: "plain", onclick: () => history.back() }, t("بازگشت"))),
    state.data ? page.draw(state.data, state.page) : h("p", { class: "card muted" }, state.loading ? t("در حال خواندن…") : [t("خوانده نشد."), " ", h("button", { onclick: () => { say(""); readPage(); } }, t("دوباره"))]),
  ];
}

screen.draw = () => {
  const typing = document.activeElement?.closest("main") && document.activeElement.id ? { id: document.activeElement.id, value: document.activeElement.value, at: document.activeElement.selectionStart } : null;
  const typed = ["token", "password", "find"].map((id) => [id, $(`main #${id}`)?.value]);
  const open = !!$("main details")?.open;
  const locked = isLocked();
  const view = state.stores.length ? state.view : "settings";
  const one = VIEWS[view][2] === "one" && !current();
  const stores = readable();
  const oldest = Math.min(...stores.map(({ read }) => read));
  const waiting = state.seen ? readable(state.stores).flatMap(({ sales }) => sales).filter(({ time }) => time > state.seen).length : 0;
  document.title = t("فروش من");
  $("header").replaceChildren(...[
    h("div", { class: "grow" }, h("h1", {}, t("فروش من")), h("div", { class: "small muted", id: "status" }, state.busy ? t("در حال خواندن…") : stores.length && !locked ? t("خوانده شد: {when}", { when: agoText(oldest) }) : "")),
    state.stores.length > 0 && !locked && h("button", { id: "refresh", disabled: state.busy || !!state.job, onclick: () => { refresh(); if (state.page) readPage(); } }, t("تازه کردن")),
    state.stores.length > 1 && !locked && view !== "settings" && h("select", { id: "shop", "aria-label": t("انتخاب فروشگاه"), disabled: !!state.job, onchange: (event) => pickShop(event.target.value) },
      h("option", { value: "", selected: !current() }, t("همهٔ فروشگاه‌ها")), state.stores.map(({ host, name }) => h("option", { value: host, selected: host === current()?.host }, name))),
  ].filter(Boolean));
  const body = locked ? lockView() : state.page && state.stores.length ? pageView() : one ? chooser() : VIEWS[view][1]();
  $("main").replaceChildren(...[state.message && h("p", { id: "message", class: state.bad ? "card bad" : "card", role: "status" }, state.message), body].flat(4).filter(Boolean));
  $("body > nav").hidden = locked || !state.stores.length;
  $("body > nav").replaceChildren(...Object.entries(VIEWS).map(([key, [name]]) => h("button", { "data-view": key, "aria-current": key === view ? "page" : null, onclick: () => show(key) }, t(name), key === "sales" && waiting && view !== "sales" ? h("b", { class: "badge" }, waiting) : null)));
  for (const [id, value] of typed) if (value && $(`main #${id}`) && !$(`main #${id}`).value) $(`main #${id}`).value = value;
  if (open && $("main details")) $("main details").open = true;
  const field = typing && $(`main #${CSS.escape(typing.id)}`);
  if (!field) return;
  field.focus({ preventScroll: true });
  if (typeof typing.at === "number") field.setSelectionRange(typing.at, typing.at);
};

// ---------- start ----------

Object.assign(state, { view: VIEWS[history.state?.view] ? history.state.view : "home", page: screen.pages[history.state?.page?.name] ? history.state.page : null });
draw();
if (state.page) readPage();
if (isStale()) refresh();
let away = 0;
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    away = Date.now();
    return;
  }
  if (away && Date.now() - away > LOCK_AFTER && !state.job && hasPassword() && !isLocked()) return lock();
  if (isStale()) refresh();
  // Files are added on Gumroad's own page; back from there, a draft shows them.
  if (state.page?.name === "product" && state.data?.product.published === false && !state.job && !state.busy && !isLocked() && !$("dialog")) readPage();
});
setInterval(() => { if (!document.hidden && isStale()) refresh(); }, 5 * 60e3);
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
