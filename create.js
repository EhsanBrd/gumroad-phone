// Makes new products and bundles. They stay drafts until the user publishes them.
import { slim } from "./changes.js";
import { Problem, agree, api, chooseShop, current, describe, facts, h, named, notNow, openPage, openView, prepare, readPage, sheet, state, tell } from "./core.js";
import { LICENSES, bundlePrice, bundleText, buyersPage, commonest, isNameTaken, outside, readPrice, readTags, readVersions, textHtml, versionFor, versionLines } from "./making.js";
import { collage, toJpeg, uploadPicture } from "./pictures.js";
import { PROBLEMS, currencySymbol, formatMoney, isTooLow, priceText } from "./prices.js";
import { WHY, addToList, categoryOptions, productsOf, resetList, run, stopPicking } from "./products.js";
import { t } from "./words.js";

const MOST_PHOTOS = 15;
const LEAST_SIDE = 600; // Gumroad takes no smaller thumbnail
const PHOTOS = "image/jpeg,image/png,image/webp,image/gif"; // from an iPhone these come as JPEG

// What was typed and not made yet, so a form that was closed by accident can be opened again. Only in memory.
const typed = new Map();
const typedFor = (key) => typed.get(key) ?? typed.set(key, {}).get(key);

// ---------- photos ----------

/** A photo as it goes to Gumroad. It is drawn anew, because phones write into a photo where it was taken. */
async function photo(file, square = false) {
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) throw new Problem(t("عکس «{name}» خوانده نشد.", { name: file.name }));
  try {
    if (square && Math.min(bitmap.width, bitmap.height) < LEAST_SIDE) throw new Problem(t("برای Thumbnail، عکس باید دست‌کم {n} در {n} پیکسل باشد.", { n: LEAST_SIDE }));
    return file.type === "image/gif" && !square ? file : await toJpeg(bitmap, { square, most: square ? 1200 : 2000 });
  } finally {
    bitmap.close(); // a phone has little room for several big photos
  }
}
async function upload(server, blob, name) {
  const id = await uploadPicture(server, blob, name);
  if (!id) throw new Problem(t("عکس به Gumroad نرسید."));
  return id;
}
/** Adds one cover. picture(): the image. made: { id, covers: how many the product has }. Tried again, it first looks whether the cover is there already. */
function coverStep(made, name, picture) {
  let asked = false;
  return {
    name,
    go: async (server) => {
      const there = asked ? (await server.product(made.id)).covers?.length ?? 0 : 0;
      if (there > made.covers) {
        made.covers = there;
        return;
      }
      const id = await upload(server, await picture(), "cover");
      asked = true;
      made.covers = (await server.addCover(made.id, id)).length;
    },
  };
}
/** The steps that put photos on a product. made.id is known once its first step is done. */
const photoSteps = (made, files, thumbnail) => [
  ...files.map((file, index) => coverStep(made, t("کاور {n}", { n: index + 1 }), () => photo(file))),
  ...(thumbnail && files.length ? [{ name: "Thumbnail", go: async (server) => { await server.setThumbnail(made.id, await upload(server, await photo(files[0], true), "thumbnail")); } }] : []),
];
function readPhotos(files) {
  const list = [...files];
  if (list.length > MOST_PHOTOS) throw new Problem(t("حداکثر {n} عکس انتخاب کنید.", { n: MOST_PHOTOS }));
  return list;
}
const photoField = (props = {}) => ({ id: "photos", type: "files", accept: PHOTOS, label: t("عکس‌ها"), ...props });

// ---------- making ----------

/**
 * Goes through the steps that are left, and then shows the product. As long as the page stays open, a step that fails can be tried again;
 * each of them first looks whether it was done although its answer got lost.
 * making: { store, title, made, steps, success, back }. back: opens the form again when Gumroad didn't take the product at all.
 */
async function build(making) {
  const { store, title, made, steps, success, back } = making;
  const server = api(store.host);
  await run(title, steps.filter(({ done }) => !done), async (step) => {
    await step.go(server);
    step.done = true;
    return "";
  }, (error) => (["offline", "format"].includes(error.code) ? t("جواب Gumroad نرسید. «ادامه» اول نگاه می‌کند چه چیزی انجام شده و بعد بقیه را انجام می‌دهد.") : describe(error)));
  const left = steps.some(({ done }) => !done);
  if (left) state.result.again = () => {
    // Another store may be shown by now.
    if (current()?.host !== store.host) {
      chooseShop(store.host);
      resetList();
      openView("products");
    }
    return made.id || made.asked ? build(making) : back();
  };
  else state.result = null;
  if (!made.id) return tell("");
  if (state.page?.name === "product" && state.page.id === made.id) await readPage();
  else {
    openView("products");
    await openPage("product", made.id);
  }
  tell(left ? "" : success);
}

