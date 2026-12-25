// What all views share: the state, the keys, talking to Gumroad, moving between pages, and the sheets that ask before a change.
import { ApiError, GumroadApi } from "./api.js";
import { keyFrom, newSalt, seal, unseal } from "./lock.js";
import { setLanguage, t } from "./words.js";

export const load = (key, none) => {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? none;
  } catch {
    return none;
  }
};
export const save = (key, value) => localStorage.setItem(key, JSON.stringify(value));

export const state = {
  view: "home",
  page: null, // opened over the view: { name, id }
  data: null, // what that page has read; kept in memory only, it can hold a buyer's details
  loading: false,
  shop: load("shop", ""), // host of the chosen store, "" for all of them
  stores: load("stores", []), // [{ host, name, full, token }]; without token when it is locked away
  digests: load("digests", {}), // host -> see readStore()
  products: load("products", {}), // host -> { read, list }, see slim()
  errors: {}, // host -> why it couldn't be read
  seen: load("seen", 0), // when the sales were last looked at
  day: null, // the tapped bar
  busy: false, message: "", bad: false,
  job: null, // a change to many products: { title, done, total, failed, stop }
};
setLanguage(load("language", "fa"));

// ---------- drawing ----------

export function h(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith("on")) element.addEventListener(key.slice(2), value);
    else if (key in element && !["list", "dir"].includes(key)) element[key] = value;
    else element.setAttribute(key, value === true ? "" : value);
  }
  element.append(...children.flat(4).filter((child) => child !== null && child !== undefined && child !== false && child !== ""));
  return element;
}

export const money = (cents) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: cents % 100 ? 2 : 0 });
export const amount = (cents, props = {}) => h("bdi", props, money(cents));
export const named = (name) => h("div", {}, h("bdi", {}, name)); // keeps an English name on the reading side
/** A link, but only to a real web address. */
export const web = (url, text, props = {}) => /^https:\/\//.test(url ?? "") && h("a", { href: url, target: "_blank", rel: "noopener", ...props }, text);
/** "name: value" lines; those without a value are left out. */
export const facts = (list) =>
  h("dl", {}, list.filter(([, value]) => value !== null && value !== undefined && value !== "" && value !== false).map(([name, value]) => [h("dt", {}, name), h("dd", {}, value instanceof Node ? value : h("bdi", {}, value))]));

export const screen = { draw() {}, pages: {} }; // phone.js fills it in
export const draw = () => screen.draw();
export const say = (message, bad = false) => Object.assign(state, { message, bad });
export function tell(message, bad = false) {
  say(message, bad);
  draw();
}

// ---------- errors ----------

/** Something the user has to put right first; the text is already in their language. */
export class Problem extends Error {}

const ERRORS = {
  token: "Gumroad این کلید را قبول نکرد. کلید تازه‌ای بسازید.", scope: "این کلید اجازهٔ این کار را ندارد. در Gumroad کلید تازه‌ای با گزینهٔ Full access بسازید.",
  rate: "Gumroad موقتاً درخواست‌ها را محدود کرده است. چند دقیقه بعد دوباره امتحان کنید.", offline: "به Gumroad وصل نشد. اینترنت را بررسی کنید.", missing: "Gumroad این مورد را پیدا نکرد.",
};
export function describe(error) {
  if (error instanceof Problem) return error.message;
  if (!(error instanceof ApiError)) console.error(error);
  if (error.code === "refused") return t("Gumroad جواب داد: {text}", { text: error.text.replace(/<[^>]*>/g, "") });
  return t(ERRORS[error.code] ?? "جواب Gumroad قابل خواندن نبود.");
}
/** The same for a change: without an answer nobody knows whether it was made. */
export const describeChange = (error) =>
  error instanceof ApiError && ["offline", "format"].includes(error.code) ? t("جواب Gumroad نرسید؛ شاید این کار انجام شده باشد. قبل از تکرار، صفحه را تازه کنید و ببینید.") : describe(error);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** Reads what a sheet needs before it opens. undefined when that failed. */
export async function prepare(read) {
  if (preparing) return undefined; // tapped twice
  preparing = true;
  let value;
  while (state.busy) await sleep(150);
  await work(async () => {
    tell(t("در حال خواندن…"));
    value = await read();
    say("");
  });
  preparing = false;
  return value;
}
let preparing = false;

