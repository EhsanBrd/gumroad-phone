// Gumroad's official API, used with an access token that the user has made. It needs no open Gumroad tab, so the panel,
// the background script and the phone page can all use it. It knows nothing about the extension.
const BASE = "https://api.gumroad.com/v2";
const MOST_PAGES = 400;

/** code: "token" (not accepted), "scope" (may not do this), "rate", "offline", "missing", "format", or "refused" with Gumroad's own words in text. */
export class ApiError extends Error {
  constructor(code, text = "") {
    super(text || code);
    this.code = code;
    this.text = text;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const part = encodeURIComponent;

export class GumroadApi {
  #token;

  constructor(token, wait = sleep) {
    this.#token = token;
    this.wait = wait;
  }

  async #call(method, path, body) {
    for (let attempt = 0; ; attempt++) {
      const response = await fetch(BASE + path, {
        method, credentials: "omit", cache: "no-store",
        headers: { Authorization: `Bearer ${this.#token}`, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
        body: body && JSON.stringify(body),
      }).catch(() => null);
      // Asking again can do no harm, sending again could.
      if (!response && method === "GET" && attempt < 2) {
        await this.wait(2000);
        continue;
      }
      if (!response) throw new ApiError("offline");
      if (response.status === 429 && attempt < 3) {
        await this.wait(Math.min(Number(response.headers.get("Retry-After")) || 20, 90) * 1000);
        continue;
      }
      const code = { 401: "token", 403: "scope", 404: "missing", 429: "rate" }[response.status];
      if (code) throw new ApiError(code);
      const data = await response.json().catch(() => null);
      if (!data) throw new ApiError("format");
      if (!response.ok || data.success === false) throw new ApiError("refused", String(data.message ?? data.error ?? response.status));
      return data;
    }
  }

  /** Every entry of a list that comes in pages. more: called after each page, returns false to stop. */
  async #all(path, key, more = () => true) {
    const items = [];
    let pageKey = "";
    for (let page = 0; page < MOST_PAGES; page++) {
      const data = await this.#call("GET", path + (pageKey ? `${path.includes("?") ? "&" : "?"}page_key=${part(pageKey)}` : ""));
      if (!Array.isArray(data[key])) throw new ApiError("format");
      items.push(...data[key]);
      pageKey = data.next_page_key;
      if (!pageKey || more(items) === false) break;
    }
    return items;
  }

  /** The account: { id, name, url, … } */
  user = async () => (await this.#call("GET", "/user")).user;
  products = (more) => this.#all("/products", "products", more);
  product = async (id) => (await this.#call("GET", `/products/${part(id)}`)).product;
  /** Changes only the given fields. */
  updateProduct = async (id, changes) => (await this.#call("PUT", `/products/${part(id)}`, changes)).product;
  createProduct = async (product) => (await this.#call("POST", "/products", product)).product;
  setPublished = async (id, on) => (await this.#call("PUT", `/products/${part(id)}/${on ? "enable" : "disable"}`)).product;
  categories = async () => (await this.#call("GET", "/categories")).categories;

  /** A product's versions: [{ id, title, versions: [{ id, name, description, price_difference_cents, max_purchase_count }] }] */
  async versions(id) {
    const base = `/products/${part(id)}/variant_categories`;
    const groups = (await this.#call("GET", base)).variant_categories;
    return Promise.all(groups.map(async (group) => ({ ...group, versions: (await this.#call("GET", `${base}/${part(group.id)}/variants`)).variants })));
  }
  createVersions = async (id, title) => (await this.#call("POST", `/products/${part(id)}/variant_categories`, { title })).variant_category;
  createVersion = async (id, group, version) => (await this.#call("POST", `/products/${part(id)}/variant_categories/${part(group)}/variants`, version)).variant;

  /** A place for an image that is about to be uploaded: { signed_id, direct_upload: { url, headers } } */
  reserveImage = (blob) => this.#call("POST", "/direct_uploads", { blob });
  addCover = async (id, signedId) => (await this.#call("POST", `/products/${part(id)}/covers`, { signed_blob_id: signedId })).covers;
  setThumbnail = async (id, signedId) => (await this.#call("POST", `/products/${part(id)}/thumbnail`, { signed_blob_id: signedId })).thumbnail;

  /** Sales of a period, newest first. after and before are dates (YYYY-MM-DD). They hold personal data of customers. */
  sales = ({ after, before } = {}, more) =>
    this.#all(`/sales?${new URLSearchParams({ ...(after ? { after } : {}), ...(before ? { before } : {}) })}`, "sales", more);
  /** Totals of a period in US cents, in the store's time zone: { gross_cents, net_cents, units, refunded_cents, breakdown }. group: product, day, week or month */
  summary = async (from, to, group = "") =>
    this.#call("GET", `/sales/summary?${new URLSearchParams({ from, to, ...(group ? { group_by: group } : {}) })}`);
  payouts = async () => (await this.#call("GET", "/payouts")).payouts;

  // ---------- what the phone page changes ----------

  /** Whether the token may change things. Only a Full access one may see the emails. */
  async mayChange() {
    try {
      await this.#call("GET", "/emails?type=draft");
      return true;
    } catch (error) {
      if (error.code === "scope") return false;
      throw error;
    }
  }

  /** Puts products into a bundle, in this order: [{ product_id, variant_id }]. One with several versions needs variant_id. */
  setBundle = async (id, products) => (await this.#call("PUT", `/products/${part(id)}/bundle_contents`, { products: products.map((product, position) => ({ ...product, quantity: 1, position })) })).product;
  updateVersion = async (id, group, version, changes) =>
    (await this.#call("PUT", `/products/${part(id)}/variant_categories/${part(group)}/variants/${part(version)}`, changes)).variant;
  deleteProduct = (id) => this.#call("DELETE", `/products/${part(id)}`);
  /** The newest 100 written reviews: [{ rating, message, created_at, rater_name, response }] */
  reviews = async (id) => (await this.#call("GET", `/products/${part(id)}/reviews`)).product_reviews;

  /** Discount codes of the whole store, or the ones that work for one product. */
  offerCodes = (product = "") => this.#all(`${product ? `/products/${part(product)}` : ""}/offer_codes`, "offer_codes");
  createOfferCode = async (product, code) => (await this.#call("POST", `/products/${part(product)}/offer_codes`, code)).offer_code;
  updateOfferCode = async (id, changes) => (await this.#call("PUT", `/offer_codes/${part(id)}`, changes)).offer_code;
  /** product: one that the code works for. */
  deleteOfferCode = (product, id) => this.#call("DELETE", `/products/${part(product)}/offer_codes/${part(id)}`);

  sale = async (id) => (await this.#call("GET", `/sales/${part(id)}`)).sale;
  /** The newest 100 sales of a buyer. query: { email }, { name } or { license_key } */
  findSales = async (query) => (await this.#call("GET", `/sales?${new URLSearchParams(query)}`)).sales;
  /** cents: in the currency of the sale; everything without it. */
  refund = async (id, cents = 0) => (await this.#call("PUT", `/sales/${part(id)}/refund`, cents ? { amount_cents: cents } : {})).sale;
  resendReceipt = (id) => this.#call("POST", `/sales/${part(id)}/resend_receipt`);
  setAccess = async (id, on) => (await this.#call("PUT", `/sales/${part(id)}/${on ? "undo_revoke_access" : "revoke_access"}`)).sale;
  setLicense = (product, key, on) => this.#call("PUT", `/licenses/${on ? "enable" : "disable"}`, { product_id: product, license_key: key });
  /** Gumroad emails the file to the account's own address. */
  exportSales = (from, to) => this.#call("POST", "/sales/exports", { from, to });

  emails = (more) => this.#all("/emails", "emails", more);
  /** Makes a draft. audience: customers, followers, all, or product with a product_id. */
  createEmail = async (email) => (await this.#call("POST", "/emails", email)).email;
  previewEmail = (id) => this.#call("POST", `/emails/${part(id)}/preview`);
  sendEmail = async (id) => (await this.#call("POST", `/emails/${part(id)}/send`)).email;
  scheduleEmail = async (id, at) => (await this.#call("POST", `/emails/${part(id)}/schedule`, { to_be_published_at: at })).email;
  unscheduleEmail = async (id) => (await this.#call("POST", `/emails/${part(id)}/unschedule`)).email;
  deleteEmail = (id) => this.#call("DELETE", `/emails/${part(id)}`);

  upsells = async () => (await this.#call("GET", "/upsells")).upsells;
  updateUpsell = async (id, changes) => (await this.#call("PUT", `/upsells/${part(id)}`, changes)).upsell;
  deleteUpsell = (id) => this.#call("DELETE", `/upsells/${part(id)}`);

  utmLinks = () => this.#all("/utm_links", "utm_links");
  createUtmLink = async (link) => (await this.#call("POST", "/utm_links", link)).utm_link;
  setUtmLink = async (id, on) => (await this.#call("PUT", `/utm_links/${part(id)}/${on ? "enable" : "disable"}`)).utm_link;
  deleteUtmLink = (id) => this.#call("DELETE", `/utm_links/${part(id)}`);

  refundPolicy = async () => (await this.#call("GET", "/refund_policy")).refund_policy;
  updateRefundPolicy = async (changes) => (await this.#call("PUT", "/refund_policy", changes)).refund_policy;
  updateUser = async (changes) => (await this.#call("PUT", "/user", changes)).user;
}
