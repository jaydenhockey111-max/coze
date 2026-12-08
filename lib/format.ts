const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});

const usdWithCents = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export const money = (n: number) =>
  Math.round(n * 100) % 100 === 0 ? usd.format(n) : usdWithCents.format(n);

/** Fixed-width price for receipts: "$1,245.00". */
export const receiptMoney = (n: number) =>
  usdWithCents.format(n);
