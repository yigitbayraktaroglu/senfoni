import { expect, it } from "vitest";
import { bowAngle, entrance, SEAT_DELAY } from "./motion";

it("seats musicians in order and leaves them at full size", () => {
  expect(entrance(-SEAT_DELAY)).toBe(0);
  expect(entrance(SEAT_DELAY)).toBeGreaterThan(0);
  expect(entrance(SEAT_DELAY)).toBeLessThan(1);
  expect(entrance(1)).toBe(1);
});

it("bows once and returns to rest even after a long frame", () => {
  expect(bowAngle(0)).toBe(0);
  expect(bowAngle(1)).toBeGreaterThan(.5);
  expect(bowAngle(2)).toBe(0);
  expect(bowAngle(Infinity)).toBe(0);
});
