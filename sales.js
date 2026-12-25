// The latest sales, finding a buyer, and the page of one sale. A buyer's details are never kept on the phone.
import { Problem, agree, amount, api, copy, draw, facts, h, mayChange, named, notNow, openPage, readPage, sheet, shownStores, state, tell, web, work } from "./core.js";
import { currencySymbol, formatMoney, readAmount, toUnits } from "./prices.js";
import { lockedNote } from "./products.js";
import { agoText, t, timeText } from "./words.js";

const SHOWN = 60;
const rowOf = ({ id, product_name, price, country, created_at, refunded }, host) => ({ id, host, name: product_name, cents: price, country: country ?? "", time: Date.parse(created_at), refunded: !!refunded });

/** What was typed is an email, a license key or a name. */
export function saleQuery(text) {
  const typed = text.trim();
  if (typed.includes("@")) return { email: typed };
  return /^[0-9a-f]{8}(-[0-9a-f]{8}){3}$/i.test(typed) ? { license_key: typed } : { name: typed };
}
const find = (event) => {
  event.preventDefault();
  const typed = document.querySelector("#find").value.trim();
  if (!typed) {
    state.find = null;
    return draw();
  }
  return work(async () => {
    const lists = await Promise.all(shownStores().map(async ({ host }) => (await api(host).findSales(saleQuery(typed))).map((sale) => rowOf(sale, host))));
    state.find = { typed, sales: lists.flat() };
  });
};

export function salesView() {
  const stores = shownStores();
  const several = stores.length > 1;
  const nameOf = (host) => state.stores.find((store) => store.host === host)?.name;
  const sales = (state.find?.sales ?? stores.flatMap(({ host }) => (state.digests[host]?.sales ?? []).map((sale) => ({ ...sale, host })))).sort((a, b) => b.time - a.time).slice(0, SHOWN);
  return h("section", { class: "card", id: "sales" }, h("h2", {}, state.find ? t("نتیجهٔ جست‌وجو") : t("آخرین فروش‌ها")),
    h("form", { id: "find-form", class: "between", onsubmit: find }, h("input", { id: "find", type: "search", dir: "auto", placeholder: t("ایمیل، نام یا لایسنس خریدار"), "aria-label": t("ایمیل، نام یا لایسنس خریدار"), value: state.find?.typed ?? "", autocomplete: "off", autocapitalize: "off" }), h("button", { disabled: state.busy }, t("پیدا کن"))),
    state.find && h("button", { id: "find-end", class: "plain", onclick: () => { state.find = null; document.querySelector("#find").value = ""; draw(); } }, t("پاک کردن جست‌وجو")),
    sales.length ? sales.map(({ id, host, name, cents, country, time, refunded }) => h(id ? "button" : "div", { class: "line between row", onclick: id && (() => openPage("sale", `${host} ${id}`)) },
      h("span", { class: "grow" }, named(name), h("div", { class: "small muted" }, [agoText(time), country, several ? nameOf(host) : ""].filter(Boolean).map((text, i) => [i ? " · " : "", h("bdi", {}, text)]))),
      h("span", { class: "end" }, cents ? amount(cents, { class: refunded ? "gone" : "strong" }) : t("رایگان"),
        refunded ? h("div", { class: "small bad" }, t("برگشت خورده")) : !state.find && time > state.fresh ? h("div", { class: "small good" }, t("تازه")) : null))) : h("p", { class: "muted" }, state.find ? t("خریدی با این مشخصات پیدا نشد.") : t("هنوز فروشی نیست.")));
}

// ---------- one sale ----------

const place = ({ id }) => {
  const [host, sale] = id.split(" ");
  return { host, sale, store: state.stores.find((store) => store.host === host) };
};
async function change(options, text) {
  if (notNow() || !(await sheet(options))) return;
  await readPage();
  tell(text);
}

/** Gumroad tells what is left to refund as "1,234.50". */
const leftOf = (sale) => toUnits(Number(String(sale.amount_refundable_in_currency ?? "").replaceAll(",", "")) || 0, sale.currency ?? "usd");

async function refund(sale, { host, store }) {
  const currency = sale.currency ?? "usd";
  const left = leftOf(sale);
  await change({
    title: t("برگشت پول"),
    body: facts([[t("محصول"), sale.product_name], [t("خریدار"), sale.purchase_email ?? sale.email], [t("قابل برگشت"), formatMoney(left, currency)]]),
    fields: [
      { id: "kind", type: "select", label: t("چقدر"), value: "all", options: [["all", t("همهٔ مبلغ")], ["part", t("بخشی از آن")]] },
      { id: "amount", label: `${t("مبلغ")} (${currencySymbol(currency)})`, mode: "decimal", when: ({ kind }) => kind === "part" },
    ],
    action: t("ادامه"),
    run: async ({ kind, amount: typed }) => {
      const cents = kind === "all" ? left : toUnits(readAmount(typed) ?? 0, currency);
      if (!(cents > 0 && cents <= left)) throw new Problem(t("مبلغ باید بیشتر از صفر و حداکثر {amount} باشد.", { amount: formatMoney(left, currency) }));
      return (await agree({
        title: t("{amount} به خریدار برگردد؟", { amount: `\u2068${formatMoney(cents, currency)}\u2069` }), body: facts([[t("فروشگاه"), store.name], [t("خریدار"), sale.purchase_email ?? sale.email], [t("محصول"), sale.product_name], [t("مبلغ"), formatMoney(cents, currency)]]),
        action: t("برگرداندن پول"), danger: true, sure: t("می‌دانم که پول برگشت‌داده‌شده پس گرفته نمی‌شود."),
        run: async () => { await api(host).refund(sale.id, cents === left ? 0 : cents); return true; },
      })) ?? false;
    },
  }, t("پول برگشت داده شد."));
}

