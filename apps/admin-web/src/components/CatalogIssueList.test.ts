import { mount } from "@vue/test-utils";
import { expect, it } from "vitest";
import CatalogIssueList from "./CatalogIssueList.vue";

it("renders issue severity as text in addition to color", () => {
  const wrapper = mount(CatalogIssueList, { props: { issues: [
    { severity: "BLOCK", code: "TOU_PERIOD_OVERLAP", message: "时段重叠", fieldPath: "/data/periods" },
    { severity: "WARNING", code: "TOU_PERIOD_GAP", message: "存在缺口", fieldPath: "/data/periods" },
  ] } });
  expect(wrapper.text()).toContain("BLOCK");
  expect(wrapper.text()).toContain("WARNING");
  expect(wrapper.text()).toContain("TOU_PERIOD_OVERLAP");
});
