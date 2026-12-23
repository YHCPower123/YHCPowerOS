import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";

import type { VersionInfo } from "@yhcpower/domain/version";

import VersionPanel from "./VersionPanel.vue";

const VERSION: VersionInfo = {
  contractVersion: "1.0.0",
  applicationVersion: "0.1.0",
  environment: "staging",
  gitCommit: "0123456789abcdef0123456789abcdef01234567",
  buildId: "build-20260921-001",
  artifactSha256: "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789",
  builtAt: "2026-09-21T10:00:00Z",
  schemaVersion: "0001",
};

describe("VersionPanel", () => {
  it("renders the verified release identity with shortened commit and digest", () => {
    const wrapper = mount(VersionPanel, {
      props: { version: VERSION, readiness: "ready" },
    });

    const text = wrapper.text();
    expect(text).toContain("staging");
    expect(text).toContain("0.1.0");
    expect(text).toContain("0123456");
    expect(text).toContain("build-20260921-001");
    expect(text).toContain("abcdef012345");
    expect(text).toContain("API 就绪");
    expect(text).not.toContain(VERSION.gitCommit);
    expect(text).not.toContain(VERSION.artifactSha256);
  });

  it("renders a visible not-ready state without changing the version identity", () => {
    const wrapper = mount(VersionPanel, {
      props: { version: VERSION, readiness: "not_ready" },
    });

    const text = wrapper.text();
    expect(text).toContain("API 未就绪");
    expect(text).toContain("build-20260921-001");
    expect(text).not.toContain("API 就绪");
  });
});
