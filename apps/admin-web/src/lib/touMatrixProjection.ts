export type TouTier = "SHARP" | "PEAK" | "FLAT" | "VALLEY" | "DEEP_VALLEY" | null;

export type TouMinutePeriod = {
  month: number;
  dayTypeCode: "ALL_DAYS";
  startMinute: number;
  endMinute: number;
  tierCode: Exclude<TouTier, null>;
  order: number;
};

export type TouMatrixProjection = {
  slots: TouTier[][];
  expandedHours: boolean[];
  issue: string | null;
};

type MatrixInput =
  | { months: readonly (readonly unknown[])[] }
  | { periods: readonly Readonly<Record<string, unknown>>[] };

const tiers = new Set<TouTier>(["SHARP", "PEAK", "FLAT", "VALLEY", "DEEP_VALLEY", null]);

function blankProjection(): TouMatrixProjection {
  return {
    slots: Array.from({ length: 12 }, () => Array.from({ length: 48 }, () => null)),
    expandedHours: Array.from({ length: 24 }, () => false),
    issue: null,
  };
}

export function projectTouMatrix(input: MatrixInput): TouMatrixProjection {
  const result = blankProjection();
  if ("months" in input) {
    if (input.months.length !== 12 || input.months.some((month) => month.length !== 24)) {
      return { ...result, issue: "时段没有填满 12 个月、每天 24 小时。" };
    }
    for (let month = 0; month < 12; month += 1) {
      for (let hour = 0; hour < 24; hour += 1) {
        const tier = input.months[month]?.[hour] ?? null;
        if (!tiers.has(tier as TouTier)) return { ...result, issue: "有无法识别的时段类型。" };
        result.slots[month]![hour * 2] = tier as TouTier;
        result.slots[month]![hour * 2 + 1] = tier as TouTier;
      }
    }
    return result;
  }

  const seenOrders = new Set<number>();
  for (const period of input.periods) {
    if (Object.keys(period).some((key) => !["month", "dayTypeCode", "startMinute", "endMinute", "tierCode", "order", "condition"].includes(key)) || period.condition != null && period.condition !== "") {
      return { ...blankProjection(), issue: "有表格里显示不了的内容，请人工核对。" };
    }
    const month = period.month;
    const start = period.startMinute;
    const end = period.endMinute;
    if (typeof month !== "number" || typeof start !== "number" || typeof end !== "number") {
      return { ...blankProjection(), issue: "有不正确的月份或时间。" };
    }
    if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > 1440 || start >= end || typeof period.order !== "number" || !Number.isInteger(period.order) || period.order < 1) {
      return { ...blankProjection(), issue: "有不正确的月份或时间。" };
    }
    if (seenOrders.has(period.order)) return { ...blankProjection(), issue: "时段的先后顺序有重复。" };
    seenOrders.add(period.order);
    if (period.dayTypeCode !== "ALL_DAYS") return { ...blankProjection(), issue: "有只适用于特殊日期的时段，表格里显示不了。" };
    if (start % 30 !== 0 || end % 30 !== 0) return { ...blankProjection(), issue: "有不在整点或半点开始的时段，表格里显示不了。" };
    if (!tiers.has(period.tierCode as TouTier) || period.tierCode == null) return { ...blankProjection(), issue: "有无法识别的时段类型。" };
    if (start % 60 === 30) result.expandedHours[Math.floor(start / 60)] = true;
    if (end % 60 === 30) result.expandedHours[Math.floor(end / 60)] = true;
    for (let slot = start / 30; slot < end / 30; slot += 1) {
      if (result.slots[month - 1]![slot] !== null) return { ...blankProjection(), issue: "有互相重叠的时段。" };
      result.slots[month - 1]![slot] = period.tierCode as TouTier;
    }
  }
  return result;
}

export function splitTouHour(projection: TouMatrixProjection, hour: number): TouMatrixProjection {
  if (!Number.isInteger(hour) || hour < 0 || hour > 23 || projection.issue) return projection;
  return {
    slots: projection.slots.map((month) => [...month]),
    expandedHours: projection.expandedHours.map((expanded, index) => index === hour ? true : expanded),
    issue: null,
  };
}

export function serializeTouMatrix(projection: TouMatrixProjection): TouMinutePeriod[] {
  if (projection.issue) throw new Error(projection.issue);
  const periods: TouMinutePeriod[] = [];
  for (let month = 0; month < 12; month += 1) {
    for (let hour = 0; hour < 24; hour += 1) {
      const first = projection.slots[month]?.[hour * 2] ?? null;
      const second = projection.slots[month]?.[hour * 2 + 1] ?? null;
      const split = projection.expandedHours[hour] || first !== second;
      if (split) {
        if (first !== null) periods.push({ month: month + 1, dayTypeCode: "ALL_DAYS", startMinute: hour * 60, endMinute: hour * 60 + 30, tierCode: first, order: periods.length + 1 });
        if (second !== null) periods.push({ month: month + 1, dayTypeCode: "ALL_DAYS", startMinute: hour * 60 + 30, endMinute: hour * 60 + 60, tierCode: second, order: periods.length + 1 });
      } else if (first !== null) {
        periods.push({ month: month + 1, dayTypeCode: "ALL_DAYS", startMinute: hour * 60, endMinute: hour * 60 + 60, tierCode: first, order: periods.length + 1 });
      }
    }
  }
  return periods;
}