/** The first step: the product itself. When an earlier answer got lost, it looks first whether the product is there already. */
const draftStep = (store, made, request) => {
  const before = new Set(state.products[store.host].list.map(({ id }) => id));
  return {
    name: request.name, needed: true,
    go: async (server) => {
      let product = made.asked && (await server.products(() => false)).find(({ id, name, published, deleted }) => name === request.name && !published && !deleted && !before.has(id));
      if (!product) {
        made.asked = true;
        try {
          product = await server.createProduct({ ...request, draft: true });
        } catch (error) {
          made.asked = ["offline", "format"].includes(error.code);
          throw error;
        }
      }
      made.id = product.id;
      typed.delete(made.key);
      addToList(store.host, slim(product));
    },
  };
};

const STAYS = "پیش‌نویس می‌ماند و تا خودتان منتشرش نکنید کسی آن را نمی‌بیند.";
const categoryField = (options, value) => ({ id: "taxonomy_id", type: "select", label: t("دسته‌بندی"), value, options: [["", t("بدون دسته‌بندی")], ...options] });
function readName(name, products) {
  if (!name.trim()) throw new Problem(t("نام محصول خالی است."));
  if (isNameTaken(products, name)) throw new Problem(t("محصولی با همین نام دارید."));
  return name.trim();
}
function tagsOrProblem(text) {
  const tags = readTags(text);
  if (!tags) throw new Problem(t("حداکثر ۱۰ تگ، هر کدام ۲ تا ۲۰ حرف."));
  return tags;
}

