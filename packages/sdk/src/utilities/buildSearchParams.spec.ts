import { describe, expect, it } from "vitest";

import { buildSearchParams } from "./buildSearchParams.js";

describe("buildSearchParams", () => {
  it("keeps joins: false in the query string", () => {
    expect(buildSearchParams({ joins: false })).toBe("?joins=false");
  });

  it("keeps joins: false with other options", () => {
    expect(buildSearchParams({ depth: 1, joins: false, limit: 10 })).toBe(
      "?depth=1&limit=10&joins=false",
    );
  });
});
