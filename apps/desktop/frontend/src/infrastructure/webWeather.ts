import seats from '../../../shared/government-seat-coordinates.v1.json';
import type { WeatherDistribution, WeatherMonth, WeatherResourceReference } from '../application/weatherResourceWorkflow';

// What weather_resource.rs, weather_coordinates.rs and bind_published_geometry
// (formal_runtime.rs) do for the desktop, on files the browser reads itself.

type Data = Record<string, any>;
export interface WeatherReads {
  json(path: string, refresh?: boolean): Promise<unknown>;
  bytes(path: string): Promise<ArrayBuffer>;
}
interface Envelope { metadata: Data; canonicalMetadataJson: string; artifactByteLength: number }
interface Resource { envelope: Envelope; reference: WeatherResourceReference }
interface Annual { values: Record<string, (number | null)[]>; coverage: Record<string, [number, number, number, number][]>; units: Record<string, string> }

const fields = ['ghi_w_m2', 'dhi_w_m2', 'dni_w_m2', 'temp_c', 'wind_10m_m_s', 'rh_pct', 'pressure_kpa'];
const sourceYear = 2024;
const sorted = (value: unknown): unknown => Array.isArray(value) ? value.map(sorted)
  : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : 1).map(([key, item]) => [key, sorted(item)])) : value;
async function sha256(data: string | ArrayBuffer) {
  const digest = await crypto.subtle.digest('SHA-256', typeof data === 'string' ? new TextEncoder().encode(data) : data);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
const unzip = (data: ArrayBuffer) =>
  new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))).json();

function seatOf(metadata: Data) {
  return seats.records.find(row => row.countryCode === metadata.countryCode
    && row.regionObjectId === metadata.regionObjectId && row.regionLevel === metadata.level) ?? null;
}
async function coordinates(metadata: Data) {
  if (metadata.coordinates) {
    const [latitudeDeg, longitudeDeg] = metadata.coordinates as [number, number];
    return { kind: 'RESOURCE' as const, latitudeDeg, longitudeDeg, coordinateSource: metadata.coordinateSource as string, coordinateVersion: metadata.resourceVersion as string };
  }
  const seat = seatOf(metadata);
  if (!seat) return null;
  const [latitudeDeg, longitudeDeg] = seat.coordinates as [number, number];
  return { kind: 'GOVERNMENT_SEAT' as const, latitudeDeg, longitudeDeg, coordinateSource: seat.coordinateSource,
    coordinateVersion: await sha256(JSON.stringify(sorted(seat))), governmentSeat: seat as Data };
}
function hours(year: number, month: number): [number, number] {
  const days = (count: number) => (Date.UTC(year, count, 1) - Date.UTC(year, 0, 1)) / 3_600_000;
  return [days(month - 1), days(month)];
}

