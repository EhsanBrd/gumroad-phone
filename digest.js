// What the phone page shows of a store, made from Gumroad's official API. Buyers' names and emails are dropped right here.
const DAY = 864e5;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const SHOWN_SALES = 40;

const dayKey = (time) => new Date(time).toISOString().slice(0, 10);
export const daysBefore = (key, count) => dayKey(Date.parse(key) - count * DAY);

/** How far the store's clock is from UTC in ms, or null. Gumroad doesn't tell it, but each sale carries both times. */
export function storeOffset(sales) {
  for (const { created_at, daystamp } of sales) {
    const [, day, month, year, hour, minute, half] = /^\s*(\d+) (\w{3}) (\d{4})\s+(\d+):(\d+) ([AP]M)/.exec(daystamp ?? "") ?? [];
    const at = Date.parse(created_at);
    if (!half || Number.isNaN(at) || !MONTHS.includes(month)) continue;
    const there = Date.UTC(year, MONTHS.indexOf(month), day, (hour % 12) + (half === "PM" ? 12 : 0), minute);
    return Math.round((there - at) / 9e5) * 9e5; // the text has no seconds
  }
  return null;
}

/** Reads a store. Days are the store's own, as in Gumroad's Analytics; amounts are US cents without refunds. */
export async function readStore(api, now = Date.now()) {
  const user = await api.user();
  const sales = await api.sales({}, () => false); // the first page: the newest
  const today = dayKey(now + (storeOffset(sales) ?? -new Date(now).getTimezoneOffset() * 6e4));
  const [days, best, payouts] = await Promise.all([
    api.summary(daysBefore(today, 59), today, "day"),
    api.summary(daysBefore(today, 29), today, "product"),
    api.payouts(),
  ]);
  const sold = new Map((days.breakdown ?? []).map((day) => [day.key, day]));
  const next = payouts.filter(({ id, status }) => !id && status !== "completed").at(-1);
  return {
    ...identity(user),
    read: now,
    days: Array.from({ length: 60 }, (_, i) => {
      const date = daysBefore(today, 59 - i);
      return { date, cents: sold.get(date)?.net_cents ?? 0, units: sold.get(date)?.units ?? 0 };
    }),
    best: (best.breakdown ?? []).filter(({ net_cents }) => net_cents > 0).map(({ label, net_cents, units }) => ({ name: label ?? "", cents: net_cents, units })).slice(0, 10),
    sales: sales.slice(0, SHOWN_SALES).map(({ id, product_name, price, country, created_at, refunded }) => ({ id, name: product_name, cents: price, country: country ?? "", time: Date.parse(created_at), refunded: !!refunded })),
    payout: next ? { amount: next.amount, currency: String(next.currency ?? "usd").toUpperCase(), date: next.created_at.slice(0, 10) } : null,
  };
}

/** Which store a key belongs to. */
export function identity({ id, name, url }) {
  const host = url ? new URL(url).host : id;
  return { host, name: name || host.replace(/\.gumroad\.com$/, "") };
}

const add = (days) => days.reduce((sum, { cents, units }) => ({ cents: sum.cents + cents, units: sum.units + units }), { cents: 0, units: 0 });

/** The days of all stores together; the last one is today everywhere. */
export const allDays = (stores) =>
  Array.from({ length: 60 }, (_, i) => ({ date: stores[0]?.days[i].date ?? "", ...add(stores.map(({ days }) => days[i])) }));

export const totals = (days) => ({
  today: days.at(-1), yesterday: days.at(-2),
  week: add(days.slice(-7)), weekBefore: add(days.slice(-14, -7)),
  month: add(days.slice(-30)), monthBefore: add(days.slice(-60, -30)),
});

/** Change in percent, or null when there is nothing to compare with. */
export const change = (now, before) => (before > 0 ? Math.round(((now - before) / before) * 100) : null);
