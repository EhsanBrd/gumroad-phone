// The products of one store: the list, changes to many of them, and the page of one.
import { applyStep, describeStep, planPrice, planPrices, priceLabel, reversed, sameAs, slim } from "./changes.js";
import { Problem, agree, api, current, describeChange, draw, facts, h, load, mayChange, named, notNow, openPage, openView, prepare, readPage, save, share, sheet, state, tell, web, work } from "./core.js";
import { DIRECTIONS, LIMITS, OTHERS, PROBLEMS, ROUNDINGS, currencySymbol, isTooLow, priceText, readAmount, readChange } from "./prices.js";
import { addPhotos, newBundle, newProduct } from "./create.js";
import { givesNothing, readPrice, readTags } from "./making.js";
import { newCode } from "./manage.js";
import { agoText, dateText, t } from "./words.js";

const SHOWN = 100;
const list = { query: "", filter: "all", picking: false, picked: new Set(), shown: SHOWN };
const FILTERS = [["all", "همهٔ محصول‌ها"], ["on", "منتشر"], ["off", "منتشر نشده"], ["bundles", "فقط باندل‌ها"], ["single", "بدون باندل‌ها"]];
const PASSES = { all: () => true, on: ({ published }) => published, off: ({ published }) => !published, bundles: ({ bundle }) => bundle, single: ({ bundle }) => !bundle };
export const WHY = { ...PROBLEMS, groups: "چند گروه نسخه یا نسخه‌های هم‌نام دارد؛ قیمتش را در خود Gumroad عوض کنید.", same: "قیمتش همین الان همین است" };

/** The products of a store as last read; reads them the first time. */
export async function productsOf(host, again = false) {
  if (again || !state.products[host]) {
    const found = await api(host).products((items) => {
      const status = document.querySelector("#reading");
      if (status) status.textContent = t("{n} محصول خوانده شد…", { n: items.length });
    });
    state.products[host] = { read: Date.now(), list: found.filter(({ deleted }) => !deleted).map(slim) };
    keep();
  }
  return state.products[host].list;
}
/** A full phone only means that the list has to be read again next time. */
function keep() {
  try {
    save("products", state.products);
  } catch {
    localStorage.removeItem("products");
  }
}
function patch(host, id, changes) {
  const product = state.products[host]?.list.find((item) => item.id === id);
  if (product) Object.assign(product, changes);
  keep();
}

/** Puts a new product at the top of the list, or its newer state. */
export function addToList(host, product) {
  const own = state.products[host];
  if (!own) return;
  own.list = [product, ...own.list.filter(({ id }) => id !== product.id)];
  keep();
}

// ---------- changes to several products ----------

/** Goes through the steps one by one. each: returns "" or why it failed. An error that concerns all of them ends it, and so does a step that the others need. */
export async function run(title, items, each, explain = describeChange) {
  const job = { title, done: 0, total: items.length, failed: [], stop: false };
  state.job = job;
  const awake = await navigator.wakeLock?.request("screen").catch(() => null);
  let end = "";
  for (const item of items) {
    draw();
    if (job.stop) break;
    try {
      const why = await each(item);
      if (why) job.failed.push({ name: item.name, text: why });
    } catch (error) {
      if (["token", "scope", "rate", "offline"].includes(error.code)) {
        end = explain(error);
        break;
      }
      job.failed.push({ name: item.name, text: explain(error) });
      if (item.needed) job.stop = "needed";
    }
    job.done++;
  }
  awake?.release().catch(() => {});
  state.job = null;
  state.result = { title, done: job.done - job.failed.length, total: job.total, failed: job.failed, end: end || (job.stop === true ? t("متوقف شد.") : "") };
  draw();
}