export function createWebWeather(reads: WeatherReads) {
  const resources = new Map<string, Promise<Resource>>();
  const annuals = new Map<string, Promise<Annual>>();
  const once = <T>(entries: Map<string, Promise<T>>, key: string, work: () => Promise<T>) => {
    let entry = entries.get(key);
    if (!entry) {
      entries.set(key, entry = work());
      entry.catch(() => { if (entries.get(key) === entry) entries.delete(key); });
    }
    return entry;
  };
  const query = (country: string, region: string, year: number, version: string) =>
    String(new URLSearchParams({ countryCode: country, regionObjectId: region, year: String(year), resourceVersion: version }));
  const resource = (country: string, region: string, year: number, version: string) =>
    once(resources, query(country, region, year, version), async () => {
      const envelope = await reads.json(`/api/v2/catalog/weather-resources/metadata?${query(country, region, year, version)}`) as Envelope;
      const row = envelope.metadata;
      if (row.countryCode !== country || row.regionObjectId !== region || row.year !== year || row.resourceVersion !== version) throw Error('WEATHER_METADATA_SCOPE_MISMATCH');
      if (await sha256(envelope.canonicalMetadataJson) !== version) throw Error('WEATHER_METADATA_HASH_MISMATCH');
      const { resourceVersion: _version, ...body } = row;
      if (JSON.stringify(sorted(JSON.parse(envelope.canonicalMetadataJson))) !== JSON.stringify(sorted(body))) throw Error('WEATHER_METADATA_IDENTITY_MISMATCH');
      return { envelope, reference: { countryCode: country, regionObjectId: region, sourceYear: year, resourceVersion: version, artifactSha256: row.artifactSha256 } };
    });
  const annual = (found: Resource) => once(annuals, found.reference.resourceVersion, async () => {
    const { reference, envelope } = found;
    const bytes = await reads.bytes(`/api/v2/catalog/weather-resources/annual?${query(reference.countryCode, reference.regionObjectId, reference.sourceYear, reference.resourceVersion)}`);
    if (bytes.byteLength !== envelope.artifactByteLength || await sha256(bytes) !== reference.artifactSha256) throw Error('WEATHER_HASH_MISMATCH');
    return await unzip(bytes) as Annual;
  });

  async function month(found: Resource, series: Annual, number: number, field: string): Promise<WeatherMonth> {
    const { envelope: { metadata }, reference } = found, year = reference.sourceYear;
    const [start, end] = hours(year, number);
    const values = series.values[field]!.slice(start, end), coverage: unknown[] = [];
    let offset = 0;
    for (const [count, ...run] of series.coverage[field]!) {
      const until = offset + count;
      for (let hour = Math.max(offset, start); hour < Math.min(until, end); hour++) coverage.push(run);
      offset = until;
    }
    const valid = values.filter(value => value !== null);
    const position = await coordinates(metadata), seat = seatOf(metadata);
    return {
      year, month: number, field, unit: series.units[field], values, coverage, resource: metadata, reference, cached: true,
      summary: { validHours: valid.length, expectedHours: values.length,
        min: valid.length ? valid.reduce((a, b) => Math.min(a, b)) : null, max: valid.length ? valid.reduce((a, b) => Math.max(a, b)) : null },
      annualSummary: metadata.summary[field],
      ...(position ? { coordinateReference: { ...position, sequenceReference: reference } } : { coordinateIssue: 'WEATHER_GOVERNMENT_SEAT_COORDINATES_UNAVAILABLE' }),
      ...(seat ? { governmentSeat: seat } : {}),
    } as unknown as WeatherMonth;
  }

  /** Adds the signed metadata that the published PV geometry is checked against. */
  async function bindGeometry(payload: Data): Promise<Data> {
    if (!['1.4.0', '1.5.0'].includes(payload.contractVersion)) return payload;
    const bad = () => Error('PV_FORMAL_GEOMETRY_REFERENCE_INVALID');
    const calibrated = payload.contractVersion === '1.5.0', { radiation, projection } = payload, r = radiation.reference as WeatherResourceReference;
    if (calibrated && radiation.metadataCanonicalJson !== undefined || payload.context.countryCode !== r.countryCode) throw bad();
    const { envelope: { metadata, canonicalMetadataJson }, reference } = await resource(r.countryCode, r.regionObjectId, r.sourceYear, r.resourceVersion);
    const position = await coordinates(metadata);
    if (reference.artifactSha256 !== r.artifactSha256 || !position
      || Number(radiation.latitudeDeg) !== position.latitudeDeg || Number(radiation.longitudeDeg) !== position.longitudeDeg) throw bad();
    const parent = ['PROVINCE', 'CITY'].includes(metadata.level), geometry = projection?.geometryReference as Data | null | undefined, tilt = metadata.pvReferenceTilt as Data | undefined;
    if (!geometry) {
      if (parent && tilt?.status === 'AVAILABLE') throw bad();
    } else if (tilt?.status !== 'AVAILABLE' || tilt.referenceYear !== r.sourceYear || tilt.methodVersion !== 'SOUTH_CONTINUOUS_ISOTROPIC_REFERENCE_V1'
      || ([['tiltDeg', 'tiltDeg'], ['azimuthDeg', 'azimuthDeg'], ['groundAlbedoRatio', 'albedo'], ['referenceYear', 'referenceYear'],
        ['sourceArtifactSha256', 'sourceArtifactSha256'], ['methodVersion', 'methodVersion']] as const).some(([own, source]) => geometry[own] !== tilt[source])
      || !parent && (metadata.level !== 'COUNTY' || geometry.sourceArtifactSha256 !== r.artifactSha256)) throw bad();
    return { ...payload,
      radiation: calibrated ? { ...radiation, metadataCanonicalJson: canonicalMetadataJson } : radiation,
      projection: parent && geometry ? { ...projection, geometryReference: { ...geometry, metadataCanonicalJson: canonicalMetadataJson } } : projection };
  }

  return {
    async distribution({ country, relationMonth, refresh }: Data): Promise<WeatherDistribution> {
      const value = await reads.json(`/api/v2/catalog/weather-resources/distribution?${new URLSearchParams({
        countryCode: country, year: String(sourceYear), relationBusinessMonth: relationMonth, view: 'navigation' })}`, refresh) as WeatherDistribution;
      if (value.countryCode !== country || value.sourceYear !== sourceYear || value.relationBusinessMonth !== relationMonth) throw Error('WEATHER_MANIFEST_SCOPE_INVALID');
      return { ...value, navigationProjectionStatus: 'CURRENT_MONTH' };
    },
    async months({ country, region, year, version, requests }: Data): Promise<({ Ok: WeatherMonth } | { Err: string })[]> {
      const found = await resource(country, region, year, version), series = await annual(found);
      return Promise.all((requests as { month: number; field: string }[]).map(async ({ month: number, field }) =>
        fields.includes(field) ? { Ok: await month(found, series, number, field) } : { Err: 'WEATHER_FIELD_INVALID' }));
    },
    bindGeometry,
    clear() { resources.clear(); annuals.clear(); },
  };
}