/** A sheet for a new product. model: a product, as the API shows it, that the new one is to be like. */
export async function newProduct(model = null) {
  if (notNow()) return;
  const store = current();
  const base = await prepare(async () => {
    const [options, products] = [await categoryOptions(store.host), await productsOf(store.host)];
    const currency = model?.currency ?? commonest(products, "currency") ?? (await api(store.host).user()).currency_type ?? "usd";
    return { options, products, currency: currency.toLowerCase(), groups: model?.variants?.length ? await api(store.host).versions(model.id) : [] };
  });
  if (!base) return;
  const { options, products, currency, groups } = base;
  const like = model && slim(model);
  const key = `${store.host} ${model?.id ?? ""}`;
  const symbol = currencySymbol(currency);
  /** What the values cost: { cents, versions }, or null. */
  const pricesOf = ({ price, versions }) => {
    if (!versions.trim()) {
      const cents = readPrice(price, currency);
      return cents === null ? null : { cents, versions: [] };
    }
    const list = readVersions(versions, currency);
    return list && { cents: Math.min(...list.map(({ cents }) => cents)), versions: list };
  };
  const priceLine = ({ cents, versions }) => (versions.length ? versions.map((version) => `${version.name} ${formatMoney(version.cents, currency)}`).join(" · ") : formatMoney(cents, currency));
  const plan = await sheet({
    title: model ? t("محصول تازه مثل این") : t("محصول تازه"),
    body: h("p", { class: "small muted" }, model ? [t("از روی:"), " ", h("bdi", {}, model.name)] : t("نسخه، تگ و توضیح محصول‌های دیگرتان را هم می‌شود کپی کرد: صفحهٔ آن محصول را باز کنید و «محصول تازه مثل این» را بزنید.")),
    memo: typedFor(key),
    fields: [
      { id: "name", label: t("نام"), value: model?.name ?? "", max: 255 },
      { id: "versions", type: "area", rows: 3, label: t("نسخه‌ها و قیمت ({symbol})", { symbol }), value: like ? versionLines(like) : "", hint: t("هر خط یک نسخه با قیمتش، مثل «Commercial 50». خالی یعنی بدون نسخه.") },
      { id: "price", label: t("قیمت ({symbol})", { symbol }), mode: "decimal", value: like && !like.versions.length ? priceText(like.base, currency) : "", hint: t("۰ یعنی رایگان"), when: ({ versions }) => !versions.trim() },
      ...(model?.description ? [{ id: "same", type: "check", label: t("همان توضیح، با نام تازه"), value: true }] : []),
      { id: "about", type: "area", label: t("توضیح صفحهٔ محصول"), when: ({ same }) => !same },
      { id: "tags", label: t("تگ‌ها"), value: (model?.tags ?? []).join(", "), hint: t("با ویرگول جدا کنید؛ حداکثر ۱۰ تگ") },
      categoryField(options, String(model?.taxonomy_id ?? commonest(products, "category") ?? "")),
      photoField({ hint: t("کاورهای محصول؛ اولی Thumbnail هم می‌شود.") }),
      { id: "content", type: "area", rows: 3, label: t("متن یا لینکی که خریدار بعد از خرید می‌بیند"), hint: t("خود فایل را بعد از ساخت، در صفحهٔ Gumroad اضافه می‌کنید.") },
      { id: "adult", type: "check", label: t("محتوای بزرگسال (Mature)") },
    ],
    action: t("ادامه"),
    preview: (values) => {
      const prices = pricesOf(values);
      return prices?.versions.length ? h("p", { class: "small" }, h("bdi", { dir: "ltr" }, priceLine(prices))) : null;
    },
    run: async (values) => {
      const name = readName(values.name, products);
      const prices = pricesOf(values);
      if (!prices) throw new Problem(values.versions.trim() ? t("نسخه‌ها خوانده نشد. هر خط یک نام و یک قیمت بنویسید، مثل Commercial 50؛ نام‌ها هم یکی نباشند.") : t("قیمت را مثل 7.99 بنویسید."));
      if (isTooLow(currency, [prices.cents, ...prices.versions.map(({ cents }) => cents)])) throw new Problem(t(PROBLEMS.minimum));
      const tags = tagsOrProblem(values.tags);
      const photos = readPhotos(values.photos);
      const sure = await agree({
        title: t("این محصول در {store} ساخته شود؟", { store: store.name }),
        body: [facts([[t("نام"), name], [t("قیمت"), priceLine(prices)], [t("تگ‌ها"), tags.join(", ")], [t("عکس‌ها"), photos.length && String(photos.length)]]), h("p", { class: "small muted" }, t(STAYS))],
        action: t("بساز"),
      });
      return sure ? { ...values, name, prices, tags, photos } : false;
    },
  });
  if (!plan) return;

  const made = { id: "", asked: false, covers: 0, key };
  const { prices } = plan;
  const step = (name, go) => ({ name, go });
  const old = groups[0];
  const content = {
    // With versions, files that are added later are for all of them.
    ...(prices.versions.length ? { has_same_rich_content_for_all_variants: true } : {}),
    ...(plan.content.trim() ? { rich_content: buyersPage(plan.content) } : {}),
    ...(plan.adult ? { is_adult: true } : {}),
  };
  let group = null;
  await build({
    store, made, title: t("ساخت «{name}»", { name: plan.name }), success: t("پیش‌نویس ساخته شد. فایلش را در Gumroad اضافه کنید و بعد منتشرش کنید."), back: () => newProduct(model),
    steps: [
      draftStep(store, made, {
        name: plan.name, native_type: "digital", price: prices.cents, price_currency_type: currency, tags: plan.tags,
        description: plan.same ? model.description.replaceAll(model.name, () => plan.name) : textHtml(plan.about),
        ...(plan.taxonomy_id ? { taxonomy_id: plan.taxonomy_id } : {}), ...(model?.custom_summary ? { custom_summary: model.custom_summary } : {}),
      }),
      ...prices.versions.map(({ name, cents }) => step(name, async (server) => {
        const own = group ?? (await server.versions(made.id))[0] ?? { ...(await server.createVersions(made.id, old?.title || "Version")), versions: [] };
        group = null; // read again after a failure: a version whose answer got lost is there already
        if (!own.versions.some((version) => version.name === name)) {
          const twin = old?.versions.find((version) => version.name === name);
          await server.createVersion(made.id, own.id, { name, price_difference_cents: cents - prices.cents, ...(twin?.description ? { description: twin.description } : {}), ...(twin?.max_purchase_count ? { max_purchase_count: twin.max_purchase_count } : {}) });
        }
        group = own;
      })),
      ...(Object.keys(content).length ? [step(t("متن خریدار"), async (server) => { await server.updateProduct(made.id, content); })] : []),
      ...photoSteps(made, plan.photos, true),
    ],
  });
}

