// The rest of one store: discount codes, emails, upsells, tracking links, payouts, the refund policy and the profile.
import { Problem, agree, api, copy, current, facts, h, mayChange, named, notNow, openPage, prepare, readPage, sheet, state, tell, web } from "./core.js";
import { currencySymbol, formatMoney, priceText, readAmount, readPercent, toUnits } from "./prices.js";
import { lockedNote, productsOf, readCount, refundPeriods } from "./products.js";
import { dateText, t, timeText } from "./words.js";

const MENU = [
  ["codes", "کدهای تخفیف", "ساخت، ویرایش و پایان دادن"], ["emails", "ایمیل به مشتری‌ها", "نوشتن، زمان‌بندی و فرستادن"], ["upsells", "پیشنهادهای خرید", "روشن، خاموش یا حذف کردن Upsells"],
  ["links", "لینک‌های ردیابی", "ساخت لینک و دیدن تعداد کلیک"], ["payouts", "پرداخت‌ها", "پرداخت بعدی و قبلی‌ها"], ["policy", "قانون بازگشت پول", "مهلت و توضیح آن"], ["profile", "مشخصات فروشگاه", "نام و معرفی"],
];

export function manageView() {
  const store = current();
  return [
    h("nav", { class: "card menu", id: "menu" }, MENU.map(([name, title, about]) => h("button", { "data-page": name, onclick: () => openPage(name) }, h("span", { class: "strong" }, t(title)), h("span", { class: "small muted" }, t(about)))),
      mayChange(store) && h("button", { id: "export", onclick: exportSales }, h("span", { class: "strong" }, t("فایل فروش‌ها")), h("span", { class: "small muted" }, t("Gumroad فایل CSV را ایمیل می‌کند")))),
    !mayChange(store) && lockedNote(),
  ];
}

/** Runs a change of the open page, reads the page again and says what was done. */
async function changed(done, text) {
  if (!done) return;
  await readPage();
  tell(text);
}
const button = (text, onclick, props = {}) => h("button", { onclick: () => notNow() || onclick(), ...props }, text);
/** Gumroad takes times without fractions of a second. */
const stamp = (time) => new Date(time).toISOString().replace(/\.\d+Z$/, "Z");
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);

// ---------- discount codes ----------

const CODE = /^[A-Za-zÀ-ÖØ-öø-ÿ0-9\-_]+$/;
const offText = (code) => (code.percent_off !== undefined && code.percent_off !== null ? `${code.percent_off}%` : formatMoney(code.amount_cents ?? 0, code.currency_type ?? "usd"));
const isOver = (code) => !!code.expires_at && Date.parse(code.expires_at) <= Date.now();
const codeState = (code) =>
  isOver(code) ? ["bad", "تمام شده"] : code.valid_at && Date.parse(code.valid_at) > Date.now() ? ["muted", "هنوز شروع نشده"] : code.max_purchase_count && code.times_used >= code.max_purchase_count ? ["bad", "ظرفیتش پر شده"] : ["good", "فعال"];

