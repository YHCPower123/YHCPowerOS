import { computed, onMounted, ref } from 'vue';
import { below, country, loadRegions, pathTo } from '../../../../packages/ui-components/src/map/regions';

/** Province, city and county one after the other, from the same list as the map. `code` is the smallest one chosen, '' for the country. */
export function useMapPlace(changed: () => void = () => undefined) {
  const ready = ref(false), province = ref(''), city = ref(''), county = ref('');
  const options = (parent: string) => ready.value && parent ? below(parent).map(row => ({ value: row.code, label: row.name, level: row.level })) : [];
  const provinces = computed(() => options(country));
  // 北京 and others have districts directly below them.
  const cities = computed(() => options(province.value).filter(row => row.level === 'city'));
  const counties = computed(() => options(city.value || province.value).filter(row => row.level === 'county'));
  const code = computed(() => county.value || city.value || province.value);
  onMounted(() => void loadRegions().then(() => { ready.value = true; }));
  return { ready, province, city, county, provinces, cities, counties, code,
    pickProvince(value: string) { province.value = value; city.value = county.value = ''; changed(); },
    pickCity(value: string) { city.value = value; county.value = ''; changed(); },
    pickCounty(value: string) { county.value = value; changed(); },
    async set(value: string) {
      await loadRegions();
      ready.value = true;
      const path = pathTo(value), of = (level: string) => path.find(row => row.level === level)?.code ?? '';
      province.value = of('province'); city.value = of('city'); county.value = of('county');
    } };
}
