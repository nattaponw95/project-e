import { expect, it } from "vitest";
import { joystickMotion } from "./controls";

it("moves the grip continuously while sending four-way directions", () => {
  expect(joystickMotion(16, -6, 40, null)).toEqual({ x: 16, y: -6, dir: "right" });
  expect(joystickMotion(18, -25, 40, "right").dir).toBe("up");
  expect(joystickMotion(-25, -12, 40, "up").dir).toBe("left");
  expect(joystickMotion(-10, 27, 40, "left").dir).toBe("down");
});

it("filters small accidental touches without cutting off a light push", () => {
  expect(joystickMotion(0, 6, 40, null).dir).toBeNull();
  expect(joystickMotion(0, 9, 40, null).dir).toBe("down");
  expect(joystickMotion(0, 6, 40, "down").dir).toBe("down");
  expect(joystickMotion(2, 2, 40, "down")).toEqual({ x: 0, y: 0, dir: null });
});

it("holds the current lane near a diagonal but allows quick reversals", () => {
  expect(joystickMotion(21, -22, 40, "right").dir).toBe("right");
  expect(joystickMotion(22, -21, 40, "up").dir).toBe("up");
  expect(joystickMotion(-30, 0, 40, "right").dir).toBe("left");
});

it("keeps walking past the edge and limits the grip to a circle", () => {
  expect(joystickMotion(-120, 160, 40, null)).toEqual({ x: -24, y: 32, dir: "down" });
  expect(joystickMotion(240, 0, 30, "up")).toEqual({ x: 30, y: 0, dir: "right" });
});
