// The Persian text is the key.
const EN = {
  "فروش من": "My sales", "تازه کردن": "Refresh", "در حال خواندن…": "Reading…", "خوانده شد: {when}": "Read {when}", "همین حالا": "just now",
  "امروز": "Today", "دیروز": "Yesterday", "{n} فروش": "{n} sales", "۷ روز": "7 days", "۳۰ روز": "30 days",
  "خلاصه": "Overview", "فروش‌ها": "Sales", "محصول‌ها": "Products", "تنظیمات": "Settings",
  "فروش ۳۰ روز اخیر": "Last 30 days", "همهٔ روزها": "All days", "روز": "Day", "درآمد": "Income", "تعداد": "Sales",
  "فروشگاه‌ها": "Stores", "پرداخت بعدی: {amount} در {date}": "Next payout: {amount} on {date}", "پرفروش‌های ۳۰ روز": "Best sellers, 30 days", "در ۳۰ روز اخیر فروشی نبوده.": "No sales in the last 30 days.",
  "رایگان": "Free", "برگشت خورده": "Refunded", "تازه": "New", "هنوز فروشی نیست.": "No sales yet.", "آخرین فروش‌ها": "Latest sales",
  "انتخاب فروشگاه": "Choose a store", "خواندن محصول‌ها": "Read products", "جست‌وجو": "Search", "منتشر": "Published", "منتشر نشده": "Not published", "{n} محصول": "{n} products", "چیزی پیدا نشد.": "Nothing found.", "باز کردن": "Open",
  "یک فروشگاه اضافه کنید": "Add a store", "در همین گوشی وارد حساب Gumroad شوید و این صفحه را باز کنید:": "Log in to Gumroad on this phone and open this page:",
  "پایین صفحه، در بخش Applications، یک برنامه با نام دلخواه و آدرس http://127.0.0.1 بسازید (Create application).": "At the bottom, under Applications, create an application with any name and the address http://127.0.0.1 (Create application).",
  "گزینهٔ Read only را انتخاب کنید و Generate access token را بزنید.": "Choose Read only and press Generate access token.", "کلید را کپی کنید و اینجا بگذارید.": "Copy the token and paste it here.",
  "کلید (Access token)": "Access token", "افزودن": "Add", "افزودن فروشگاه دیگر": "Add another store",
  "کلید فقط روی همین گوشی می‌ماند و فقط به خود Gumroad فرستاده می‌شود. با کلید Read only نمی‌شود محصول یا قیمتی را عوض کرد، ولی فروش‌ها و خریدارها دیده می‌شوند؛ آن را به کسی ندهید.": "The token stays on this phone and is sent only to Gumroad itself. A Read only token can't change products or prices, but it can see your sales and buyers, so don't share it.",
  "حذف": "Remove", "«{name}» از این گوشی حذف شود؟ در Gumroad چیزی عوض نمی‌شود.": "Remove “{name}” from this phone? Nothing changes on Gumroad.", "«{name}» اضافه شد.": "Added “{name}”.",
  "گوشی گم شد؟ همان Application را در Gumroad پاک کنید تا کلید از کار بیفتد.": "Lost your phone? Delete that application on Gumroad and the token stops working.",
  "برای داشتن آیکن روی صفحهٔ گوشی: در منوی مرورگر «Add to Home screen» را بزنید.": "To get an icon on your phone: choose “Add to Home screen” in the browser's menu.",
  "برای تغییر دادن فروشگاه یا اعلان هر فروش، برنامهٔ رسمی Gumroad را هم نصب کنید.": "To change your store or be notified of each sale, install Gumroad's own app too.",
  "Gumroad این کلید را قبول نکرد. کلید تازه‌ای بسازید.": "Gumroad didn't accept this token. Make a new one.", "این کلید اجازهٔ دیدن فروش را ندارد. در Gumroad گزینهٔ Read only را انتخاب کنید.": "This token may not see sales. Choose Read only on Gumroad.",
  "Gumroad موقتاً درخواست‌ها را محدود کرده است. چند دقیقه بعد دوباره امتحان کنید.": "Gumroad is limiting requests for now. Try again in a few minutes.", "به Gumroad وصل نشد. اینترنت را بررسی کنید.": "Couldn't reach Gumroad. Check your internet connection.",
  "جواب Gumroad قابل خواندن نبود.": "Gumroad's answer couldn't be read.", "Gumroad جواب داد: {text}": "Gumroad says: {text}",
};

let language = "fa";
export const setLanguage = (code) => {
  language = code === "en" ? "en" : "fa";
  document.documentElement.lang = language;
  document.documentElement.dir = language === "en" ? "ltr" : "rtl";
};
export const isEnglish = () => language === "en";
export const t = (text, values = {}) => (language === "en" ? EN[text] ?? text : text).replace(/\{(\w+)\}/g, (all, key) => values[key] ?? all);

const locale = () => (language === "en" ? "en-GB" : "fa-IR-u-ca-gregory-nu-latn");
export const dateText = (key, options = { day: "numeric", month: "long" }) => new Date(key).toLocaleDateString(locale(), { ...options, timeZone: "UTC" });
export function agoText(time, now = Date.now()) {
  const minutes = Math.round((now - time) / 6e4);
  if (minutes < 1) return t("همین حالا");
  const [value, unit] = minutes < 60 ? [minutes, "minute"] : minutes < 1440 ? [Math.round(minutes / 60), "hour"] : [Math.round(minutes / 1440), "day"];
  return new Intl.RelativeTimeFormat(language === "en" ? "en" : "fa-u-nu-latn", { numeric: "always" }).format(-value, unit);
}
