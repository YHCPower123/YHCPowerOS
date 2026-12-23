/** The province last looked at, so that data pages open with data instead of an empty table. */
const key = 'yhc-admin-province';
type Region = Readonly<{ regionCode: string }>;

export function rememberProvince(code: string | undefined): void {
  try { if (code) localStorage.setItem(key, code); } catch { /* Storage is optional. */ }
}
export function openingProvince<T extends Region>(provinces: readonly T[]): T | undefined {
  let code: string | null = null;
  try { code = localStorage.getItem(key); } catch { /* Storage is optional. */ }
  return provinces.find(row => row.regionCode === code) ?? provinces[0];
}
