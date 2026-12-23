// This is a consumer representation, not the original source-input hash contract.
// Source provenance and the accepted five-band calculation remain backend-owned.
type JsonObject = Record<string, any>;
const object = (v: unknown): v is JsonObject => !!v && typeof v === 'object' && !Array.isArray(v);
const invalid = (): never => { throw Error('SPOT_COMPACT_INVALID'); };
const price = (v: unknown) => v === null || typeof v === 'string' && /^-?\d+\.\d{6}$/.test(v);
function canonical(v: any): any {
  return Array.isArray(v) ? v.map(canonical) : object(v)
    ? Object.fromEntries(Object.keys(v).sort().map(key => [key, canonical(v[key])])) : v;
}
export async function decodeSpotRecord(value: unknown): Promise<JsonObject> {
  if (!object(value) || !object(value.data) || !object(value.release)) return invalid();
  // Existing local/personal full records are not a cloud fallback.
  if (value.representation === undefined) {
    if (value.data.curve !== undefined) return invalid();
    return value;
  }
  if (value.representation !== 'SPOT_MONTH_COMPACT_V1' || !/^[a-f0-9]{64}$/.test(value.representationSha256)) return invalid();
  const {representationSha256, ...body} = value;
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
    new TextEncoder().encode(JSON.stringify(canonical(body))))), byte => byte.toString(16).padStart(2, '0')).join('');
  if (hash !== representationSha256) throw Error('SPOT_COMPACT_HASH_MISMATCH');
  const data = value.data, summary = data.summary;
  if (typeof data.nodeId !== 'string' || typeof data.regionObjectId !== 'string' ||
      !/^[A-Z]{2}$/.test(data.countryCode) || !/^\d{4}-(0[1-9]|1[0-2])$/.test(data.billingPeriod) ||
      data.energyUnit !== 'CNY/kWh' || !/^[a-f0-9]{64}$/.test(data.inputSha256) ||
      !object(summary) || summary.yearMonth !== data.billingPeriod || !Array.isArray(summary.bands) ||
      summary.bands.length !== 5 || !price(summary.minimumPriceCnyPerKwh) || !price(summary.maximumPriceCnyPerKwh) ||
      !Number.isInteger(summary.sourceHourCount) || summary.sourceHourCount < 0 ||
      !Number.isInteger(summary.missingHourCount) || summary.missingHourCount < 0 ||
      summary.bands.some((band: any, i: number) => !object(band) || band.band !== i + 1 ||
        !Number.isInteger(band.sourceHourCount) || band.sourceHourCount < 0 ||
        band.durationMinutes !== band.sourceHourCount * 60 || !price(band.averagePriceCnyPerKwh))) return invalid();
  if (data.curve === undefined) return value;
  const curve = data.curve;
  const [year, month] = data.billingPeriod.split('-').map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const slots = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]! * 24;
  if (!object(curve) || curve.start !== data.billingPeriod + '-01T00:00:00' || curve.stepMinutes !== 60 ||
      curve.slots !== slots || !Array.isArray(curve.prices) || !Array.isArray(curve.bands) ||
      curve.prices.length !== slots || curve.bands.length !== slots || data.hourly !== undefined) return invalid();
  const hourly = curve.prices.map((value: unknown, index: number) => {
    const band = curve.bands[index];
    if (!price(value) || (value === null ? band !== null : !Number.isInteger(band) || band < 1 || band > 5)) return invalid();
    const day = String(Math.floor(index / 24) + 1).padStart(2, '0');
    const hour = String(index % 24).padStart(2, '0');
    return {timestamp: data.billingPeriod + '-' + day + 'T' + hour + ':00:00',
      priceCnyPerKwh: value, band, durationMinutes: 60};
  });
  return {...value, data: {...data, hourly}};
}
