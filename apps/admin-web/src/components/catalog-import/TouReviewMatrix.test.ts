import { mount } from "@vue/test-utils";
import { expect, it } from "vitest";

import TouReviewMatrix from "./TouReviewMatrix.vue";

it("renders the exact 12 by 24 matrix and keeps missing cells empty", async () => {
  const months = Array.from({ length: 12 }, () => Array.from({ length: 24 }, () => null));
  const wrapper = mount(TouReviewMatrix, { props: { months, editable: true } });
  expect(wrapper.findAll("tbody tr")).toHaveLength(12);
  expect(wrapper.findAll("tbody select")).toHaveLength(288);
  expect(wrapper.get<HTMLSelectElement>("tbody select").element.value).toBe("");
  await wrapper.get("tbody select").setValue("PEAK");
  expect((wrapper.emitted("update:months")?.[0]?.[0] as (string | null)[][])[0]?.[0]).toBe("PEAK");
});

it("fits the 24-hour matrix into the compact desktop data view", () => {
  const months = Array.from({ length: 12 }, () => Array.from({ length: 24 }, () => "FLAT" as const));
  const wrapper = mount(TouReviewMatrix, { props: { months, editable: false } });
  expect(wrapper.get("[data-tou-review-matrix]").attributes("data-density")).toBe("compact");
  expect(wrapper.findAll("thead tr")).toHaveLength(2);
  expect(wrapper.get("thead tr:first-child th:first-child").attributes("rowspan")).toBe("2");
  expect(wrapper.findAll("thead tr:first-child th")).toHaveLength(25);
  expect(wrapper.findAll("thead tr:nth-child(2) th")).toHaveLength(24);
  expect(wrapper.get('button[aria-label="展开0时的半小时列"]').element.closest("tr")).toBe(wrapper.findAll("thead tr")[1]!.element);
});

it("shows only the selected month while keeping edits in the full twelve-month payload", async () => {
  const months = Array.from({ length: 12 }, () => Array.from({ length: 24 }, () => null));
  const wrapper = mount(TouReviewMatrix, { props: { months, editable: true, selectedMonth: 4 } });
  expect(wrapper.findAll("tbody tr")).toHaveLength(1);
  expect(wrapper.get("tbody th").text()).toBe("4月");
  await wrapper.get("tbody select").setValue("PEAK");
  const emitted = wrapper.emitted("update:months")?.[0]?.[0] as (string | null)[][];
  expect(emitted).toHaveLength(12);
  expect(emitted[3]?.[0]).toBe("PEAK");
});

it("adds a visible +30-minute column from the hour header without altering other months", async () => {
  const months = Array.from({ length: 12 }, () => Array.from({ length: 24 }, () => "FLAT" as const));
  const wrapper = mount(TouReviewMatrix, { props: { months, editable: true } });

  await wrapper.get('button[aria-label="展开10时的半小时列"]').trigger("click");

  expect(wrapper.findAll("thead tr")).toHaveLength(2);
  expect(wrapper.findAll("thead tr:first-child th")).toHaveLength(25);
  expect(wrapper.findAll("thead tr:nth-child(2) th")).toHaveLength(25);
  const tenOClock = wrapper.findAll("thead tr:first-child th")[11]!;
  expect(tenOClock.text()).toBe("10时");
  expect(tenOClock.attributes("colspan")).toBe("2");
  expect(wrapper.findAll("thead tr:nth-child(2) th")[10]!.text()).toBe("00");
  expect(wrapper.findAll("thead tr:nth-child(2) th")[11]!.text()).toBe("30");
  expect(wrapper.findAll("tbody select")).toHaveLength(300);
  expect((wrapper.get('select[aria-label="1月10时30分"]').element as HTMLSelectElement).value).toBe("FLAT");
  expect((wrapper.get('select[aria-label="12月10时30分"]').element as HTMLSelectElement).value).toBe("FLAT");
  const emitted = wrapper.emitted("update:periods")?.at(-1)?.[0] as { month: number; startMinute: number; endMinute: number; tierCode: string }[];
  expect(emitted.filter((period) => period.month === 12 && period.startMinute >= 600 && period.endMinute <= 660)).toEqual([
    expect.objectContaining({ month: 12, startMinute: 600, endMinute: 630, tierCode: "FLAT" }),
    expect.objectContaining({ month: 12, startMinute: 630, endMinute: 660, tierCode: "FLAT" }),
  ]);
});

it("edits one month half-hour while retaining the other eleven months", async () => {
  const months = Array.from({ length: 12 }, () => Array.from({ length: 24 }, () => "FLAT" as const));
  const wrapper = mount(TouReviewMatrix, { props: { months, editable: true, selectedMonth: 7 } });
  await wrapper.get('button[aria-label="展开10时的半小时列"]').trigger("click");
  await wrapper.get('select[aria-label="7月10时30分"]').setValue("PEAK");

  const emitted = wrapper.emitted("update:periods")?.at(-1)?.[0] as { month: number; startMinute: number; endMinute: number; tierCode: string }[];
  expect(emitted.find((period) => period.month === 7 && period.startMinute === 630)).toEqual(expect.objectContaining({ tierCode: "PEAK", endMinute: 660 }));
  expect(emitted.find((period) => period.month === 6 && period.startMinute === 630)).toEqual(expect.objectContaining({ tierCode: "FLAT", endMinute: 660 }));
});

it("shows published minute intervals in the same matrix and keeps read-only controls inert", async () => {
  const periods = [
    { month: 7, dayTypeCode: "ALL_DAYS", startMinute: 600, endMinute: 630, tierCode: "PEAK", order: 1 },
    { month: 7, dayTypeCode: "ALL_DAYS", startMinute: 630, endMinute: 660, tierCode: "FLAT", order: 2 },
  ];
  const wrapper = mount(TouReviewMatrix, { props: { periods, editable: false, selectedMonth: 7 } });
  expect((wrapper.get('select[aria-label="7月10时30分"]').element as HTMLSelectElement).value).toBe("FLAT");
  expect(wrapper.get('button[aria-label="展开11时的半小时列"]').attributes("disabled")).toBeDefined();
  expect(wrapper.emitted("update:periods")).toBeUndefined();
});