/** A sheet for a new code. product: the one it is for, or nothing to ask. */
export async function newCode(product) {
  if (notNow()) return;
  const store = current();
  const products = product ? [product] : await prepare(() => productsOf(store.host));
  if (!products) return;
  if (!products.length) return tell(t("این فروشگاه هنوز محصولی ندارد."), true);
  const chosen = (values) => products.find(({ id }) => id === values.product);
  const done = await sheet({
    title: t("کد تخفیف تازه"),
    fields: [
      { id: "code", label: t("کد"), mode: "text", max: 60, hint: t("حرف انگلیسی، عدد، خط تیره و زیرخط؛ مثل SUMMER20") },
      { id: "product", type: "select", label: t("برای"), value: product?.id ?? "", options: [["", t("همهٔ محصول‌ها")], ...products.map(({ id, name }) => [id, name])] },
      { id: "kind", type: "select", label: t("نوع تخفیف"), value: "percent", options: [["percent", t("درصد")], ["cents", t("مبلغ ثابت")]] },
      { id: "off", label: t("مقدار تخفیف"), mode: "decimal" },
      { id: "until", type: "date", label: t("تا پایان روز"), hint: t("خالی یعنی بدون پایان") },
      { id: "limit", label: t("حداکثر تعداد استفاده"), mode: "numeric", hint: t("خالی یعنی بدون محدودیت") },
      { id: "least", label: t("حداقل مبلغ خرید"), mode: "decimal", hint: t("خالی یعنی بدون حداقل") },
      { id: "auto", type: "check", label: t("خودکار روی همهٔ خریدها بنشیند"), when: ({ product: id }) => !id },
      { id: "label", label: t("نوشتهٔ روی محصول‌ها، مثل Summer sale"), max: 32, when: ({ product: id, auto }) => !id && auto },
    ],
    action: t("ادامه"),
    run: async (values) => {
      const code = values.code.trim();
      if (!CODE.test(code)) throw new Problem(t("کد فقط حرف، عدد، خط تیره و زیرخط می‌پذیرد."));
      const own = chosen(values);
      const { currency } = own ?? products[0];
      const percent = values.kind === "percent" ? readPercent(values.off, "up") : null;
      const fixed = values.kind === "cents" ? readAmount(values.off) : null;
      if (values.kind === "percent" && !(Number.isInteger(percent) && percent <= 100)) throw new Problem(t("درصد باید عددی از ۱ تا ۱۰۰ باشد."));
      if (values.kind === "cents" && !fixed) throw new Problem(t("مبلغ را مثل 5 یا 7.50 بنویسید."));
      const until = values.until ? new Date(`${values.until}T23:59:59`) : null;
      if (until && until <= new Date()) throw new Problem(t("تاریخ پایان گذشته است."));
      const limit = readCount(values.limit);
      const least = values.least.trim() ? readAmount(values.least) : null;
      if (values.least.trim() && !least) throw new Problem(t("مبلغ را مثل 5 یا 7.50 بنویسید."));
      const auto = !own && values.auto;
      const off = percent ? `${percent}%` : formatMoney(toUnits(fixed, currency), currency);
      const sure = await agree({
        title: t("این کد در {store} ساخته شود؟", { store: store.name }),
        body: [
          percent === 100 && h("p", { class: "bad strong" }, t("با تخفیف ۱۰۰٪ محصول رایگان می‌شود.")),
          facts([[t("کد"), code], [t("تخفیف"), off], [t("برای"), own ? own.name : t("همهٔ محصول‌ها")], [t("تا پایان روز"), values.until ? dateText(values.until) : t("بدون پایان")], [t("حداکثر تعداد استفاده"), limit ? String(limit) : t("بدون محدودیت")],
            [t("حداقل مبلغ خرید"), least && formatMoney(toUnits(least, currency), currency)], [t("خودکار"), auto && t("بله")]]),
        ],
        action: t("ساخت کد"),
      });
      if (!sure) return false;
      return api(store.host).createOfferCode((own ?? products[0]).id, {
        name: code, universal: !own, offer_type: percent ? "percent" : "cents", ...(percent ? { amount_off: percent } : { amount_cents: toUnits(fixed, currency) }),
        ...(limit ? { max_purchase_count: limit } : {}), ...(until ? { expires_at: stamp(until) } : {}), ...(least ? { minimum_amount_cents: toUnits(least, currency) } : {}), ...(auto ? { auto_apply: true, ...(values.label.trim() ? { sale_label: values.label.trim() } : {}) } : {}),
      });
    },
  });
  if (!done) return;
  if (state.page?.name === "codes") await readPage();
  tell(t("کد {code} ساخته شد.", { code: done.name }));
}