// The last price change stays on the phone, so it can be finished after an interruption, or taken back.
const journal = () => {
  const last = load("prices", null);
  return last && last.host === current()?.host ? last : null;
};
function runPrices(entry) {
  const { host } = entry;
  return run(entry.back ? t("برگرداندن قیمت‌ها") : t("تغییر قیمت"), entry.steps.filter(({ done }) => !done), async (step) => {
    const answer = await applyStep(api(host), step);
    step.done = answer === "done";
    step.skip = !step.done;
    save("prices", entry);
    if (!step.done) return answer === "changed" ? t("قیمتش در این فاصله عوض شده بود؛ دست نخورد.") : t("Gumroad قیمت را ذخیره نکرد.");
    const product = state.products[host]?.list.find(({ id }) => id === step.id);
    if (product) patch(host, step.id, { base: step.to.base, versions: product.versions.map((version) => ({ ...version, extra: step.to.extras[version.name] ?? version.extra })) });
    return "";
  });
}
async function startPrices(store, steps, back = false) {
  const entry = { host: store.host, time: Date.now(), back, steps };
  save("prices", entry);
  await runPrices(entry);
}
const priceLines = (steps) => h("div", { class: "scroll" }, steps.map((step) => h("div", { class: "line" }, named(step.name), h("bdi", { class: "small", dir: "ltr" }, describeStep(step)))));

function journalCard() {
  const last = journal();
  if (!last || state.job) return null;
  const waiting = last.steps.filter(({ done, skip }) => !done && !skip);
  const made = last.steps.filter(({ done }) => done);
  if (!waiting.length && (!made.length || last.back)) return null;
  const forget = () => { localStorage.removeItem("prices"); draw(); };
  return h("section", { class: "card", id: "last-prices" },
    h("p", {}, last.back ? t("برگرداندن قیمت‌ها: {n} محصول", { n: made.length }) : t("آخرین تغییر قیمت: {n} محصول، {when}", { n: made.length, when: agoText(last.time) })),
    waiting.length > 0 && h("p", { class: "bad" }, t("{n} محصول مانده است.", { n: waiting.length })),
    h("div", { class: "actions" },
      waiting.length > 0 && h("button", { class: "primary", onclick: () => notNow() || runPrices(last) }, t("ادامه")),
      made.length > 0 && !last.back && h("button", { id: "undo-prices", onclick: () => takeBack(made) }, t("برگرداندن قیمت‌ها")),
      h("button", { onclick: forget }, t("بستن"))));
}
async function takeBack(made) {
  if (notNow()) return;
  const steps = made.map(reversed);
  if (await agree({ title: t("قیمت {n} محصول به قبل برگردد؟", { n: steps.length }), body: priceLines(steps), action: t("برگردان") })) await startPrices(current(), steps, true);
}

export function stopPicking() {
  list.picking = false;
  list.picked.clear();
}
const picked = () => (state.products[current().host]?.list ?? []).filter(({ id }) => list.picked.has(id));

async function changePrice(products) {
  if (notNow()) return;
  const store = current();
  const { currency } = products[0];
  const symbol = currencySymbol(currency);
  const plan = (values) => {
    const change = readChange(values);
    return change && products.map((product) => planPrice(product, change));
  };
  const steps = await sheet({
    title: t("تغییر قیمت {n} محصول", { n: products.length }),
    fields: [
      { id: "direction", type: "select", label: t("نوع تغییر"), value: "up", options: DIRECTIONS.map(([key, text]) => [key, t(text)]) },
      { id: "percent", label: t("درصد"), mode: "decimal", when: ({ direction }) => direction !== "set" },
      { id: "rounding", type: "select", label: t("رند کردن"), value: "exact", options: ROUNDINGS.map(([key, text]) => [key, t(text)]), when: ({ direction }) => direction !== "set" },
      { id: "amount", label: t("قیمت تازه ({symbol})", { symbol }), mode: "decimal", hint: t("ارزان‌ترین نسخهٔ هر محصول این قیمت را می‌گیرد."), when: ({ direction }) => direction === "set" },
      { id: "others", type: "select", label: t("نسخه‌های گران‌تر"), value: "gap", options: OTHERS.map(([key, text]) => [key, t(text)]), when: ({ direction }) => direction === "set" },
    ],
    action: t("ادامه"),
    preview: (values) => {
      const all = plan(values);
      if (!all) return null;
      const first = all.find(({ step }) => step);
      return [
        h("p", { class: "strong" }, t("قیمت {n} محصول عوض می‌شود.", { n: all.filter(({ step }) => step).length })),
        first && h("p", { class: "small" }, t("نمونه:"), " ", h("bdi", {}, first.step.name), h("br"), h("bdi", { dir: "ltr" }, describeStep(first.step))),
        skipped(all),
      ];
    },
    run: async (values) => {
      if (values.direction === "set" && new Set(products.map((product) => product.currency)).size > 1) throw new Problem(t("محصول‌های انتخاب‌شده واحد پول یکسان ندارند؛ درصدی عوض کنید."));
      const all = plan(values);
      if (!all) throw new Problem(values.direction === "set" ? t("قیمت را مثل 7.99 بنویسید.") : t("درصد را درست بنویسید؛ حداکثر {n}.", { n: LIMITS[values.direction] }));
      const ready = all.flatMap(({ step }) => step ?? []);
      if (!ready.length) throw new Problem(t("با این تغییر، قیمت هیچ محصولی عوض نمی‌شود."));
      return (await agree({ title: t("قیمت {n} محصول در {store} عوض شود؟", { n: ready.length, store: store.name }), body: priceLines(ready), action: t("تغییر قیمت") })) ? ready : false;
    },
  });
  if (!steps) return;
  stopPicking();
  await startPrices(store, steps);
}
function skipped(all) {
  const reasons = Map.groupBy(all.filter(({ problem }) => problem), ({ problem }) => problem);
  return [...reasons].map(([problem, some]) => h("p", { class: "small muted" }, t("{n} محصول رد می‌شود: {why}", { n: some.length, why: t(WHY[problem]) })));
}

