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
  /** Discount codes that apply to the whole store or to some products. */
  offerCodes = () => this.#all("/offer_codes", "offer_codes");
}