async function editCode(code) {
  const store = current();
  const currency = code.currency_type ?? "usd";
  const [least, limit] = [code.minimum_amount_cents ? priceText(code.minimum_amount_cents, currency) : "", String(code.max_purchase_count ?? "")];
  const until = code.expires_at ? stamp(Date.parse(code.expires_at) - new Date(code.expires_at).getTimezoneOffset() * 6e4).slice(0, 10) : "";
  await changed(await sheet({
    title: t("ویرایش {code}", { code: code.name }), body: h("p", { class: "small muted" }, t("خود کد و مقدار تخفیف را Gumroad بعد از ساخت عوض نمی‌کند.")),
    fields: [
      { id: "until", type: "date", label: t("تا پایان روز"), value: until, hint: t("خالی یعنی بدون پایان") },
      { id: "limit", label: t("حداکثر تعداد استفاده"), value: limit, mode: "numeric", hint: t("تا الان {n} بار استفاده شده", { n: code.times_used ?? 0 }) },
      { id: "least", label: `${t("حداقل مبلغ خرید")} (${currencySymbol(currency)})`, value: least, mode: "decimal" },
      ...(code.universal ? [{ id: "auto", type: "check", label: t("خودکار روی همهٔ خریدها بنشیند"), value: code.auto_apply }] : []),
    ],
    action: t("ذخیره"),
    run: async (values) => {
      const changes = {};
      if (values.until !== until) changes.expires_at = values.until ? stamp(`${values.until}T23:59:59`) : null;
      if (values.limit.trim() !== limit) changes.max_purchase_count = readCount(values.limit);
      if (values.least.trim() !== least) {
        const typed = readAmount(values.least);
        if (values.least.trim() && !typed) throw new Problem(t("مبلغ را مثل 5 یا 7.50 بنویسید."));
        changes.minimum_amount_cents = typed ? toUnits(typed, currency) : null;
      }
      if (code.universal && values.auto !== !!code.auto_apply) changes.auto_apply = values.auto;
      if (Object.keys(changes).length) await api(store.host).updateOfferCode(code.id, changes);
      return true;
    },
  }), t("ذخیره شد."));
}
const endCode = async (code) => {
  const store = current();
  await changed(await agree({
    title: t("کد {code} همین حالا تمام شود؟", { code: code.name }), body: h("p", {}, t("دیگر کسی نمی‌تواند از آن استفاده کند. با ویرایش تاریخ پایان دوباره فعال می‌شود.")), action: t("پایان بده"), danger: true,
    run: async () => { await api(store.host).updateOfferCode(code.id, { expires_at: stamp(Date.now()), ...(Date.parse(code.valid_at ?? "") > Date.now() ? { valid_at: null } : {}) }); return true; },
  }), t("کد {code} تمام شد.", { code: code.name }));
};
const removeCode = async (code) => {
  const store = current();
  const products = await prepare(() => productsOf(store.host));
  // Gumroad only deletes a code through a product that it works for.
  const product = products?.find(({ currency }) => !code.currency_type || code.percent_off || currency === code.currency_type);
  if (!product) return;
  await changed(await sheet({ title: t("کد {code} حذف شود؟", { code: code.name }), action: t("حذف"), danger: true, sure: t("می‌دانم که این کار برگشت ندارد."), run: async () => { await api(store.host).deleteOfferCode(product.id, code.id); return true; } }), t("کد {code} حذف شد.", { code: code.name }));
};

