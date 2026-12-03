import { describe, expect, it } from "vite-plus/test";

import {
  applyThemeBackgroundDim,
  clampThemeBackgroundDim,
  parseStoredThemeBackgroundDim,
  themeBackgroundDimStorageKey,
} from "./themeBackgroundDim";

describe("theme background dim", () => {
  it.each([
    [0, 0.3],
    [0.75, 0.75],
    [1, 0.98],
  ])("clamps %s to %s", (value, expected) => {
    expect(clampThemeBackgroundDim(value)).toBe(expected);
  });

  it.each([
    [null, null],
    [" ", null],
    ["0.9px", null],
    ["NaN", null],
    ["Infinity", null],
    ["0.75", 0.75],
    ["1", 0.98],
  ])("parses a stored value of %s", (value, expected) => {
    expect(parseStoredThemeBackgroundDim(value)).toBe(expected);
  });

  it("uses a distinct storage key for each theme", () => {
    expect(themeBackgroundDimStorageKey("nightfall")).toBe("t3:theme-background-dim:nightfall");
    expect(themeBackgroundDimStorageKey("daybreak")).not.toBe(
      themeBackgroundDimStorageKey("nightfall"),
    );
  });

  it("removes the inline property when there is no override", () => {
    const properties = new Map<string, string>();
    const style = {
      setProperty: (name: string, value: string) => properties.set(name, value),
      removeProperty: (name: string) => {
        const value = properties.get(name) ?? "";
        properties.delete(name);
        return value;
      },
    };
    applyThemeBackgroundDim(style, 0.8);
    expect(properties.get("--theme-background-dim")).toBe("0.8");
    applyThemeBackgroundDim(style, null);
    expect(properties.has("--theme-background-dim")).toBe(false);
  });
});
