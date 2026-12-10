import { describe, expect, it } from "vitest";
import { allocateWidths, draggedWidth } from "../src/widths";

const unpinned = { preferred: 300, minimum: 150, pinned: false };
const pinned = { ...unpinned, pinned: true };

describe("width allocation", () => {
  it("caps a single panel and restores the desired width when space returns", () => {
    expect(allocateWidths(250, { left: unpinned, right: null })).toEqual({ left: 250, right: 0 });
    expect(allocateWidths(500, { left: unpinned, right: null })).toEqual({ left: 300, right: 0 });
  });

  it("prioritizes either pinned panel and preserves the other minimum", () => {
    expect(allocateWidths(480, { left: pinned, right: unpinned })).toEqual({ left: 300, right: 180 });
    expect(allocateWidths(480, { left: unpinned, right: pinned })).toEqual({ left: 180, right: 300 });
    expect(allocateWidths(400, { left: pinned, right: unpinned })).toEqual({ left: 250, right: 150 });
  });

  it("uses proportions for equal modes, unknown minimums and insufficient space", () => {
    expect(allocateWidths(480, { left: pinned, right: pinned })).toEqual({ left: 240, right: 240 });
    expect(allocateWidths(479.7, { left: unpinned, right: unpinned })).toEqual({ left: 240, right: 239 });
    expect(allocateWidths(480, { left: { ...pinned, minimum: null }, right: unpinned })).toEqual({ left: 240, right: 240 });
    expect(allocateWidths(250, { left: { ...pinned, preferred: 450 }, right: unpinned })).toEqual({ left: 150, right: 100 });
  });

  it("applies the known native minimum or the desktop fallback to a drag", () => {
    expect(draggedWidth(300, 24.6, 150)).toBe(325);
    expect(draggedWidth(300, -200, 150)).toBe(150);
    expect(draggedWidth(300, -400, null)).toBe(200);
  });
});