function salePage(sale, page) {
  const { host, store } = place(page);
  const may = mayChange(store);
  const email = sale.purchase_email ?? sale.email;
  const act = (text, onclick, props = {}) => h("button", { onclick, ...props }, text);
  const versions = Object.values(sale.variants ?? {}).join(", ");
  const receipt = () => change({ title: t("رسید دوباره فرستاده شود؟"), body: facts([[t("خریدار"), email], [t("محصول"), sale.product_name]]), action: t("بفرست"), run: async () => { await api(host).resendReceipt(sale.id); return true; } }, t("رسید فرستاده شد."));
  const access = () => change({
    title: sale.access_revoked ? t("دسترسی خریدار باز شود؟") : t("دسترسی خریدار بسته شود؟"), body: [facts([[t("خریدار"), email], [t("محصول"), sale.product_name]]), !sale.access_revoked && h("p", {}, t("دیگر نمی‌تواند فایل‌ها را باز کند. پولی برگشت داده نمی‌شود."))],
    action: sale.access_revoked ? t("باز کن") : t("ببند"), danger: !sale.access_revoked, run: async () => { await api(host).setAccess(sale.id, sale.access_revoked); return true; },
  }, t("ذخیره شد."));
  const license = () => change({
    title: sale.license_disabled ? t("لایسنس فعال شود؟") : t("لایسنس غیرفعال شود؟"), body: facts([[t("لایسنس"), sale.license_key], [t("خریدار"), email]]), action: sale.license_disabled ? t("فعال کن") : t("غیرفعال کن"), danger: !sale.license_disabled,
    run: async () => { await api(host).setLicense(sale.product_id, sale.license_key, sale.license_disabled); return true; },
  }, t("ذخیره شد."));
  const status = sale.refunded ? t("برگشت خورده") : sale.partially_refunded ? t("بخشی برگشت خورده") : sale.chargedback ? t("شکایت بانکی (chargeback)") : "";
  return [
    h("section", { class: "card", id: "sale" }, h("h2", {}, h("bdi", {}, sale.product_name)),
      facts([
        [t("مبلغ"), sale.formatted_total_price ?? sale.formatted_display_price], [t("وضعیت"), status && h("span", { class: "bad" }, status)], [t("نسخه"), versions], [t("زمان"), timeText(sale.created_at)], [t("فروشگاه"), state.stores.length > 1 && store.name],
        [t("خریدار"), sale.full_name], [t("ایمیل"), email], [t("کشور"), sale.country], [t("کد تخفیف"), sale.offer_code?.code ?? sale.offer_code?.name], [t("آمده از"), sale.referrer === "direct" ? "" : sale.referrer],
        [t("لایسنس"), sale.license_key], [t("وضعیت لایسنس"), sale.license_key && (sale.license_disabled ? t("غیرفعال") : t("{n} بار استفاده", { n: sale.license_uses ?? 0 }))], [t("دسترسی"), sale.access_revoked && t("بسته شده")],
      ]),
      h("div", { class: "actions" }, h("a", { class: "button", href: `mailto:${encodeURIComponent(email)}` }, t("ایمیل زدن")), act(t("کپی ایمیل"), () => copy(email)), sale.license_key && act(t("کپی لایسنس"), () => copy(sale.license_key)), web(sale.invoice_url, t("فاکتور"), { class: "button" }))),
    may ? h("section", { class: "card menu" },
      act(t("فرستادن دوبارهٔ رسید"), receipt, { id: "receipt" }),
      !sale.refunded && !sale.subscription_id && act(sale.access_revoked ? t("باز کردن دسترسی") : t("بستن دسترسی"), access, { id: "access" }),
      sale.license_key && act(sale.license_disabled ? t("فعال کردن لایسنس") : t("غیرفعال کردن لایسنس"), license, { id: "license" }),
      sale.paid && !sale.refunded && !sale.chargedback && leftOf(sale) > 0 && act(t("برگشت پول"), () => refund(sale, { host, store }), { id: "refund", class: "bad" })) : lockedNote(),
  ];
}

export const salePages = {
  sale: { title: "فروش", any: true, read: (page) => { const { host, sale } = place(page); return api(host).sale(sale); }, draw: salePage },
};
