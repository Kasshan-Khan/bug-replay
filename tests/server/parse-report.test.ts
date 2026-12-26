import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { InvalidReport, MAX_UNPACKED_BYTES, parseReport } from "../../server/parse-report.ts";
import { makeReport } from "./support.ts";

const parse = (value: unknown) => parseReport(Buffer.from(JSON.stringify(value)));
const [snapshot, click, error] = makeReport().events;

describe("parseReport", () => {
  it("accepts a report, compressed or not", async () => {
    const report = makeReport();
    expect((await parse(report)).report).toEqual(report);
    expect((await parseReport(gzipSync(JSON.stringify(report)))).report).toEqual(report);
  });

  it.each<[string, unknown]>([
    ["nothing", null],
    ["another version", { ...makeReport(), version: 2 }],
    ["an id that is not ours", { ...makeReport(), id: "../../etc" }],
    ["a page address that is not a website", { ...makeReport(), url: "javascript:alert(1)" }],
    ["no events", { ...makeReport(), events: [] }],
    ["no error", { ...makeReport(), events: [snapshot, click] }],
    ["no snapshot at the start", { ...makeReport(), events: [click, error] }],
    ["time running backwards", { ...makeReport(), events: [snapshot, error, click] }],
    ["an unknown event", { ...makeReport(), events: [snapshot, { type: "evil", t: 1 }, error] }],
    ["an event with the wrong fields", { ...makeReport(), events: [snapshot, { type: "click", t: 1, x: "1" }, error] }],
  ])("rejects %s", async (_name, value) => {
    await expect(parse(value)).rejects.toThrow(InvalidReport);
  });

  it("stops unpacking a small file that turns out to be huge", async () => {
    // Valid apart from its size, so only the limit can reject it.
    const bomb = gzipSync(JSON.stringify(makeReport()) + " ".repeat(MAX_UNPACKED_BYTES));
    expect(bomb.length).toBeLessThan(20_000);
    await expect(parseReport(bomb)).rejects.toThrow(/too large/);
  });

  it("rejects broken data", async () => {
    for (const body of [Buffer.from([0x1f, 0x8b, 1, 2]), Buffer.from("{oops"), Buffer.alloc(0)]) {
      await expect(parseReport(body)).rejects.toThrow(InvalidReport);
    }
  });

  it("rejects nesting that would overflow the stack", async () => {
    const depth = 100_000;
    const json = JSON.stringify(makeReport()).replace('"children":[]', `"children":${"[".repeat(depth)}${"]".repeat(depth)}`);
    await expect(parseReport(Buffer.from(json))).rejects.toThrow(InvalidReport);
  });

  it("removes what must not be stored", async () => {
    const { report, error } = await parse({
      ...makeReport("bad \u0000 character"),
      url: "https://shop.example/cart?token=secret#secret",
      startedAt: 5,
      extra: "field",
    });
    expect(error.message).toBe("bad  character");
    expect(report.url).toBe("https://shop.example/cart");
    expect(report.startedAt).toBeGreaterThan(Date.now() - 60_000);
    expect(report).not.toHaveProperty("extra");
  });
});
