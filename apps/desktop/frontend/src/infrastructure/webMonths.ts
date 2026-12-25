// A price page asks for twelve months one by one. Over the internet that would
// be dozens of requests, so months asked for together travel as one request.

type Waiting = { month: string; resolve: (value: unknown) => void; reject: (reason: unknown) => void };
export interface MonthReads {
  one(month: string): Promise<unknown>;
  /** The same answers as `one`, by month. A month that is left out is asked for by itself. */
  many(months: string[]): Promise<Record<string, unknown>>;
}

export function createMonthReads() {
  const waiting = new Map<string, Waiting[]>();
  return (question: string, month: string, reads: MonthReads): Promise<unknown> => new Promise((resolve, reject) => {
    const asked = waiting.get(question);
    if (asked) { asked.push({ month, resolve, reject }); return; }
    const first: Waiting[] = [{ month, resolve, reject }];
    waiting.set(question, first);
    // Everything that the page asks for in this step is collected before anything is sent.
    setTimeout(async () => {
      waiting.delete(question);
      const months = [...new Set(first.map(item => item.month))].sort();
      try {
        const found = months.length > 1 ? await reads.many(months) : {};
        for (const { month: wanted, resolve: done, reject: failed } of first) {
          if (Object.hasOwn(found, wanted)) done(found[wanted]);
          else reads.one(wanted).then(done, failed);
        }
      } catch (error) { for (const item of first) item.reject(error); }
    });
  });
}

const year = (month: string) => month.slice(0, 4);
/** Reads whole years of an endpoint whose answer lists its months. */
export async function readYears(months: string[], key: string, read: (year: string) => Promise<{ months: Record<string, unknown>[] }>) {
  // The server lists years from 2023 on.
  const years = [...new Set(months.map(year))].filter(value => value >= '2023');
  const answers = await Promise.all(years.map(read));
  return Object.fromEntries(answers.flatMap(answer => answer.months.map(item => [String(item[key]), item])));
}
