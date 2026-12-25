// What a new product or bundle will consist of, without page or network access.
import { priceText, readAmount, readPercent, toUnits } from "./prices.js";

// ---------- texts ----------

const escapeHtml = (text) => text.replace(/[&<>"]/g, (letter) => `&#${letter.charCodeAt(0)};`);
const LINK = /\[([^\][\n]+)\]\((https?:\/\/[^\s()]+)\)|https?:\/\/[^\s<>"]*[^\s<>"'.,;:!?)]/g;
const linesOf = (text) => text.split("\n").map((line) => line.trim()).filter(Boolean);

/** A line in pieces: [{ text, href }]. Plain addresses and [name](address) are links. */
function piecesOf(line) {
  const pieces = [];
  let at = 0;
  for (const match of line.matchAll(LINK)) {
    const [whole, name = whole, address = whole] = match;
    pieces.push({ text: line.slice(at, match.index) }, { text: name, href: address });
    at = match.index + whole.length;
  }
  return [...pieces, { text: line.slice(at) }].filter(({ text }) => text);
}

/** Every line is a paragraph. */
export const textHtml = (text) =>
  linesOf(text).map((line) => `<p>${piecesOf(line).map((piece) => (piece.href ? `<a href="${escapeHtml(piece.href)}">${escapeHtml(piece.text)}</a>` : escapeHtml(piece.text))).join("")}</p>`).join("");

/** The same as the page that buyers get after paying. */
export const buyersPage = (text) => [{
  title: null,
  description: {
    type: "doc",
    content: linesOf(text).map((line) => ({
      type: "paragraph",
      content: piecesOf(line).map(({ text: words, href }) => (href ? { type: "tiptap-link", attrs: { href }, content: [{ type: "text", text: words }] } : { type: "text", text: words })),
    })),
  },
}];

/** Whether buyers of a product, as the API shows it, would get nothing at all. */
export function givesNothing({ files, rich_content, variants, bundle_products }) {
  const hasText = (pages) => /"(text|fileEmbed)"/.test(JSON.stringify(pages ?? []));
  return !files?.length && !bundle_products?.length && !hasText(rich_content) && !(variants ?? []).some(({ options }) => options?.some((option) => hasText(option.rich_content)));
}

/** "Wolf, FOX، wolf" -> ["wolf", "fox"], or null when Gumroad wouldn't take them. */
export function readTags(text) {
  const tags = [...new Set(text.split(/[,،]/).map((tag) => tag.trim().toLowerCase()).filter(Boolean))];
  return tags.length > 10 || tags.some((tag) => tag.length < 2 || tag.length > 20 || tag.startsWith("#")) ? null : tags;
}

// ---------- prices ----------

/** A price in the currency's smallest unit; 0 is free. null when it can't be read. */
export function readPrice(text, currency) {
  const price = /^\s*[0۰]+\s*$/.test(text) ? 0 : readAmount(text);
  return price === null ? null : toUnits(price, currency);
}

const VERSION = /^(.+?)(?:\s*[:=]\s*|\s+(?:[-–—]\s+)?)\p{Sc}?\s*([\d۰-۹][\d۰-۹.,٫]*)\s*\p{Sc}?$/u;
/** "Personal 10\nCommercial: $50" -> [{ name, cents }]. null when a line can't be read or a name comes twice. */
export function readVersions(text, currency) {
  const list = linesOf(text).map((line) => {
    const [, name, price] = line.match(VERSION) ?? [];
    return name ? { name, cents: readPrice(price, currency) } : { cents: null };
  });
  return list.some(({ cents }) => cents === null) || new Set(list.map(({ name }) => name)).size < list.length ? null : list;
}
/** The versions of a product, see slim(), the way readVersions() reads them. */
export const versionLines = ({ base, versions, currency }) => versions.map(({ name, extra }) => `${name} ${priceText(base + extra, currency)}`).join("\n");

/** What most of the list have in common, of those that have it: commonest(products, "currency") */
export function commonest(list, field) {
  const counts = new Map();
  for (const item of list) if (item[field]) counts.set(item[field], (counts.get(item[field]) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
}
export const isNameTaken = (products, name) => products.some((product) => product.name.trim().toLowerCase() === name.trim().toLowerCase());

// ---------- bundles ----------

export const LICENSES = [["cheapest", "ارزان‌ترین نسخه"], ["priciest", "گران‌ترین نسخه"]];
/** Why a product can't go into a bundle, or "". */
export const outside = ({ bundle, problem }) => (bundle ? "bundle" : problem === "membership" || problem === "groups" ? problem : "");

/** A bundle holds one fixed version of each product: { name, cents }. Without versions the name is "". */
export function versionFor({ base, versions }, license) {
  const all = versions.map(({ name, extra }) => ({ name, cents: base + extra })).sort((a, b) => a.cents - b.cents);
  const paid = all.filter(({ cents }) => cents > 0);
  const list = paid.length ? paid : all;
  return (license === "priciest" ? list.at(-1) : list[0]) ?? { name: "", cents: base };
}

/** The price of a bundle, or null. kind "percent": that much less than separately, ending in .99. "set": exactly amount. */
export function bundlePrice(separate, { kind, percent, amount }, currency) {
  if (kind === "set") return readAmount(amount) ? readPrice(amount, currency) : null;
  const off = readPercent(percent, "down");
  if (!off) return null;
  const exact = (separate * (100 - off)) / 100;
  return toUnits(1, currency) === 1 ? Math.round(exact) : Math.max(99, Math.round((exact + 1) / 100) * 100 - 1);
}

/** "✔ Artist License ➔ (30% OFF!)" -> "Artist License" */
const plainLicense = (name) => name.replace(/\([^)]*\)/g, " ").replace(/[^\p{L}\p{N}&+'’ -]/gu, " ").replace(/\s+/g, " ").trim();
/** What the bundle's page says: the seller's own words, then what is inside. members: [{ name, version }] */
export function bundleText(members, own) {
  const licenses = new Set(members.map(({ version }) => plainLicense(version.name)));
  const [license] = licenses;
  return [
    textHtml(own) || `<p>${members.length} packs together at one price. You get every pack listed below.</p>`,
    licenses.size === 1 && license ? `<p>License included: ${escapeHtml(license)}</p>` : "",
    "<p><strong>What's inside:</strong></p>",
    `<ul>${members.map(({ name }) => `<li>${escapeHtml(name)}</li>`).join("")}</ul>`,
  ].join("");
}
