// The electricity prices of one place and year come as one answer, and the questions
// of the pages are answered from it. After the first place, the other provinces are
// read in the background, so that choosing one shows its prices at once.
import type { PublishedReads } from './publishedReads';

export interface Place { countryCode: string; scopeType: string; ownerOemId: string | null; provinceObjectId: string; cityObjectId: string | null; countyObjectId: string | null }
type Month = Record<string, unknown>;
interface PriceBook {
  bindings: Record<'tou-plans' | 'proxy-tariffs', { countryCode: string; months: Month[] }>;
  periods: { priceAreaObjectId: string; months: Month[] }[];
  prices: { priceAreaObjectId: string; months: Month[] }[];
}

/** What an answer is made of; `rules` holds the government seats that decide a province's area. */
const CONTENTS = ['regions', 'tou', 'proxy-tariffs', 'rules'];
const FIRST_YEAR = '2023';
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

export function bookPath(place: Place, year: string) {
  const { countryCode, scopeType, ownerOemId, provinceObjectId, cityObjectId, countyObjectId } = place;
  return `/api/v2/catalog/price-book?${new URLSearchParams({ countryCode, scopeType, ...(ownerOemId ? { ownerOemId } : {}), provinceObjectId,
    ...(cityObjectId ? { cityObjectId } : {}), ...(countyObjectId ? { countyObjectId } : {}), year })}`;
}

export function createWebPrices(reads: PublishedReads) {
  const parsed = new Map<string, { text: string; book: PriceBook }>();
  const areas = new Map<string, string>();

  async function open(path: string): Promise<PriceBook> {
    const text = await reads.text(path, { contents: CONTENTS });
    const known = parsed.get(path);
    if (known?.text === text) return known.book;
    const book = JSON.parse(text) as PriceBook;
    parsed.set(path, { text, book });
    if (parsed.size > 40) parsed.delete(parsed.keys().next().value!);
    return book;
  }

  return {
    /** Which price area applies in a month. */
    async area(place: Place, catalogType: 'tou-plans' | 'proxy-tariffs', month: string): Promise<unknown> {
      const year = month.slice(0, 4);
      if (year < FIRST_YEAR) return undefined;
      const path = bookPath(place, year), book = await open(path);
      for (const [type, parts] of [['tou-plans', book.periods], ['proxy-tariffs', book.prices]] as const) {
        for (const part of parts) areas.set(`${type}|${place.scopeType}|${place.ownerOemId}|${part.priceAreaObjectId}|${year}`, path);
      }
      const found = book.bindings[catalogType].months.find(row => row.businessMonth === month);
      if (!found) return undefined;
      const { businessMonth, ...rest } = found;
      return copy({ contractVersion: '2.0.0', ...rest });
    },
    /** The periods or prices of an area that a place has just led to; undefined when it must be asked by itself. */
    async records(place: Pick<Place, 'scopeType' | 'ownerOemId'>, catalogType: 'tou-plans' | 'proxy-tariffs', area: string, month: string): Promise<unknown> {
      const path = areas.get(`${catalogType}|${place.scopeType}|${place.ownerOemId}|${area}|${month.slice(0, 4)}`);
      if (!path) return undefined;
      const book = await open(path);
      const found = (catalogType === 'tou-plans' ? book.periods : book.prices).find(part => part.priceAreaObjectId === area)
        ?.months.find(row => row.simulationMonth === month);
      return found && copy(found);
    },
    /** Reads the same year of other provinces, one after another, and stops when `go` says so. */
    async ahead(places: Place[], year: string, go: () => boolean) {
      for (const place of places) {
        if (!go()) return;
        try { await reads.text(bookPath(place, year), { contents: CONTENTS }); } catch { return; }
      }
    },
  };
}
