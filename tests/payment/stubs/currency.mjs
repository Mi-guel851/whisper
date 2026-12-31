/** Double for @/lib/currency: a fixed FX feed so amount validation is
    deterministic (no live API in the test, and the test knows exactly
    which NGN rate the rules were checked against). */
export const getLiveRatesPerUsd = async () => ({
  rates: { NGN: 1600 },
  source: "fixed",
  fetchedAt: Date.now(),
});

/** Country -> price-list mapping, mirroring lib/currency.ts for the codes
    tests use: Africa + India price in NGN, everywhere else USD, and a
    missing country defaults to USD exactly like getCountryInfo(null). */
const NGN_REGION = new Set(["NG","GH","KE","ZA","EG","ET","TZ","UG","RW","CM","SN","CI","MA","DZ","TN","ZM","ZW","BW","NA","MZ","AO","CD","CG","GA","ML","BF","NE","BJ","TG","GN","SL","LR","GM","MW","MU","SD","SS","SO","ER","DJ","LY","TD","CF","GQ","CV","GW","KM","SZ","LS","MG","SC","BI","EH","ST","IN"]);
export function getCountryInfo(countryCode) {
  const code = typeof countryCode === "string" ? countryCode.toUpperCase() : null;
  return { name: code ?? "United States", currency: code === "NG" ? "NGN" : "USD", symbol: "$", ngnRegion: code ? NGN_REGION.has(code) : false };
}