/** empty: buyers of this single product would get nothing. */
async function setPublished(products, on, empty = false) {
  if (notNow()) return;
  const store = current();
  const some = products.filter(({ published }) => published !== on);
  if (!some.length) return tell(on ? t("همهٔ این محصول‌ها منتشر هستند.") : t("هیچ‌کدام از این محصول‌ها منتشر نیستند."));
  const sure = await agree({
    title: on ? t("{n} محصول در {store} منتشر شود؟", { n: some.length, store: store.name }) : t("{n} محصول در {store} از انتشار برداشته شود؟", { n: some.length, store: store.name }),
    body: [on && empty && h("p", { class: "bad" }, t("این محصول نه فایلی دارد نه متنی برای خریدار؛ هر کس بخرد چیزی نمی‌گیرد.")), !on && h("p", {}, t("تا دوباره منتشر نشوند، کسی نمی‌تواند آن‌ها را بخرد.")), h("div", { class: "scroll" }, some.map(({ name }) => h("div", { class: "line" }, named(name))))],
    action: on ? t("منتشر کن") : t("بردار"), danger: !on,
  });
  if (!sure) return;
  stopPicking();
  await run(on ? t("انتشار") : t("برداشتن از انتشار"), some, async ({ id }) => {
    const product = await api(store.host).setPublished(id, on);
    if (!!product.published !== on) return t("Gumroad این تغییر را ذخیره نکرد.");
    patch(store.host, id, { published: on });
    return "";
  });
  if (state.page?.name === "product") await readPage();
}

/** What is being done, and how it ended. */
export function jobCard() {
  const { job, result } = state;
  if (job) {
    return h("section", { class: "card", id: "job", role: "status" }, h("p", { class: "strong" }, t("{title}: {n} از {total}", { title: job.title, n: job.done, total: job.total })), h("progress", { value: job.done, max: job.total }),
      h("p", { class: "small muted" }, t("صفحه را نبندید و گوشی را قفل نکنید.")), h("button", { id: "stop", disabled: job.stop, onclick: () => { job.stop = true; draw(); } }, t("توقف")));
  }
  if (!result) return null;
  return h("section", { class: result.end || result.failed.length ? "card bad" : "card", id: "result", role: "status" }, h("p", { class: "strong" }, t("{title}: {n} از {total} انجام شد.", { title: result.title, n: result.done, total: result.total })), result.end && h("p", {}, result.end),
    result.failed.length > 0 && h("div", { class: "scroll" }, result.failed.map(({ name, text }) => h("div", { class: "line" }, named(name), h("div", { class: "small" }, text)))),
    h("div", { class: "actions" }, result.again && h("button", { id: "again", class: "primary", onclick: () => { if (notNow()) return; state.result = null; result.again(); } }, t("ادامه")), h("button", { onclick: () => { state.result = null; draw(); } }, t("بستن"))));
}

