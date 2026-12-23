import { mount } from "@vue/test-utils";
import { expect, it } from "vitest";

import TouIntervalTable from "./TouIntervalTable.vue";

it("filters minute intervals by month and preserves rows from other months when editing", async () => {
  const periods = [
    { month: 1, dayTypeCode: "ALL", startMinute: 0, endMinute: 60, tierCode: "VALLEY", order: 1, condition: "" },
    { month: 4, dayTypeCode: "ALL", startMinute: 0, endMinute: 60, tierCode: "FLAT", order: 1, condition: "" },
  ];
  const wrapper = mount(TouIntervalTable, { props: { periods, editable: true, selectedMonth: 4 } });
  expect(wrapper.findAll("tbody tr")).toHaveLength(1);
  expect(wrapper.get<HTMLInputElement>('tbody input').element.value).toBe("4");
  const tier = wrapper.findAll<HTMLInputElement>("tbody input")[4]!;
  await tier.setValue("PEAK");
  await tier.trigger("change");
  const emitted = wrapper.emitted("change")?.at(-1)?.[0] as Record<string, unknown>[];
  expect(emitted).toHaveLength(2);
  expect(emitted[0]?.tierCode).toBe("VALLEY");
  expect(emitted[1]?.tierCode).toBe("PEAK");
});

it("keeps an empty numeric field distinct from an explicit zero", async () => {
  const periods = [{ month: 4, dayTypeCode: "ALL", startMinute: 60, endMinute: 120, tierCode: "FLAT", order: 1, condition: "" }];
  const wrapper = mount(TouIntervalTable, { props: { periods, editable: true, selectedMonth: 4 } });
  const start = wrapper.findAll<HTMLInputElement>("tbody input")[2]!;
  await start.setValue(""); await start.trigger("change");
  expect((wrapper.emitted("change")?.at(-1)?.[0] as Record<string, unknown>[])[0]?.startMinute).toBeNull();
  await start.setValue("0"); await start.trigger("change");
  expect((wrapper.emitted("change")?.at(-1)?.[0] as Record<string, unknown>[])[0]?.startMinute).toBe(0);
});