/** A sheet for a bundle of the chosen products. */
export async function newBundle(chosen) {
  if (notNow()) return;
  const store = current();
  const inside = chosen.filter((product) => !outside(product));
  const drafts = inside.filter(({ published }) => !published).length;
  const reasons = Map.groupBy(chosen.filter(outside), outside);
  const left = [...reasons].map(([why, some]) => h("p", { class: "small muted" }, t("{n} محصول رد می‌شود: {why}", { n: some.length, why: t(why === "bundle" ? "باندل داخل باندل نمی‌رود" : WHY[why]) })));
  const tooFew = () => tell(t("برای باندل دست‌کم دو محصول انتخاب کنید که خودشان باندل یا اشتراک نباشند."), true);
  if (inside.length < 2) return tooFew();
  if (new Set(inside.map(({ currency }) => currency)).size > 1) return tell(t("محصول‌های یک باندل باید واحد پول یکسان داشته باشند."), true);
  const base = await prepare(async () => {
    const options = await categoryOptions(store.host);
    // A list that an older version of this page has kept doesn't know the pictures yet.
    const products = await productsOf(store.host, inside.some(({ thumb }) => thumb === undefined));
    return { options, products, inside: inside.map(({ id }) => products.find((product) => product.id === id)).filter(Boolean) };
  });
  if (!base) return;
  if (base.inside.length < 2) return tooFew();
  const { options, products } = base;
  const { currency } = base.inside[0];
  const symbol = currencySymbol(currency);
  const membersFor = ({ license }) => base.inside.map((product) => ({ id: product.id, name: product.name, thumb: product.thumb, version: versionFor(product, license) }));
  const separateOf = (members) => members.reduce((sum, { version }) => sum + version.cents, 0);
  const less = (cents, separate) => Math.round((1 - cents / separate) * 100);
  const key = `${store.host} bundle ${base.inside.map(({ id }) => id).sort().join()}`;
  const plan = await sheet({
    title: t("باندل تازه با {n} محصول", { n: base.inside.length }),
    body: [...left, drafts > 0 && h("p", { class: "small bad" }, t("{n} محصول هنوز منتشر نشده است؛ خریدار باندل آن را هم می‌گیرد.", { n: drafts }))],
    memo: typedFor(key),
    fields: [
      { id: "name", label: t("نام باندل"), max: 255 },
      ...(base.inside.some(({ versions }) => versions.length) ? [{ id: "license", type: "select", label: t("کدام نسخهٔ هر محصول؟"), value: "cheapest", options: LICENSES.map(([id, text]) => [id, t(text)]) }] : []),
      { id: "kind", type: "select", label: t("قیمت باندل"), value: "percent", options: [["percent", t("درصدی ارزان‌تر از خرید جداگانه")], ["set", t("قیمت ثابت")]] },
      { id: "percent", label: t("چند درصد ارزان‌تر"), mode: "decimal", value: "40", when: ({ kind }) => kind === "percent" },
      { id: "amount", label: t("قیمت ({symbol})", { symbol }), mode: "decimal", when: ({ kind }) => kind === "set" },
      { id: "about", type: "area", rows: 3, label: t("توضیح (اختیاری)"), hint: t("فهرست محصول‌ها به انگلیسی خودش زیر آن می‌آید.") },
      { id: "tags", label: t("تگ‌ها"), hint: t("با ویرگول جدا کنید؛ حداکثر ۱۰ تگ") },
      categoryField(options, commonest(base.inside, "category") ?? ""),
      { id: "pictures", type: "check", label: t("کاور و Thumbnail از عکس محصول‌ها ساخته شود"), value: true },
      photoField({ label: t("عکس‌های خودم"), when: ({ pictures }) => !pictures }),
      { id: "adult", type: "check", label: t("محتوای بزرگسال (Mature)") },
    ],
    action: t("ادامه"),
    preview: (values) => {
      const separate = separateOf(membersFor(values));
      const cents = bundlePrice(separate, values, currency);
      return [
        h("p", { class: "small" }, t("خرید جداگانه: {price}", { price: `\u2068${formatMoney(separate, currency)}\u2069` })),
        cents && cents < separate && h("p", { class: "strong", id: "bundle-price" }, t("قیمت باندل: {price} ({n}٪ ارزان‌تر)", { price: `\u2068${formatMoney(cents, currency)}\u2069`, n: less(cents, separate) })),
      ];
    },
    run: async (values) => {
      const name = readName(values.name, products);
      const members = membersFor(values);
      const separate = separateOf(members);
      const cents = bundlePrice(separate, values, currency);
      if (!cents) throw new Problem(values.kind === "set" ? t("قیمت را مثل 7.99 بنویسید.") : t("درصد را درست بنویسید؛ حداکثر {n}.", { n: 95 }));
      if (isTooLow(currency, [cents])) throw new Problem(t(PROBLEMS.minimum));
      if (cents >= separate) throw new Problem(t("قیمت باندل از خرید جداگانه کمتر نیست."));
      const tags = tagsOrProblem(values.tags);
      const photos = values.pictures ? [] : readPhotos(values.photos);
      const same = products.find(({ members: own }) => own && [...own].sort().join() === members.map(({ id }) => id).sort().join());
      const sure = await agree({
        title: t("این باندل در {store} ساخته شود؟", { store: store.name }),
        body: [
          same && h("p", { class: "bad" }, t("باندلی با همین محصول‌ها دارید:"), " ", h("bdi", {}, same.name)),
          facts([[t("نام"), name], [t("قیمت"), t("{price} به‌جای {separate}", { price: `\u2068${formatMoney(cents, currency)}\u2069`, separate: `\u2068${formatMoney(separate, currency)}\u2069` })]]),
          h("div", { class: "scroll" }, members.map((member) => h("div", { class: "line" }, named(member.name), h("bdi", { class: "small muted", dir: "ltr" }, [member.version.name, formatMoney(member.version.cents, currency)].filter(Boolean).join(" · "))))),
          h("p", { class: "small muted" }, t(STAYS)),
        ],
        action: t("بساز"),
      });
      return sure ? { ...values, name, members, cents, tags, photos } : false;
    },
  });
  if (!plan) return;

  stopPicking();
  const made = { id: "", asked: false, covers: 0, key };
  const { members } = plan;
  let pictures = null;
  const picture = async (what) => {
    pictures ??= await collage(members.map(({ thumb }) => thumb), plan.name.split("|")[0].trim(), `${members.length} PACKS`);
    if (!pictures) throw new Problem(t("محصول‌ها عکس کافی ندارند؛ با «افزودن عکس» خودتان بگذارید."));
    return pictures[what];
  };
  await build({
    store, made, title: t("ساخت «{name}»", { name: plan.name }), success: t("باندل ساخته شد و هنوز پیش‌نویس است. نگاهش کنید و «انتشار» را بزنید."), back: () => newBundle(chosen),
    steps: [
      draftStep(store, made, {
        name: plan.name, native_type: "bundle", price: plan.cents, price_currency_type: currency, tags: plan.tags, description: bundleText(members, plan.about),
        ...(plan.taxonomy_id ? { taxonomy_id: plan.taxonomy_id } : {}),
      }),
      {
        name: t("گذاشتن محصول‌ها در باندل"), needed: true,
        go: async (server) => {
          for (const member of members) {
            if (!member.version.name || member.variant) continue;
            const versions = (await server.versions(member.id)).flatMap((group) => group.versions);
            member.variant = versions.find(({ name }) => name === member.version.name)?.id;
            if (!member.variant) throw new Problem(t("نسخهٔ «{version}» در «{name}» پیدا نشد. فهرست محصول‌ها را تازه کنید.", { version: member.version.name, name: member.name }));
          }
          const bundle = await server.setBundle(made.id, members.map(({ id, variant }) => ({ product_id: id, ...(variant ? { variant_id: variant } : {}) })));
          addToList(store.host, slim(bundle));
        },
      },
      ...(plan.adult ? [{ name: t("محتوای بزرگسال (Mature)"), go: async (server) => { await server.updateProduct(made.id, { is_adult: true }); } }] : []),
      ...(plan.pictures ? [coverStep(made, t("کاور {n}", { n: 1 }), () => picture("cover")), { name: "Thumbnail", go: async (server) => { await server.setThumbnail(made.id, await upload(server, await picture("thumbnail"), "thumbnail")); } }] : photoSteps(made, plan.photos, true)),
    ],
  });
}

/** A sheet that adds photos to a product that is there already. */
export async function addPhotos(product) {
  if (notNow()) return;
  const store = current();
  const plan = await sheet({
    title: t("افزودن عکس"),
    body: [named(product.name), h("p", { class: "small muted" }, t("به کاورهای این محصول در {store} اضافه می‌شوند.", { store: store.name }))],
    fields: [photoField(), { id: "thumbnail", type: "check", label: t("اولین عکس، Thumbnail هم بشود"), value: !product.thumbnail_url }],
    action: t("اضافه کن"),
    run: ({ photos, thumbnail }) => {
      const files = readPhotos(photos);
      if (!files.length) throw new Problem(t("اول عکس انتخاب کنید."));
      return { files, thumbnail };
    },
  });
  if (!plan) return;
  const made = { id: product.id, covers: product.covers?.length ?? 0 };
  await build({ store, made, title: t("افزودن عکس"), success: t("عکس‌ها اضافه شد."), steps: photoSteps(made, plan.files, plan.thumbnail) });
}
