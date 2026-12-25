// What a price change consists of, without page or network access. The arithmetic is the extension's own (prices.js).
import { changePrices, formatMoney, shownPrices } from "./prices.js";

/** The little of a product that the list needs. Gumroad's answer holds the whole description and all files. */
export function slim({ id, name, published, price, currency, variants, is_tiered_membership, bundle_products, customizable_price, sales_count, short_url, formatted_price, thumbnail_url, taxonomy_id }) {
  const groups = variants ?? [];
  const versions = (groups[0]?.options ?? []).map((option) => ({ name: option.name, extra: option.price_difference ?? 0 }));
  const paid = price > 0 || versions.some(({ extra }) => extra > 0);
  return {
    id, name, published: !!published, base: price ?? 0, currency: String(currency ?? "usd").toLowerCase(), versions,
    bundle: !!bundle_products?.length, ...(bundle_products?.length ? { members: bundle_products.map(({ product_id }) => product_id) } : {}), thumb: thumbnail_url ?? "", category: String(taxonomy_id ?? ""), open: !!customizable_price, sales: sales_count ?? null, url: short_url ?? "", text: formatted_price ?? "",
    // Versions are recognised by their name, so two of the same name can't be told apart.
    problem: is_tiered_membership ? "membership" : groups.length > 1 || new Set(versions.map((version) => version.name)).size < versions.length ? "groups" : paid ? "" : "free",
  };
}

const priced = ({ base, currency, versions, problem }) => ({ currency, base, suggested: null, versions: versions.map(({ name, extra }) => ({ id: name, name, extra })), problem });
const point = ({ base, versions }) => ({ base, extras: Object.fromEntries(versions.map(({ name, extra }) => [name, extra])) });

/** What buyers see: "$10", or "$10 – $50" with several versions. */
export function priceLabel(product) {
  if (product.problem === "membership" || product.problem === "groups") return product.text;
  const all = shownPrices(priced(product)).map(({ cents }) => cents);
  const [least, most] = [Math.min(...all), Math.max(...all)];
  return formatMoney(least, product.currency) + (most > least ? ` – ${formatMoney(most, product.currency)}` : "") + (product.open ? "+" : "");
}

/** The step of one product in a price change: { id, name, currency, from, to }, or { problem }. */
export function planPrice(product, change) {
  const before = priced(product);
  const { target, problem } = changePrices(before, change);
  if (!target) return { product, problem };
  const step = { id: product.id, name: product.name, currency: product.currency, from: point(before), to: point(target), done: false };
  return sameAs(step.from, step.to) ? { product, problem: "same" } : { product, step };
}

/** The step that gives each version of a product the price written for it. totals: name -> cents ("" without versions). */
export function planPrices(product, totals) {
  const before = priced(product);
  const list = Object.values(totals);
  const base = Math.min(...list); // Gumroad takes no negative added amounts
  const to = { base, extras: Object.fromEntries(product.versions.map(({ name }) => [name, totals[name] - base])) };
  return { id: product.id, name: product.name, currency: product.currency, from: point(before), to, done: false };
}

export const sameAs = (a, b) => a.base === b.base && Object.keys(a.extras).length === Object.keys(b.extras).length && Object.entries(a.extras).every(([name, extra]) => b.extras[name] === extra);

/** Whether a product is at one end of a step, or was left between its two ends. Otherwise somebody else changed it. */
export const isBetween = (now, { from, to }) =>
  [from.base, to.base].includes(now.base) && Object.keys(now.extras).length === Object.keys(to.extras).length &&
  Object.entries(now.extras).every(([name, extra]) => name in to.extras && [from.extras[name], to.extras[name]].includes(extra));

/** "$20 → $26 · Commercial $50 → $65" */
export function describeStep({ currency, from, to }) {
  const names = Object.keys(to.extras);
  const line = (name) => `${name ? `${name} ` : ""}${formatMoney(from.base + (from.extras[name] ?? 0), currency)} → ${formatMoney(to.base + (to.extras[name] ?? 0), currency)}`;
  return (names.length ? names : [""]).map(line).join(" · ");
}

export const reversed = (step) => ({ ...step, from: step.to, to: step.from, done: false });

/** Brings one product to the prices of its step and checks what Gumroad then says. "changed" when somebody else changed it since. */
export async function applyStep(api, step) {
  const product = await api.product(step.id);
  const [group] = product.variants?.length ? await api.versions(step.id) : [];
  const versions = group?.versions ?? [];
  const now = { base: product.price, extras: Object.fromEntries(versions.map(({ name, price_difference_cents }) => [name, price_difference_cents ?? 0])) };
  if (sameAs(now, step.to)) return "done";
  if (!isBetween(now, step)) return "changed";
  const saveBase = async () => {
    if (now.base !== step.to.base) now.base = (await api.updateProduct(step.id, { price: step.to.base })).price;
  };
  const saveExtras = async () => {
    for (const { id, name } of versions) {
      if (now.extras[name] !== step.to.extras[name]) now.extras[name] = (await api.updateVersion(step.id, group.id, id, { price_difference_cents: step.to.extras[name] })).price_difference_cents ?? 0;
    }
  };
  // In this order nothing is sold too cheap in the moment between the two.
  if (step.to.base > now.base) {
    await saveBase();
    await saveExtras();
  } else {
    await saveExtras();
    await saveBase();
  }
  return sameAs(now, step.to) ? "done" : "refused";
}
