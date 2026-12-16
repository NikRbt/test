export async function api(path, options = {}) {
  const response = await fetch(path, {
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Anfrage fehlgeschlagen");
  return data;
}
export const money = value => new Intl.NumberFormat("de-DE", {
  maximumFractionDigits: 0
}).format(value) + " €";
export const compactMoney = value => {
  if (value >= 1e9) return (value / 1e9).toFixed(2).replace(".", ",") + " Mrd. €";
  if (value >= 1e6) return (value / 1e6).toFixed(2).replace(".", ",") + " Mio. €";
  return money(value);
};