function codesPage(codes) {
  const may = mayChange(current());
  return [
    may ? button(t("کد تخفیف تازه"), () => newCode(), { id: "new", class: "primary wide" }) : lockedNote(),
    codes.map((code) => {
      const [look, text] = codeState(code);
      return h("section", { class: "card item" },
        h("div", { class: "between" }, h("bdi", { class: "strong" }, code.name), h("bdi", { class: "strong" }, offText(code))),
        h("div", { class: "small muted" }, h("span", { class: look }, t(text)), " · ", code.universal ? t("همهٔ محصول‌ها") : t("بعضی محصول‌ها"), code.auto_apply && [" · ", t("خودکار")]),
        h("div", { class: "small muted" }, code.max_purchase_count ? t("{n} از {total} استفاده", { n: code.times_used ?? 0, total: code.max_purchase_count }) : t("{n} استفاده", { n: code.times_used ?? 0 }), code.expires_at && [" · ", t("پایان: {date}", { date: timeText(code.expires_at) })]),
        h("div", { class: "actions" }, button(t("کپی"), () => copy(code.name)), may && button(t("ویرایش"), () => editCode(code)), may && !isOver(code) && button(t("پایان دادن"), () => endCode(code)), may && code.universal && button(t("حذف"), () => removeCode(code), { class: "bad" })));
    }),
    !codes.length && empty(t("هنوز کد تخفیفی ندارید.")),
  ];
}
const empty = (text) => h("p", { class: "card muted" }, text);

// ---------- emails ----------

const MOST_EMAILS = 30;
const AUDIENCES = [["customers", "مشتری‌ها"], ["followers", "دنبال‌کننده‌ها"], ["all", "همهٔ مخاطب‌ها"], ["product", "خریدارهای یک محصول"]];
const AUDIENCE_NAMES = { seller: "مشتری‌ها", follower: "دنبال‌کننده‌ها", audience: "همهٔ مخاطب‌ها", product: "خریدارهای یک محصول", variant: "خریدارهای یک نسخه", affiliate: "همکارهای فروش" };
const EMAIL_STATES = { draft: ["muted", "پیش‌نویس"], scheduled: ["good", "زمان‌بندی شده"], published: ["good", "فرستاده شده"] };

