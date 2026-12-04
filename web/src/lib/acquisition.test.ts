import { describe, it, expect } from "vitest";
import { acquisitionFromUrl, readAcquisitionForm } from "./acquisition";

const form = (fields: Record<string, string>): FormData => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};

describe("acquisitionFromUrl", () => {
  it("reads the campaign tags and the page they landed on", () => {
    expect(acquisitionFromUrl("?utm_source=google&utm_medium=cpc&utm_campaign=spring&ref=max-01&gclid=abc", "/racing")).toEqual({
      utm_source: "google",
      utm_medium: "cpc",
      utm_campaign: "spring",
      ref: "max-01",
      landing_page: "/racing",
    });
  });

  it("sends nothing for a visitor who arrived with no tags", () => {
    expect(acquisitionFromUrl("", "/")).toEqual({});
    expect(acquisitionFromUrl("?engine=glb&debug", "/")).toEqual({});
  });

  it("drops a bad tag and keeps the good ones", () => {
    expect(acquisitionFromUrl(`?utm_source=news&ref=${encodeURIComponent("<script>")}&utm_campaign=${"x".repeat(151)}`, "/")).toEqual({
      utm_source: "news",
      landing_page: "/",
    });
  });
});

describe("readAcquisitionForm", () => {
  it("validates the submitted fields again on the server", () => {
    expect(readAcquisitionForm(form({ name: "Dana", utm_source: " google ", landing_page: "/racing" }))).toEqual({
      utm_source: "google",
      landing_page: "/racing",
    });
  });

  it("refuses a landing page that is not a path on this site", () => {
    expect(readAcquisitionForm(form({ landing_page: "https://evil.example/" }))).toBeNull();
    expect(readAcquisitionForm(form({ landing_page: "//evil.example" }))).toBeNull();
    expect(readAcquisitionForm(form({ landing_page: "/racing?x=1" }))).toBeNull();
  });

  it("is null when the form carries no tags", () => {
    expect(readAcquisitionForm(form({ name: "Dana", email: "dana@example.com" }))).toBeNull();
  });
});
