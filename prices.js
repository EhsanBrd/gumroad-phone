// Changing prices by a percentage or to a fixed amount. No page or network access.
//
// Gumroad stores a base price and, for each version (license), the amount added to it. Buyers see the
// sum, so the sums are what gets changed and rounded; the added amounts follow from them.

// Gumroad's lowest price per currency, in its smallest unit (config/currencies.json).
const MINIMUM = {
  usd: 99, gbp: 59, eur: 79, jpy: 99, inr: 7300, aud: 99, cad: 99, hkd: 799, sgd: 99, twd: 2999, nzd: 99, brl: 533, zar: 1300, chf: 100, ils: 700, php: 4500,
  krw: 111000, pln: 379, czk: 2149, sek: 999, nok: 949, dkk: 649, mxn: 1699, sar: 372, aed: 364, try: 4812, cop: 307474, ron: 449, thb: 3270, myr: 403, vnd: 25618, idr: 1743007,
};
const WITHOUT_CENTS = ["jpy", "vnd"];
const SYMBOLS = { usd: "$", gbp: "£", eur: "€" };

export const LIMITS = { up: 500, down: 95 };
export const ROUNDINGS = [["exact", "دقیق"], ["whole", "رند، بدون سنت"], ["nines", "ختم به ‎.99"]];

export const DIRECTIONS = [["up", "افزایش درصدی"], ["down", "کاهش درصدی"], ["set", "قیمت ثابت"]];
/** What a fixed price does to the licenses above the cheapest one. */
export const OTHERS = [["gap", "همان اختلاف قیمت"], ["ratio", "همان نسبت قیمت"], ["same", "همه همین قیمت"]];

/** An amount as typed -> the currency's smallest unit. */
export const toUnits = (amount, currency) => Math.round(amount * (WITHOUT_CENTS.includes(currency) ? 1 : 100));

export const currencySymbol = (currency) => SYMBOLS[currency] ?? currency.toUpperCase();

/** The number a price field shows, e.g. "12.99" */
export const priceText = (cents, currency) => (WITHOUT_CENTS.includes(currency) ? String(cents ?? 0) : cents % 100 ? (cents / 100).toFixed(2) : String((cents ?? 0) / 100));

export const formatMoney = (cents, currency) => (SYMBOLS[currency] ? SYMBOLS[currency] + priceText(cents, currency) : `${priceText(cents, currency)} ${currency.toUpperCase()}`);

/** Prices out of an edit page's data: { currency, base, suggested, versions: [{ id, name, extra }], problem }, or null if they aren't there. */
export function pricesOf(props) {
  const item = props.product ?? props.bundle;
  if (!item || !Number.isInteger(item.price_cents) || !props.currency_type) return null;
  const variants = item.variants ?? [];
  const tiered = item.native_type === "membership" || variants.some((variant) => "recurrence_price_values" in variant);
  const versions = tiered ? [] : variants.map(({ id, name, price_difference_cents }) => ({ id, name, extra: price_difference_cents ?? 0 }));
  const paid = item.price_cents > 0 || versions.some(({ extra }) => extra > 0);
  return {
    currency: props.currency_type,
    base: item.price_cents,
    // Only shown, and only editable, when buyers may pay more than the price.
    suggested: item.customizable_price ? (item.suggested_price_cents ?? null) : null,
    versions,
    problem: tiered ? "membership" : item.native_type === "coffee" ? "coffee" : paid ? "" : "free",
  };
}

export const PROBLEMS = {
  membership: "اشتراک ماهانه/سالانه؛ قیمتش را در خود Gumroad عوض کنید.",
  coffee: "محصول Coffee؛ قیمتش را در خود Gumroad عوض کنید.",
  free: "رایگان",
  minimum: "قیمت تازه از حداقل Gumroad کمتر می‌شود",
};

const plainNumber = (text) =>
  String(text).trim().replace(/[۰-۹]/g, (digit) => digit.charCodeAt(0) - 0x06f0).replace(/[٪%$£€]/g, "").replace(/[٫,]/g, ".").trim();

