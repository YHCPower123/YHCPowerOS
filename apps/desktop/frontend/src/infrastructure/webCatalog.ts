import { createWebWeather, type WeatherReads } from './webWeather';

// Read-only data of the simulation pages. The desktop keeps the same published
// records in its local store; a browser reads them from the server and keeps
// them for a short while in this page only.

type Data = Record<string, any>;
type Command = (args: Data) => unknown;
const keepFor = 10 * 60_000;
const params = (values: Record<string, unknown>) =>
  String(new URLSearchParams(Object.entries(values).flatMap(([key, value]) => value === undefined || value === null || value === '' ? [] : [[key, String(value)]])));

export function createWebCatalog(send: (path: string) => Promise<Response>) {
  const kept = new Map<string, { at: number; text: Promise<string> }>();
  // The text is kept, so that no page can change what the next one reads.
  async function json<T = any>(path: string, refresh = false): Promise<T> {
    let entry = kept.get(path);
    if (!entry || refresh || Date.now() - entry.at > keepFor) {
      const next = entry = { at: Date.now(), text: send(path).then(response => response.text()) };
      kept.set(path, next);
      next.text.catch(() => { if (kept.get(path) === next) kept.delete(path); });
    }
    return JSON.parse(await entry.text) as T;
  }
  const reads: WeatherReads = { json, bytes: async path => (await send(path)).arrayBuffer() };
  const weather = createWebWeather(reads);
  const system = (name: string, query: Record<string, unknown>, refresh = false) => json(`/api/v2/system/${name}?${params(query)}`, refresh);
  const catalog = (name: string, query: Record<string, unknown>, refresh = false) => json(`/api/v2/catalog/${name}?${params(query)}`, refresh);

  async function listProducts({ countryCode, query }: Data) {
    const { source, limit = 50, offset = 0, ...filters } = query as Data;
    // Personal products are kept in the desktop application.
    if (source !== 'PLATFORM') return { items: [], total: 0 };
    if (!filters.category) return catalog('products', { countryCode, limit, offset, ...filters });
    // The desktop lists by name, the server by identity. A model picks from this order.
    const items: Data[] = [];
    for (let total = 1; items.length < total;) {
      const page = await catalog('products', { countryCode, ...filters, limit: 200, offset: items.length });
      if (!page.items.length && items.length < page.total) throw Error('PRODUCT_RESPONSE_INVALID');
      items.push(...page.items);
      total = page.total;
    }
    const order = (a: string, b: string) => {
      const left = [...a], right = [...b], at = left.findIndex((char, index) => char !== right[index]);
      return at < 0 ? left.length - right.length : (left[at]?.codePointAt(0) ?? 0) - (right[at]?.codePointAt(0) ?? 0);
    };
    items.sort((a, b) => order(a.draft.name, b.draft.name) || order(a.productId, b.productId));
    return { items: items.slice(offset, offset + limit), total: items.length };
  }

  async function windParameters({ countryCode, productId, regionObjectIds, refresh }: Data) {
    const head = await catalog('wind-parameters/head', { countryCode }, refresh), end = head.windRevision as number;
    const records = new Map<string, Data>();
    for (let after = 0; after < end;) {
      const page = await catalog('wind-parameters/changes', { countryCode, afterRevision: after, throughRevision: end, limit: 200 });
      if (page.revision !== end || !(page.nextRevision > after)) throw Error('WIND_PARAMETERS_RESPONSE_INVALID');
      for (const { parameterId, record } of page.items) if (record) records.set(parameterId, record); else records.delete(parameterId);
      after = page.nextRevision;
    }
    const items = [...records.values()].filter(({ configuration }) => configuration.kind === 'REGIONAL'
      ? regionObjectIds.includes(configuration.regionObjectId) : configuration.productId === productId);
    return { countryCode, windRevision: end, items: items.sort((a, b) => a.parameterId < b.parameterId ? -1 : 1) };
  }

  async function sceneMethods({ countryCode, sceneId }: Data) {
    try { return await catalog(`product-scenes/${encodeURIComponent(sceneId)}/methods`, { countryCode }); }
    catch (error) { if (error instanceof Error && error.message === 'SCENE_METHODS_NOT_PUBLISHED') return null; throw error; }
  }

  async function defaultLoad({ country }: Data) {
    const { systemDefaultId, items } = await catalog('load-policy/configurations', { countryCode: country });
    if (systemDefaultId === null) return { name: '', current: await catalog('load-policy/current', { countryCode: country }) };
    const row = items.find((item: Data) => item.policyId === systemDefaultId);
    if (!row) throw Error('LOAD_POLICY_RESPONSE_INVALID');
    return { name: row.name, current: row.current };
  }

  // Published spot prices of the project's own region, as the desktop reads them.
  async function spotLibrary({ request }: Data) {
    const { source, countryCode, mode, regionObjectIds: regions = [], scope, nodeId, month, year, expectedReleaseId } = request as Data;
    // Personal spot prices are kept in the desktop application.
    if (source !== 'platform') return [];
    const query = { countryCode, regionObjectId: regions[0], scopeType: scope?.scopeType, ownerOemId: scope?.ownerOemId };
    if (mode === 'month') {
      const { status, record } = await catalog('realtime-tariffs/month', { ...query, businessMonth: month, nodeId });
      if (status === 'MISSING' && !record) return null;
      if (status !== 'RESOLVED' || record.data.nodeId !== nodeId || record.data.billingPeriod !== month
        || expectedReleaseId && record.release.releaseId !== expectedReleaseId || !regions.includes(record.data.regionObjectId)) throw Error('SPOT_VERSION_CONFLICT');
      return record;
    }
    if (mode !== 'nodes' && mode !== 'year') throw Error('WEB_DESKTOP_ONLY');
    // The server lists every published month of the region with this one question.
    const { records } = await catalog('realtime-tariffs/year', { ...query, year: 9998, includeNavigation: true });
    return mode === 'nodes' ? records
      : records.filter((row: Data) => row.data.billingPeriod.startsWith(`${year}-`) && (!nodeId || row.data.nodeId === nodeId));
  }

  const financial = (country: string, refresh?: boolean) => system('financial-capability', { countryCode: country }, refresh);
  // The rules that a browser calculates with are named by its model version.
  const runtimeIdentity = async () => {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(import.meta.env.VITE_WEB_MODEL || ''));
    return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  };
  const release = (name: string, id: string, query: Record<string, unknown>) => system(`${name}/releases/${encodeURIComponent(id)}`, query);
  const reference = (name: string, { countryCode, regionObjectId }: Data) => catalog(name, { countryCode, scopeType: 'GLOBAL', regionObjectId });

  const commands: Record<string, Command> = {
    list_products: listProducts,
    read_product: ({ countryCode, productId }) => catalog(`products/${encodeURIComponent(productId)}`, { countryCode }),
    list_scene_configurations: ({ countryCode, query: { source, ...query } }) => source === 'PLATFORM'
      ? catalog('product-scenes', { countryCode, projection: 'configuration', limit: 50, offset: 0, ...query }) : { items: [], total: 0 },
    read_scene_configuration: ({ countryCode, configurationId }) =>
      catalog(`product-scenes/${encodeURIComponent(configurationId)}`, { countryCode }),
    read_scene_methods: sceneMethods,
    read_wind_parameters: windParameters,
    read_spot_library: spotLibrary,
    read_simulation_presets: ({ country, category, projectType, refresh }) =>
      system('simulation-presets', { countryCode: country, category, projectType }, refresh),
    read_simulation_preset_release: ({ country, category, releaseId }) => release('simulation-presets', releaseId, { countryCode: country, category }),
    read_data_recognition_plugin: ({ country, projectType, refresh }) =>
      system('data-recognition-plugin', { countryCode: country, projectType }, refresh),
    read_data_recognition_plugin_release: ({ country, releaseId }) => release('data-recognition-plugin', releaseId, { countryCode: country }),
    read_simulation_preview_defaults: ({ countryCode, modelCode, refresh }) =>
      system(`simulation-preview-defaults/${encodeURIComponent(modelCode)}`, { countryCode }, refresh),
    read_coupled_parameter_suite: ({ country, projectType, refresh }) =>
      system('coupled-parameter-suites', { countryCode: country, projectType }, refresh),
    read_coupled_parameter_suite_release: ({ country, projectType, releaseId }) =>
      release('coupled-parameter-suites', releaseId, { countryCode: country, projectType }),
    async read_financial_capability({ country, refresh }) { return { snapshot: await financial(country, refresh), runtimeIdentity: await runtimeIdentity() }; },
    read_financial_capability_release: ({ country, releaseId }) => release('financial-capability', releaseId, { countryCode: country }),
    async bind_financial_capability({ binding }) {
      const { countryCode, reference: { releaseId, contentSha256 } } = binding as Data;
      const rule = await release('financial-capability', releaseId, { countryCode });
      if (rule.contentSha256 !== contentSha256) throw Error('FINANCIAL_CAPABILITY_INVALID');
      return { ...binding, runtimeIdentity: await runtimeIdentity() };
    },
    read_storage_threshold_default: ({ countryCode, refresh }) => system('storage-threshold-settings', { countryCode }, refresh),
    // Personal settings and load configurations are kept in the desktop application.
    read_storage_threshold_personal: () => null,
    list_personal_load_configurations: () => [],
    read_proxy_tariff_rules: ({ countryCode }) => catalog('proxy-tariff-rules', { countryCode, scopeType: 'GLOBAL' }),
    read_mechanism_prices: args => reference('mechanism-prices', args),
    read_esg_market_references: args => reference('esg-market-references', args),
    read_province_carbon_references: args => reference('province-carbon-references', args),
    read_storage_revenue_references: ({ countryCode, regionObjectId, businessMonth, projectType }) =>
      catalog('storage-revenue-references', { countryCode, regionObjectId, businessMonth, projectType, scopeType: 'GLOBAL' }),
    read_calculation_rules: ({ countryCode }) => catalog('calculation-rules/current', { countryCode }, true),
    read_load_policy: ({ country }) => catalog('load-policy/current', { countryCode: country }),
    list_load_configurations: ({ country }) => catalog('load-policy/configurations', { countryCode: country }),
    read_load_configuration_default: defaultLoad,
    async read_load_calendar_preset({ country, year }) { return (await catalog('load-policy/calendar-preset', { countryCode: country, year })).calendar; },
    weather_distribution: weather.distribution,
    weather_months: weather.months,
  };
  return { commands, bindGeometry: weather.bindGeometry, clear() { kept.clear(); weather.clear(); } };
}