// ---------- the list ----------

const found = (all) => all.filter((product) => PASSES[list.filter](product) && product.name.toLowerCase().includes(list.query.trim().toLowerCase()));
const readAgain = (host) => work(() => productsOf(host, true));

export function productsView() {
  const store = current();
  const own = state.products[store.host];
  const making = mayChange(store) && !list.picking && h("div", { class: "tiles" }, h("button", { id: "new-product", disabled: !!state.job, onclick: () => newProduct() }, t("محصول تازه")), own && h("button", { id: "new-bundle", disabled: !!state.job, onclick: startBundle }, t("باندل تازه")));
  if (!own) return [jobCard(), making, h("section", { class: "card", id: "products" }, h("p", { id: "reading", class: "muted" }, state.busy ? t("در حال خواندن…") : t("محصول‌های این فروشگاه هنوز خوانده نشده‌اند.")), h("button", { id: "read-products", class: "primary wide", disabled: state.busy, onclick: () => readAgain(store.host) }, t("خواندن محصول‌ها")))];
  return [
    jobCard(), journalCard(), making,
    h("section", { class: "card", id: "products" },
      h("input", { id: "query", type: "search", dir: "auto", placeholder: t("جست‌وجو"), "aria-label": t("جست‌وجو"), value: list.query, oninput: (event) => { list.query = event.target.value; list.shown = SHOWN; redrawList(); } }),
      h("select", { id: "filter", "aria-label": t("کدام محصول‌ها"), onchange: (event) => { list.filter = event.target.value; list.shown = SHOWN; redrawList(); } }, FILTERS.map(([key, text]) => h("option", { value: key, selected: key === list.filter }, t(text)))),
      h("div", { class: "between small muted" }, h("span", { id: "reading" }, t("خوانده شد: {when}", { when: agoText(own.read) })), h("button", { id: "read-products", class: "plain", disabled: state.busy || !!state.job, onclick: () => readAgain(store.host) }, t("تازه کردن فهرست"))),
      h("div", { id: "found" }, foundList())),
    list.picking && !state.job && pickBar(),
  ];
}
function startBundle() {
  if (notNow()) return;
  list.picking = true;
  list.picked.clear();
  tell(t("محصول‌های داخل باندل را انتخاب کنید و پایین صفحه «ساخت باندل» را بزنید."));
}
/** Only the list: replacing the search box while somebody types into it would disturb the phone's keyboard. */
function redrawList() {
  document.querySelector("#found").replaceChildren(...foundList());
  const bar = document.querySelector("#pick-bar");
  if (bar) bar.replaceWith(pickBar());
}

function foundList() {
  const store = current();
  const some = found(state.products[store.host].list);
  const toggle = (id) => { if (!list.picked.delete(id)) list.picked.add(id); redrawList(); };
  return [
    h("div", { class: "between" }, h("span", { class: "small muted" }, t("{n} محصول", { n: some.length })),
      mayChange(store) && some.length > 0 && h("button", { id: "pick", class: "plain", onclick: () => { list.picking = !list.picking; list.picked.clear(); draw(); } }, list.picking ? t("پایان انتخاب") : t("انتخاب چندتایی"))),
    some.slice(0, list.shown).map((product) => {
      const { id, name, published, sales } = product;
      const inside = [
        h("span", { class: "grow" }, named(name), h("div", { class: "small muted" }, published ? t("منتشر") : h("span", { class: "bad" }, t("منتشر نشده")), sales === null ? "" : [" · ", t("{n} فروش", { n: sales })], product.bundle ? [" · ", t("باندل")] : "")),
        h("span", { class: "end" }, h("bdi", { class: "strong" }, priceLabel(product))),
      ];
      return list.picking
        ? h("label", { class: "line between row" }, h("input", { type: "checkbox", checked: list.picked.has(id), onchange: () => toggle(id) }), inside)
        : h("button", { class: "line between row", "data-id": id, onclick: () => openPage("product", id) }, inside);
    }),
    some.length > list.shown && h("button", { class: "wide", onclick: () => { list.shown += SHOWN; redrawList(); } }, t("نمایش بیشتر")),
    !some.length && h("p", { class: "muted" }, t("چیزی پیدا نشد.")),
  ].flat(3).filter(Boolean);
}
function pickBar() {
  const some = found(state.products[current().host].list);
  const all = some.length > 0 && some.every(({ id }) => list.picked.has(id));
  const none = !list.picked.size;
  return h("div", { id: "pick-bar", class: "card" },
    h("div", { class: "between" }, h("span", { class: "strong" }, t("{n} محصول انتخاب شد", { n: list.picked.size })), h("button", { id: "pick-all", class: "plain", onclick: () => { for (const { id } of some) all ? list.picked.delete(id) : list.picked.add(id); redrawList(); } }, all ? t("هیچ‌کدام") : t("انتخاب همه"))),
    h("div", { class: "actions" },
      h("button", { id: "bulk-price", class: "primary", disabled: none, onclick: () => changePrice(picked()) }, t("قیمت")),
      h("button", { id: "bulk-on", disabled: none, onclick: () => setPublished(picked(), true) }, t("انتشار")),
      h("button", { id: "bulk-off", disabled: none, onclick: () => setPublished(picked(), false) }, t("برداشتن از انتشار")),
      h("button", { id: "bulk-bundle", disabled: list.picked.size < 2, onclick: () => newBundle(picked()) }, t("ساخت باندل"))));
}
/** The chosen products belong to one store. */
export function resetList() {
  Object.assign(list, { query: "", filter: "all", picking: false, shown: SHOWN });
  list.picked.clear();
}

