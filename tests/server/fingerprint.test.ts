import { describe, expect, it } from "vitest";
import { groupError, normalizeMessage, parseStack } from "../../server/fingerprint.ts";

const PAGE = "https://shop.example/cart";
const group = (message: string, stack?: string) => groupError({ message, stack }, PAGE);
const chrome = (file: string, line = 10) => `TypeError: x\n    at placeOrder (https://shop.example/${file}:${line}:5)`;

describe("groupError", () => {
  const original = group("Uncaught TypeError: x is undefined", chrome("assets/index-BxY12abc.js"));

  it.each([
    ["other line numbers", group("Uncaught TypeError: x is undefined", chrome("assets/index-BxY12abc.js", 99))],
    ["a new build", group("Uncaught TypeError: x is undefined", chrome("assets/index-Qw93kLmz.js"))],
    ["a rejected promise", group("TypeError: x is undefined", chrome("assets/index-BxY12abc.js"))],
    ["a browser that writes stacks differently",
      group("TypeError: x is undefined", "placeOrder@https://shop.example/assets/index-BxY12abc.js:10:5")],
  ])("treats %s as the same bug", (_name, other) => {
    expect(other.fingerprint).toBe(original.fingerprint);
  });

  it.each([
    ["another message", group("Uncaught TypeError: y is undefined", chrome("assets/index-BxY12abc.js"))],
    ["another file", group("Uncaught TypeError: x is undefined", chrome("assets/checkout-component.js"))],
    ["another function",
      group("Uncaught TypeError: x is undefined", chrome("assets/index-BxY12abc.js").replace("placeOrder", "addItem"))],
  ])("treats %s as a different bug", (_name, other) => {
    expect(other.fingerprint).not.toBe(original.fingerprint);
  });

  it("says where it happened", () => {
    expect(original).toMatchObject({ title: "TypeError: x is undefined", culprit: "placeOrder in /assets/index.js" });
    expect(group("Script error.").culprit).toBe("/cart");
  });
});

it("ignores values in messages that differ between users", () => {
  const message = (id: string, name: string, n: number) => `Order ${id} of "${name}" failed after ${n} ms`;
  expect(normalizeMessage(message("6f1d2c3b4a59", "Ada", 120))).toBe(normalizeMessage(message("99ab88cd77ef", "Bob", 7)));
  expect(normalizeMessage("deadbeef is a word")).toBe("deadbeef is a word");
});

it("reads the frames of both stack formats and skips other lines", () => {
  const frames = parseStack(
    [
      "TypeError: Cannot read (reading 'x')",
      "    at async Cart.total [as sum] (https://a.example/cart.js:1:2)",
      "    at HTMLFormElement.<anonymous> (https://a.example/cart.js:3:4)",
      "    at https://a.example/main.js:5:6",
      "    at Array.map (<anonymous>)",
      "</<@https://a.example/ff.js:7:8",
    ].join("\n"),
  );
  expect(frames).toEqual([
    { fn: "Cart.total", file: "/cart.js" },
    { fn: "?", file: "/cart.js" },
    { fn: "?", file: "/main.js" },
    { fn: "?", file: "/ff.js" },
  ]);
});

it("does not spend time on lines that are far too long to be real", () => {
  const frame = "    at pay (https://shop.example/a.js:1:2)";
  const hostile = `    at https://shop.example/${"-A".repeat(5_000)}!:1:2`;
  expect(parseStack(`${hostile}\n${frame}`)).toEqual([{ fn: "pay", file: "/a.js" }]);
});