/** "7.99" or "$۷٫۹۹" -> number, or null when it can't be used. */
export function readAmount(text) {
  const plain = plainNumber(text);
  return /^\d+(\.\d{1,2})?$/.test(plain) && Number(plain) > 0 ? Number(plain) : null;
}

/** The change a group's fields ask for, as changePrices takes it, or null when the number is missing or wrong. */
export function readChange({ direction, percent, rounding, amount, others }) {
  if (direction === "set") {
    const value = readAmount(amount);
    return value && { direction, amount: value, others };
  }
  const value = readPercent(percent, direction);
  return value && { direction, percent: value, rounding };
}

/** "۳۰" or "12.5" -> number, or null when it can't be used. */
export function readPercent(text, direction) {
  const plain = plainNumber(text);
  const value = /^\d+(\.\d+)?$/.test(plain) ? Number(plain) : NaN;
  return value > 0 && value <= LIMITS[direction] ? value : null;
}

export const isTooLow = (currency, list) => list.some((cents) => cents > 0 && cents < (MINIMUM[currency] ?? 0));

/** The cheapest paid license gets the amount. Free licenses stay free. */
function fixPrices(prices, { amount, others }) {
  const wanted = toUnits(amount, prices.currency);
  const before = shownPrices(prices).map(({ cents }) => cents);
  const cheapest = Math.min(...before.filter((cents) => cents > 0));
  const change = (cents) => (!cents ? cents : others === "same" ? wanted : others === "ratio" ? Math.round((cents * wanted) / cheapest) : cents + wanted - cheapest);
  const totals = before.map(change);
  if (isTooLow(prices.currency, totals)) return { target: null, problem: "minimum" };
  if (totals.every((cents, index) => cents === before[index])) return { target: prices, problem: "" };
  // Gumroad takes no negative added amounts, so the base can't be above any license.
  const base = prices.base && Math.min(...totals);
  return {
    target: {
      ...prices, base,
      // Gumroad refuses a suggestion below the price.
      suggested: prices.suggested && Math.max(base, change(prices.suggested)),
      versions: prices.versions.map((version, index) => ({ ...version, extra: totals[index] - base })),
    },
    problem: "",
  };
}

/** { target, problem }. target has the shape of prices; problem is a key of PROBLEMS. */
export function changePrices(prices, { direction, percent, rounding, amount, others }) {
  if (prices.problem) return { target: null, problem: prices.problem };
  if (direction === "set") return fixPrices(prices, { amount, others });
  const factor = direction === "up" ? 100 + percent : 100 - percent;
  const change = (cents) => {
    if (!cents) return cents;
    const exact = Math.round((cents * factor) / 100);
    if (rounding === "exact" || WITHOUT_CENTS.includes(prices.currency)) return exact;
    const whole = Math.max(100, Math.round(exact / 100) * 100);
    return rounding === "whole" ? whole : Math.max(99, Math.round((exact + 1) / 100) * 100 - 1);
  };
  const base = change(prices.base);
  const totals = prices.versions.map(({ extra }) => change(prices.base + extra));
  const target = {
    ...prices, base,
    suggested: change(prices.suggested),
    versions: prices.versions.map((version, index) => ({ ...version, extra: totals[index] - base })),
  };
  return isTooLow(prices.currency, [base, ...totals]) ? { target: null, problem: "minimum" } : { target, problem: "" };
}

export const samePrices = (a, b) =>
  a.currency === b.currency && a.base === b.base && a.suggested === b.suggested && a.versions.length === b.versions.length &&
  a.versions.every((version, index) => version.id === b.versions[index].id && version.extra === b.versions[index].extra);

/** What buyers see: [{ name, cents }], one entry for each version, or a single unnamed one. */
export const shownPrices = (prices) =>
  prices.versions.length ? prices.versions.map(({ name, extra }) => ({ name, cents: prices.base + extra })) : [{ name: "", cents: prices.base }];

/** "$20 → $26 · Commercial $50 → $65" */
export const describePrices = (before, after) => {
  const next = shownPrices(after);
  return shownPrices(before).map(({ name, cents }, index) => `${name ? `${name} ` : ""}${formatMoney(cents, before.currency)} → ${formatMoney(next[index].cents, after.currency)}`).join(" · ");
};