// ---------- the page of one product ----------

const PERIODS = [["inherit", "همان قانون فروشگاه"], ["none", "بازگشت پول ندارد"], ["7", "۷ روز"], ["14", "۱۴ روز"], ["30", "۳۰ روز"], ["183", "۶ ماه"]];
export const refundPeriods = (own) => PERIODS.filter(([key]) => own || key !== "inherit").map(([key, text]) => [key, t(text)]);

async function readProduct({ id }) {
  const store = current();
  const product = await api(store.host).product(id);
  patch(store.host, id, slim(product));
  return { product, reviews: null, codes: null };
}

async function editPrice(product) {
  if (notNow()) return;
  const store = current();
  const item = slim(product);
  if (item.problem === "membership" || item.problem === "groups") return tell(t(WHY[item.problem]), true);
  const versions = item.versions.length ? item.versions : [{ name: "", extra: 0 }];
  const step = await sheet({
    title: t("قیمت"),
    body: named(item.name),
    fields: versions.map(({ name, extra }, index) => ({ id: `p${index}`, label: `${name || t("قیمت")} (${currencySymbol(item.currency)})`, mode: "decimal", value: priceText(item.base + extra, item.currency), hint: index === versions.length - 1 ? t("۰ یعنی رایگان") : "" })),
    action: t("ادامه"),
    run: async (values) => {
      const totals = Object.fromEntries(versions.map(({ name }, index) => {
        const cents = readPrice(values[`p${index}`], item.currency);
        if (cents === null) throw new Problem(t("قیمت را مثل 7.99 بنویسید."));
        return [name, cents];
      }));
      if (isTooLow(item.currency, Object.values(totals))) throw new Problem(t(PROBLEMS.minimum));
      const next = planPrices(item, totals);
      if (sameAs(next.from, next.to)) throw new Problem(t("قیمتش همین الان همین است"));
      return (await agree({ title: t("قیمت در {store} عوض شود؟", { store: store.name }), body: priceLines([next]), action: t("تغییر قیمت") })) ? next : false;
    },
  });
  if (!step) return;
  await startPrices(store, [step]);
  await readPage();
}

let categories = null;
export async function categoryOptions(host) {
  categories ??= await api(host).categories();
  const byId = new Map(categories.map((item) => [item.id, item]));
  const path = (item) => (byId.has(item.parent_id) ? `${path(byId.get(item.parent_id))} › ${item.label}` : item.label);
  return categories.map((item) => [String(item.id), path(item)]);
}