const escapeHtml = (text) => text.replace(/[&<>"]/g, (letter) => `&#${letter.charCodeAt(0)};`);
const LINK = /\[([^\][\n]+)\]\((https?:\/\/[^\s()]+)\)|https?:\/\/[^\s<>"]*[^\s<>"'.,;:!?)]/g;
/** Every line is a paragraph; plain addresses and [name](address) are links. */
export function emailHtml(text) {
  const inline = (line) => {
    let html = "";
    let at = 0;
    for (const match of line.matchAll(LINK)) {
      const [whole, name = whole, address = whole] = match;
      html += `${escapeHtml(line.slice(at, match.index))}<a href="${escapeHtml(address)}">${escapeHtml(name)}</a>`;
      at = match.index + whole.length;
    }
    return html + escapeHtml(line.slice(at));
  };
  return text.split("\n").map((line) => line.trim()).filter(Boolean).map((line) => `<p>${inline(line)}</p>`).join("");
}
/** The words of an email, without running or loading anything in it. */
const plainText = (html) => {
  const page = new DOMParser().parseFromString(String(html ?? "").replace(/<\/(p|h\d|li|div)>|<br\s*\/?>/gi, "$&\n"), "text/html");
  return page.body.textContent.replace(/\n{2,}/g, "\n").trim();
};
const audienceOf = ({ audience_type }) => (AUDIENCE_NAMES[audience_type] ? t(AUDIENCE_NAMES[audience_type]) : audience_type);

async function newEmail() {
  const store = current();
  const products = await prepare(() => productsOf(store.host));
  if (!products) return;
  await changed(await sheet({
    title: t("ایمیل تازه"),
    fields: [
      { id: "subject", label: t("موضوع"), max: 255 },
      { id: "body", type: "area", label: t("متن"), hint: t("هر خط یک پاراگراف است. لینک را ساده یا به شکل [نام](آدرس) بنویسید.") },
      { id: "audience", type: "select", label: t("برای"), value: "customers", options: AUDIENCES.map(([key, text]) => [key, t(text)]) },
      { id: "product", type: "select", label: t("محصول"), options: products.map(({ id, name }) => [id, name]), when: ({ audience }) => audience === "product" },
    ],
    action: t("ذخیرهٔ پیش‌نویس"),
    run: async ({ subject, body, audience, product }) => {
      if (!subject.trim() || !body.trim()) throw new Problem(t("موضوع و متن را بنویسید."));
      if (audience === "product" && !product) throw new Problem(t("این فروشگاه هنوز محصولی ندارد."));
      await api(store.host).createEmail({ subject: subject.trim(), body: emailHtml(body), audience, ...(audience === "product" ? { product_id: product } : {}) });
      return true;
    },
  }), t("پیش‌نویس ذخیره شد. هنوز برای کسی فرستاده نشده."));
}
async function testEmail(email) {
  const store = current();
  const done = await agree({ title: t("نمونهٔ این ایمیل برای خودتان فرستاده شود؟"), body: named(email.subject), action: t("بفرست"), run: async () => { await api(store.host).previewEmail(email.id); return true; } });
  if (done) tell(t("نمونه به ایمیل حساب Gumroad شما فرستاده شد."));
}
async function sendEmail(email) {
  const store = current();
  await changed(await sheet({
    title: t("این ایمیل همین حالا فرستاده شود؟"), body: [facts([[t("فروشگاه"), store.name], [t("موضوع"), email.subject], [t("برای"), audienceOf(email)]]), h("div", { class: "scroll small" }, plainText(email.message).split("\n").map((line) => h("p", { dir: "auto" }, line)))],
    action: t("بفرست"), danger: true, sure: t("می‌دانم که ایمیل فرستاده‌شده برنمی‌گردد."), run: async () => { await api(store.host).sendEmail(email.id); return true; },
  }), t("ایمیل فرستاده شد."));
}
async function scheduleEmail(email) {
  const store = current();
  await changed(await sheet({
    title: t("زمان‌بندی ایمیل"), body: facts([[t("موضوع"), email.subject], [t("برای"), audienceOf(email)]]), fields: [{ id: "at", type: "datetime-local", label: t("زمان فرستادن (ساعت همین گوشی)") }], action: t("زمان‌بندی کن"),
    run: async ({ at }) => {
      if (!at || new Date(at) <= new Date()) throw new Problem(t("زمانی در آینده انتخاب کنید."));
      await api(store.host).scheduleEmail(email.id, stamp(at));
      return true;
    },
  }), t("ایمیل زمان‌بندی شد."));
}
async function unscheduleEmail(email) {
  const store = current();
  await changed(await agree({ title: t("زمان‌بندی این ایمیل لغو شود؟"), body: named(email.subject), action: t("لغو زمان‌بندی"), run: async () => { await api(store.host).unscheduleEmail(email.id); return true; } }), t("زمان‌بندی لغو شد و ایمیل دوباره پیش‌نویس است."));
}
async function removeEmail(email) {
  const store = current();
  await changed(await sheet({ title: t("این ایمیل حذف شود؟"), body: named(email.subject), action: t("حذف"), danger: true, sure: t("می‌دانم که این کار برگشت ندارد."), run: async () => { await api(store.host).deleteEmail(email.id); return true; } }), t("ایمیل حذف شد."));
}
function emailsPage(emails) {
  return [
    button(t("ایمیل تازه"), newEmail, { id: "new", class: "primary wide" }),
    emails.map((email) => {
      const [look, text] = EMAIL_STATES[email.state] ?? EMAIL_STATES.draft;
      const at = email.state === "published" ? email.published_at : email.state === "scheduled" ? email.scheduled_at : null;
      return h("section", { class: "card item" }, h("div", { class: "strong" }, h("bdi", {}, email.subject || "—")),
        h("div", { class: "small muted" }, h("span", { class: look }, t(text)), at && [" · ", timeText(at)], " · ", audienceOf(email), Number.isInteger(email.recipients_count) && [" · ", t("{n} گیرنده", { n: email.recipients_count })]),
        h("details", {}, h("summary", { class: "small" }, t("متن")), plainText(email.message).split("\n").map((line) => h("p", { class: "small", dir: "auto" }, line))),
        h("div", { class: "actions" },
          email.state === "draft" && [button(t("فرستادن"), () => sendEmail(email)), button(t("زمان‌بندی"), () => scheduleEmail(email))], email.state === "scheduled" && button(t("لغو زمان‌بندی"), () => unscheduleEmail(email)),
          email.state !== "published" && [button(t("نمونه برای خودم"), () => testEmail(email)), button(t("حذف"), () => removeEmail(email), { class: "bad" })], web(email.url, t("باز کردن"), { class: "button" })));
    }),
    !emails.length && empty(t("هنوز ایمیلی ندارید.")),
  ];
}

// ---------- upsells ----------

function upsellsPage(upsells) {
  const store = current();
  const may = mayChange(store);
  const pause = async ({ id, name, paused }) => changed(await agree({
    title: paused ? t("«{name}» روشن شود؟", { name }) : t("«{name}» خاموش شود؟", { name }), body: h("p", {}, paused ? t("خریدارها دوباره آن را موقع پرداخت می‌بینند.") : t("خریدارها دیگر آن را موقع پرداخت نمی‌بینند.")), action: paused ? t("روشن کن") : t("خاموش کن"),
    run: async () => { await api(store.host).updateUpsell(id, { paused: !paused }); return true; },
  }), t("ذخیره شد."));
  const remove = async ({ id, name }) => changed(await sheet({ title: t("«{name}» حذف شود؟", { name }), action: t("حذف"), danger: true, sure: t("می‌دانم که این کار برگشت ندارد."), run: async () => { await api(store.host).deleteUpsell(id); return true; } }), t("«{name}» حذف شد.", { name }));
  const off = ({ discount, product }) => discount && (discount.type === "percent" ? `${discount.percents}%` : formatMoney(discount.cents, product?.currency_type ?? "usd"));
  return [
    !may && lockedNote(),
    upsells.map((upsell) => h("section", { class: "card item" }, h("div", { class: "strong" }, h("bdi", {}, upsell.name)),
      h("div", { class: "small muted" }, h("span", { class: upsell.paused ? "bad" : "good" }, upsell.paused ? t("خاموش") : t("روشن")), off(upsell) && [" · ", t("{off} تخفیف", { off: `\u2068${off(upsell)}\u2069` })]),
      facts([[upsell.cross_sell ? t("پیشنهاد") : t("محصول"), upsell.product?.name], [t("کجا"), upsell.cross_sell ? (upsell.universal ? t("همهٔ محصول‌ها") : (upsell.selected_products ?? []).map(({ name }) => name).join(", ")) : t("نسخهٔ بهتر همان محصول")]]),
      may && h("div", { class: "actions" }, button(upsell.paused ? t("روشن کردن") : t("خاموش کردن"), () => pause(upsell)), button(t("حذف"), () => remove(upsell), { class: "bad" })))),
    !upsells.length && empty(t("پیشنهاد خریدی ندارید. ساختن آن در افزونهٔ کامپیوتر است.")),
  ];
}

// ---------- tracking links ----------

async function newLink() {
  const store = current();
  const products = await prepare(() => productsOf(store.host));
  if (!products) return;
  await changed(await sheet({
    title: t("لینک ردیابی تازه"),
    fields: [
      { id: "title", label: t("نام"), max: 200, hint: t("فقط خودتان می‌بینید؛ مثل Instagram bio") }, { id: "target", type: "select", label: t("به کجا برود"), value: "", options: [["", t("صفحهٔ فروشگاه")], ...products.map(({ id, name }) => [id, name])] },
      { id: "utm_source", label: t("منبع (source)"), mode: "text", hint: "instagram" }, { id: "utm_medium", label: t("نوع (medium)"), mode: "text", hint: "social" }, { id: "utm_campaign", label: t("کمپین (campaign)"), mode: "text", hint: "new-year" },
    ],
    action: t("ساخت لینک"),
    run: async ({ title, target, ...marks }) => {
      const clean = Object.fromEntries(Object.entries(marks).map(([name, value]) => [name, value.trim().toLowerCase().replace(/\s+/g, "-")]));
      if (!title.trim() || Object.values(clean).some((value) => !value)) throw new Problem(t("نام، منبع، نوع و کمپین را پر کنید."));
      await api(store.host).createUtmLink({ title: title.trim(), target_resource_type: target ? "product_page" : "profile_page", ...(target ? { target_resource_id: target } : {}), ...clean });
      return true;
    },
  }), t("لینک ساخته شد."));
}
function linksPage(links) {
  const store = current();
  const may = mayChange(store);
  const toggle = async ({ id, title, enabled }) => changed(await agree({ title: enabled ? t("«{name}» خاموش شود؟", { name: title }) : t("«{name}» روشن شود؟", { name: title }), action: enabled ? t("خاموش کن") : t("روشن کن"), run: async () => { await api(store.host).setUtmLink(id, !enabled); return true; } }), t("ذخیره شد."));
  const remove = async ({ id, title }) => changed(await sheet({ title: t("«{name}» حذف شود؟", { name: title }), body: h("p", {}, t("هر جا این لینک را گذاشته‌اید از کار می‌افتد.")), action: t("حذف"), danger: true, sure: t("می‌دانم که این کار برگشت ندارد."), run: async () => { await api(store.host).deleteUtmLink(id); return true; } }), t("«{name}» حذف شد.", { name: title }));
  return [
    may ? button(t("لینک ردیابی تازه"), newLink, { id: "new", class: "primary wide" }) : lockedNote(),
    links.map((link) => h("section", { class: "card item" }, h("div", { class: "between" }, h("bdi", { class: "strong" }, link.title), h("span", { class: link.enabled ? "small good" : "small bad" }, link.enabled ? t("روشن") : t("خاموش"))),
      h("div", { class: "small muted" }, t("{n} کلیک، {unique} نفر", { n: link.total_clicks ?? 0, unique: link.unique_clicks ?? 0 }), " · ", h("bdi", {}, [link.utm_source, link.utm_medium, link.utm_campaign].filter(Boolean).join(" / "))),
      h("div", { class: "actions" }, button(t("کپی لینک"), () => copy(link.short_url)), may && button(link.enabled ? t("خاموش کردن") : t("روشن کردن"), () => toggle(link)), may && button(t("حذف"), () => remove(link), { class: "bad" })))),
    !links.length && empty(t("هنوز لینک ردیابی ندارید.")),
  ];
}

// ---------- payouts, refund policy, profile, export ----------

const PAID = { completed: ["good", "پرداخت شد"], processing: ["muted", "در حال پرداخت"], creating: ["muted", "در حال پرداخت"], unclaimed: ["bad", "دریافت نشده"], failed: ["bad", "ناموفق"], cancelled: ["bad", "لغو شد"], reversed: ["bad", "برگشت خورد"], returned: ["bad", "برگشت خورد"] };
const payoutsPage = (payouts) => [
  h("section", { class: "card" }, payouts.length ? payouts.map(({ id, amount, currency, status, created_at }) => {
    const [look, text] = id ? PAID[status] ?? ["muted", "در حال پرداخت"] : ["muted", "پرداخت بعدی"];
    return h("div", { class: "line between" }, h("span", {}, dateText(created_at.slice(0, 10), { day: "numeric", month: "long", year: "numeric" }), h("div", { class: `small ${look}` }, t(text))), h("bdi", { class: "strong" }, `${amount} ${String(currency ?? "usd").toUpperCase()}`));
  }) : h("p", { class: "muted" }, t("هنوز پرداختی نیست."))),
];

function policyPage(policy) {
  const store = current();
  const edit = async () => changed(await sheet({
    title: t("قانون بازگشت پول"), body: h("p", { class: "small muted" }, t("برای محصول‌هایی که قانون جدا ندارند.")),
    fields: [{ id: "refund_period", type: "select", label: t("مهلت"), value: policy.refund_period, options: refundPeriods(false) }, { id: "fine_print", type: "area", label: t("توضیح"), value: policy.fine_print ?? "" }], action: t("ذخیره"),
    run: async (values) => {
      if (values.fine_print.length > 3000) throw new Problem(t("توضیح بیشتر از ۳۰۰۰ حرف است."));
      await api(store.host).updateRefundPolicy(values);
      return true;
    },
  }), t("ذخیره شد."));
  return [h("section", { class: "card" }, facts([[t("مهلت"), refundPeriods(false).find(([key]) => key === policy.refund_period)?.[1] ?? policy.title], [t("توضیح"), policy.fine_print]]), !policy.in_effect && h("p", { class: "small muted" }, t("قانون فروشگاه الان به کار نمی‌رود؛ هر محصول قانون خودش را دارد.")),
    mayChange(store) && policy.in_effect && button(t("ویرایش"), edit, { id: "edit", class: "primary wide" })), !mayChange(store) && lockedNote()];
}

function profilePage(user) {
  const store = current();
  const edit = async () => changed(await sheet({
    title: t("مشخصات فروشگاه"), fields: [{ id: "name", label: t("نام"), value: user.name ?? "", max: 100 }, { id: "bio", type: "area", label: t("معرفی"), value: user.bio ?? "" }], action: t("ذخیره"),
    run: async ({ name, bio }) => {
      if (!name.trim()) throw new Problem(t("نام فروشگاه خالی است."));
      await api(store.host).updateUser({ name: name.trim(), bio });
      return true;
    },
  }), t("ذخیره شد."));
  return [h("section", { class: "card" }, facts([[t("نام"), user.name], [t("معرفی"), user.bio], [t("آدرس"), web(user.url, store.host)]]), mayChange(store) && button(t("ویرایش"), edit, { id: "edit", class: "primary wide" })), !mayChange(store) && lockedNote()];
}

async function exportSales() {
  if (notNow()) return;
  const store = current();
  const done = await sheet({
    title: t("فایل فروش‌ها"), body: h("p", { class: "small muted" }, t("Gumroad فایل CSV را به ایمیل حساب همین فروشگاه می‌فرستد.")),
    fields: [{ id: "from", type: "date", label: t("از"), value: `${today().slice(0, 8)}01` }, { id: "to", type: "date", label: t("تا"), value: today() }], action: t("درخواست فایل"),
    run: async ({ from, to }) => {
      if (!from || !to || from > to) throw new Problem(t("تاریخ‌ها را درست انتخاب کنید."));
      await api(store.host).exportSales(from, to);
      return true;
    },
  });
  if (done) tell(t("درخواست ثبت شد؛ فایل چند دقیقه بعد به ایمیل حساب می‌رسد."));
}

const reading = (read) => () => read(api(current().host));
export const managePages = {
  codes: { title: "کدهای تخفیف", read: reading((store) => store.offerCodes()), draw: codesPage },
  emails: { title: "ایمیل به مشتری‌ها", read: reading((store) => store.emails((items) => items.length < MOST_EMAILS)), draw: emailsPage },
  upsells: { title: "پیشنهادهای خرید", read: reading((store) => store.upsells()), draw: upsellsPage },
  links: { title: "لینک‌های ردیابی", read: reading((store) => store.utmLinks()), draw: linksPage },
  payouts: { title: "پرداخت‌ها", read: reading((store) => store.payouts()), draw: payoutsPage },
  policy: { title: "قانون بازگشت پول", read: reading((store) => store.refundPolicy()), draw: policyPage },
  profile: { title: "مشخصات فروشگاه", read: reading((store) => store.user()), draw: profilePage },
};