export async function work(job) {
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

// ---------- keys ----------

// Keys of Full access live in the vault, encrypted with the user's password, together with all the others.
const MOST_WRONG = 10;
const tokens = new Map(state.stores.filter(({ token }) => token).map(({ host, token }) => [host, token]));
let key = null;

export const hasPassword = () => !!load("vault", null);
export const isLocked = () => hasPassword() && !key;
export const api = (host) => new GumroadApi(tokens.get(host));
export const mayChange = (store) => !!store?.full && hasPassword();

export async function saveStores() {
  save("stores", state.stores.map(({ host, name, full }) => ({ host, name, full, ...(key ? {} : { token: tokens.get(host) }) })));
  if (key) save("vault", { ...load("vault"), ...(await seal(key, [...tokens])) });
}
export async function keepStore(store, token) {
  tokens.set(store.host, token);
  state.stores = [...state.stores.filter(({ host }) => host !== store.host), store];
  await saveStores();
}
export async function dropStore(host) {
  tokens.delete(host);
  state.stores = state.stores.filter((store) => store.host !== host);
  for (const [name, list] of [["digests", state.digests], ["products", state.products], ["", state.errors]]) {
    delete list[host];
    if (name) save(name, list);
  }
  if (state.shop === host) chooseShop("");
  state.result = null;
  if (load("prices", null)?.host === host) localStorage.removeItem("prices");
  await saveStores();
}

/** Puts all keys behind a new password. */
export async function setPassword(password) {
  const salt = newSalt();
  const fresh = await keyFrom(password, salt);
  save("vault", { salt, wrong: 0, ...(await seal(fresh, [...tokens])) });
  key = fresh;
  await saveStores();
}

/** Opens the vault, or tells how many tries are left. After the last one everything is erased from the phone. */
export async function unlock(password) {
  const vault = load("vault");
  // Counted before the password is looked at, so closing the page in time saves no try.
  save("vault", { ...vault, wrong: vault.wrong + 1 });
  const tried = await keyFrom(password, vault.salt);
  const list = await unseal(tried, vault);
  if (!list) {
    const left = MOST_WRONG - vault.wrong - 1;
    if (left > 0) throw new Problem(t("رمز درست نیست. {n} بار دیگر می‌توانید امتحان کنید.", { n: left }));
    forget();
    throw new Problem(t("رمز {n} بار اشتباه وارد شد و کلیدها از این گوشی پاک شدند. فروشگاه‌ها را دوباره اضافه کنید.", { n: MOST_WRONG }));
  }
  save("vault", { ...vault, wrong: 0 });
  for (const [host, token] of list) tokens.set(host, token);
  key = tried;
}
export function lock() {
  if (!hasPassword()) return;
  key = null;
  tokens.clear();
  state.data = null;
  state.find = null;
  for (const dialog of document.querySelectorAll("dialog")) dialog.close();
  draw();
}
/** Erases every store from the phone. Nothing changes on Gumroad. */
export function forget() {
  key = null;
  tokens.clear();
  for (const name of ["stores", "vault", "digests", "products", "prices", "seen", "shop"]) localStorage.removeItem(name);
  Object.assign(state, { stores: [], digests: {}, products: {}, errors: {}, shop: "", page: null, data: null, find: null, view: "home" });
}

// ---------- stores and pages ----------

/** The one store that is shown, or undefined while several are shown together. */
export const current = () => state.stores.find(({ host }) => host === state.shop) ?? (state.stores.length === 1 ? state.stores[0] : undefined);
export const shownStores = () => (current() ? [current()] : state.stores);
export function chooseShop(host) {
  state.shop = host;
  save("shop", host);
}

/** Reads what the open page shows. An answer that comes after the page was left is dropped. */
export async function readPage() {
  const { page } = state;
  const reader = screen.pages[page?.name]?.read;
  if (!reader || isLocked()) return;
  state.loading = true;
  draw();
  try {
    const data = await reader(page);
    if (state.page === page) state.data = data;
  } catch (error) {
    if (state.page === page) say(describe(error), true);
  }
  if (state.page !== page) return;
  state.loading = false;
  draw();
}
function show(view, page) {
  Object.assign(state, { view, page, data: null, loading: false });
  say("");
  draw();
  scrollTo(0, 0);
  if (page) return readPage();
}
export function openPage(name, id = "") {
  const page = { name, id };
  history.pushState({ view: state.view, page }, "");
  return show(state.view, page);
}
export function openView(view) {
  history.replaceState({ view, page: null, guarded: history.state?.guarded }, "");
  return show(view, null);
}
/** Without an entry under it, the phone's back button would leave the whole page instead of closing the sheet. */
function guard() {
  if (state.page || history.state?.guarded) return;
  history.replaceState({ view: state.view, page: null, ground: true }, "");
  history.pushState({ view: state.view, page: null, guarded: true }, "");
}
addEventListener("popstate", ({ state: there }) => {
  const dialog = [...document.querySelectorAll("dialog")].at(-1);
  if (!dialog) return there?.ground ? history.back() : show(there?.view ?? "home", there?.page ?? null);
  // The phone's back button closes the sheet first, unless a change is being made right now.
  history.pushState({ view: state.view, page: state.page, guarded: !state.page }, "");
  if (dialog.dispatchEvent(new Event("cancel", { cancelable: true }))) dialog.close();
});

// ---------- sheets ----------

let last = 0;
/** One field of a sheet: { id, label, type, value, options: [[value, text]], hint, when: values => shown }. The value of "files" is a FileList. */
function control({ id, label, type = "text", value = "", options, hint, mode, max, rows = 6, accept }) {
  const name = `f${++last}`;
  const box =
    type === "select" ? h("select", { id: name }, options.map(([key, text]) => h("option", { value: key, selected: key === value }, text)))
    : type === "area" ? h("textarea", { id: name, rows, dir: "auto", value })
    : type === "files" ? h("input", { id: name, type: "file", accept, multiple: true, files: value || null })
    : type === "check" ? h("input", { id: name, type: "checkbox", checked: !!value })
    : h("input", { id: name, type, value, inputMode: mode, maxLength: max, dir: type === "text" && !mode ? "auto" : "ltr", autocomplete: "off", autocapitalize: mode || type === "password" ? "off" : null });
  box.dataset.field = id;
  const text = h("label", { htmlFor: name }, label);
  return h("div", { class: type === "check" ? "field check" : "field" }, type === "check" ? [box, text] : [text, box], hint && h("div", { class: "small muted" }, hint));
}

/**
 * A form or a question over the page. Resolves to what run returns, or null when it was closed.
 * run gets the values. It may throw a Problem, and returns false to keep the sheet open.
 * sure: a sentence that has to be ticked first. preview: values => what to show under the fields.
 * memo: an object that remembers what was typed, for opening the same form again.
 */
export function sheet({ title, body, fields = [], action, danger = false, sure = "", preview, memo, run = () => true }) {
  return new Promise((resolve) => {
    let result = null;
    let running = false;
    const rows = fields.map((field) => control({ ...field, value: memo?.[field.id] ?? field.value }));
    const inputs = rows.map((row) => row.querySelector("[data-field]"));
    const values = () => Object.fromEntries(inputs.map((input) => [input.dataset.field, input.type === "checkbox" ? input.checked : input.type === "file" ? input.files : input.value]));
    const problem = h("p", { class: "bad problem", role: "alert", hidden: true });
    const shown = h("div", { class: "preview" });
    const tick = sure && h("input", { type: "checkbox", id: `f${++last}` });
    const go = h("button", { class: danger ? "danger" : "primary" }, action);
    const close = h("button", { type: "button", onclick: () => dialog.close() }, t("انصراف"));
    const refresh = () => {
      const now = values();
      if (memo) Object.assign(memo, now);
      fields.forEach(({ when }, index) => { if (when) rows[index].hidden = !when(now); });
      if (preview) shown.replaceChildren(...[preview(now)].flat(3).filter(Boolean));
      go.disabled = running || (!!tick && !tick.checked);
      close.disabled = running;
    };
    const form = h("form", {
      oninput: () => {
        problem.hidden = true;
        refresh();
      },
      onsubmit: async (event) => {
        event.preventDefault();
        if (running) return;
        running = true;
        problem.hidden = true;
        refresh();
        try {
          result = await run(values());
        } catch (error) {
          result = false;
          problem.textContent = describeChange(error);
          problem.hidden = false;
        }
        running = false;
        refresh();
        if (!problem.hidden) problem.scrollIntoView({ block: "nearest" });
        if (result !== false && result !== null) dialog.close();
      },
    }, h("h2", {}, title), body, rows, shown, tick && h("div", { class: "field check" }, tick, h("label", { htmlFor: tick.id }, sure)), problem, h("div", { class: "actions" }, go, close));
    const dialog = h("dialog", {
      oncancel: (event) => { if (running) event.preventDefault(); },
      onclose: () => {
        dialog.remove();
        resolve(result === false ? null : result);
      },
    }, form);
    refresh();
    guard();
    document.body.append(dialog);
    dialog.showModal();
  });
}

/** Shows exactly what is about to happen. true once the user agrees. */
export const agree = (options) => sheet(options);

/** Only one long change at a time, and nothing else may change meanwhile. */
export function notNow() {
  if (!state.job) return false;
  tell(t("اول باید کاری که در حال انجام است تمام شود."), true);
  return true;
}

export async function copy(text) {
  await navigator.clipboard.writeText(text);
  tell(t("کپی شد."));
}
export const share = (title, url) => (navigator.share ? navigator.share({ title, url }).catch(() => {}) : copy(url));