async function editProduct(product) {
  if (notNow()) return;
  const store = current();
  const options = await prepare(() => categoryOptions(store.host));
  if (!options) return;
  const before = {
    name: product.name, custom_summary: product.custom_summary ?? "", tags: (product.tags ?? []).join(", "), taxonomy_id: String(product.taxonomy_id ?? ""),
    max_purchase_count: String(product.max_purchase_count ?? ""), refund_period: product.refund_policy?.refund_period ?? "inherit", customizable_price: !!product.customizable_price,
  };
  const done = await sheet({
    title: t("ویرایش محصول"),
    fields: [
      { id: "name", label: t("نام"), value: before.name, max: 255 },
      { id: "custom_summary", label: t("خلاصه (زیر دکمهٔ خرید)"), value: before.custom_summary },
      { id: "tags", label: t("تگ‌ها"), value: before.tags, hint: t("با ویرگول جدا کنید؛ حداکثر ۱۰ تگ") },
      { id: "taxonomy_id", type: "select", label: t("دسته‌بندی"), value: before.taxonomy_id, options: [["", t("بدون دسته‌بندی")], ...options] },
      { id: "max_purchase_count", label: t("حداکثر تعداد فروش"), value: before.max_purchase_count, mode: "numeric", hint: t("خالی یعنی بدون محدودیت") },
      { id: "refund_period", type: "select", label: t("بازگشت پول"), value: before.refund_period, options: refundPeriods(true) },
      { id: "customizable_price", type: "check", label: t("خریدار بتواند بیشتر پرداخت کند"), value: before.customizable_price },
    ],
    action: t("ذخیره"),
    run: async (values) => {
      if (!values.name.trim()) throw new Problem(t("نام محصول خالی است."));
      const changes = Object.fromEntries(Object.entries(values).filter(([name, value]) => (typeof value === "string" ? value.trim() : value) !== before[name]));
      if (!Object.keys(changes).length) return true;
      if (changes.tags !== undefined) {
        changes.tags = readTags(changes.tags);
        if (!changes.tags) throw new Problem(t("حداکثر ۱۰ تگ، هر کدام ۲ تا ۲۰ حرف."));
      }
      if (changes.max_purchase_count !== undefined) changes.max_purchase_count = readCount(changes.max_purchase_count);
      if (changes.taxonomy_id === "") changes.taxonomy_id = null;
      await api(store.host).updateProduct(product.id, changes);
      return true;
    },
  });
  if (!done) return;
  await readPage();
  tell(t("ذخیره شد."));
}
/** "" -> null for no limit, otherwise a whole number. */
export function readCount(text) {
  const value = readAmount(text);
  if (!text.trim()) return null;
  if (!Number.isInteger(value)) throw new Problem(t("تعداد باید عددی بزرگ‌تر از صفر باشد، یا خالی بماند."));
  return value;
}

async function removeProduct({ id, name }) {
  if (notNow()) return;
  const store = current();
  const done = await sheet({
    title: t("این محصول از {store} حذف شود؟", { store: store.name }), body: [named(name), h("p", {}, t("اگر فقط نمی‌خواهید فروخته شود، آن را از انتشار بردارید."))],
    action: t("حذف محصول"), danger: true, sure: t("می‌دانم که محصول حذف‌شده برنمی‌گردد."),
    run: async () => { await api(store.host).deleteProduct(id); return true; },
  });
  if (!done) return;
  state.products[store.host].list = state.products[store.host].list.filter((product) => product.id !== id);
  keep();
  openView("products");
  tell(t("«{name}» حذف شد.", { name }));
}

