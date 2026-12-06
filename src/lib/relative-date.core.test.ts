import { describe, expect, it } from "vitest";
import { relativeDate } from "./relative-date.core";

const NOW = Date.parse("2026-12-06T12:00:00Z");
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

describe("relativeDate", () => {
  it("reads recent dates as just now", () => {
    expect(relativeDate(ago(0), NOW)).toBe("just now");
    expect(relativeDate(ago(59 * SEC), NOW)).toBe("just now");
  });

  it("treats future dates (clock skew) as just now", () => {
    expect(relativeDate(ago(-5 * MIN), NOW)).toBe("just now");
  });

  it("formats minutes, hours, days, months and years", () => {
    expect(relativeDate(ago(5 * MIN), NOW)).toBe("5m ago");
    expect(relativeDate(ago(3 * HOUR), NOW)).toBe("3h ago");
    expect(relativeDate(ago(2 * DAY), NOW)).toBe("2d ago");
    expect(relativeDate(ago(65 * DAY), NOW)).toBe("2mo ago");
    expect(relativeDate(ago(800 * DAY), NOW)).toBe("2y ago");
  });

  it("accepts strict ISO dates with a timezone offset", () => {
    expect(relativeDate("2026-12-06T13:00:00+02:00", NOW)).toBe("1h ago");
  });

  it("returns unparseable input unchanged", () => {
    expect(relativeDate("not a date", NOW)).toBe("not a date");
  });
});