/** Where Gumroad's own editor takes the files, which a page like this one can't send. */
const editorOf = ({ id, short_url, bundle_products }) => {
  const permalink = /^https:\/\/[^/]+\/l\/([^/?#]+)/.exec(short_url ?? "")?.[1];
  return bundle_products?.length ? `https://gumroad.com/bundles/${encodeURIComponent(id)}/content/edit` : permalink && `https://gumroad.com/products/${permalink}/edit/content`;
};

const STARS = (rating) => "★".repeat(rating) + "☆".repeat(5 - rating);
function productPage({ product, reviews }) {
  const store = current();
  const item = slim(product);
  const may = mayChange(store);
  const act = (text, onclick, props = {}) => h("button", { disabled: !!state.job, onclick, ...props }, text);
  const inside = (product.bundle_products ?? []).map(({ product_id }) => state.products[store.host]?.list.find(({ id }) => id === product_id)?.name ?? "…");
  const empty = givesNothing(product);
  return [
    jobCard(),
    h("section", { class: "card", id: "product" }, h("h2", {}, h("bdi", {}, product.name)),
      facts([
        [t("وضعیت"), h("span", { class: item.published ? "good" : "bad" }, item.published ? t("منتشر") : t("منتشر نشده"))],
        ...(item.versions.length && !item.problem ? item.versions.map(({ name, extra }) => [name, priceLabel({ ...item, versions: [], base: item.base + extra })]) : [[t("قیمت"), priceLabel(item)]]),
        [t("تعداد فروش"), product.sales_count === undefined ? "" : String(product.sales_count)],
        [t("حداکثر تعداد فروش"), product.max_purchase_count && String(product.max_purchase_count)],
        [t("دسته‌بندی"), product.category_label], [t("تگ‌ها"), (product.tags ?? []).join(", ")],
        [t("داخل باندل"), inside.join("\n")], [t("فایل‌ها"), !item.bundle && String(product.files?.length ?? 0)], [t("کاورها"), String(product.covers?.length ?? 0)],
      ]),
      h("div", { class: "actions" }, web(product.short_url, t("باز کردن"), { class: "button" }), act(t("فرستادن لینک"), () => share(product.name, product.short_url)))),
    may && empty && !item.published && h("section", { class: "card", id: "no-files" }, h("p", { class: "strong" }, t("این محصول هنوز فایل ندارد.")),
      h("p", { class: "small" }, t("فایل فروش را فقط صفحهٔ خود Gumroad می‌پذیرد. آنجا با حساب همین فروشگاه وارد شوید، فایل را اضافه و ذخیره کنید و برگردید.")),
      h("div", { class: "actions" }, web(editorOf(product), t("افزودن فایل در Gumroad"), { class: "button primary" }))),
    may && h("section", { class: "card menu" },
      act(t("تغییر قیمت"), () => editPrice(product), { id: "edit-price", class: "primary" }),
      act(item.published ? t("برداشتن از انتشار") : t("انتشار"), () => setPublished([item], !item.published, empty), { id: "toggle" }),
      act(t("ویرایش نام، تگ، دسته‌بندی و موجودی"), () => editProduct(product), { id: "edit" }),
      act(t("افزودن عکس"), () => addPhotos(product), { id: "photos" }),
      act(t("ساخت کد تخفیف برای این محصول"), () => newCode(item), { id: "code" }),
      !item.bundle && item.problem !== "membership" && item.problem !== "groups" && act(t("محصول تازه مثل این"), () => newProduct(product), { id: "copy" }),
      !empty && web(editorOf(product), t("باز کردن در ویرایشگر Gumroad"), { class: "button" }),
      act(t("حذف محصول"), () => removeProduct(product), { id: "remove", class: "bad" })),
    !may && lockedNote(),
    h("section", { class: "card", id: "reviews" }, h("h2", {}, t("نظرها")),
      !reviews ? act(t("خواندن نظرها"), () => work(async () => { const { page } = state; const list = await api(store.host).reviews(product.id); if (state.page === page) state.data.reviews = list; }))
        : reviews.length ? reviews.map(({ rating, message, created_at, rater_name, response }) => h("div", { class: "line" }, h("div", { class: "between" }, h("bdi", { class: "small", "aria-label": t("{n} از ۵", { n: rating }) }, STARS(rating)), h("span", { class: "small muted" }, dateText(created_at.slice(0, 10)))), message && h("p", {}, h("bdi", {}, message)), h("div", { class: "small muted" }, h("bdi", {}, rater_name ?? "")), response && h("p", { class: "small" }, t("جواب شما:"), " ", h("bdi", {}, response.message))))
          : h("p", { class: "muted" }, t("هنوز نظری نوشته نشده."))),
  ];
}
/** Why there are no buttons that change something. */
export const lockedNote = () => h("p", { class: "card small muted" }, t("با این کلید فقط می‌شود دید. برای تغییر دادن، در «تنظیمات» کلید Full access همین فروشگاه را اضافه کنید."));

export const productPages = { product: { title: "محصول", read: readProduct, draw: productPage } };
