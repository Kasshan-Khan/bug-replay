import { describe, expect, it } from "vitest";
import { Rebuilder } from "../../src/player/rebuilder";
import { stepsOf } from "../../src/player/timeline";
import { SegmentBuffer } from "../../src/recorder/buffer";
import type { Report, SerializedElement, SnapshotEvent } from "../../src/shared/events";

const el = (id: number, tag: string, attrs = {}, children: SerializedElement[] = []): SerializedElement => ({
  k: "el", id, tag, attrs, children,
});
const snapshotAt = (t: number): SnapshotEvent => ({
  type: "snapshot", t, root: el(1, "html"), viewport: [800, 600], scroll: [0, 0],
});

describe("Rebuilder", () => {
  it("removes anything active from a hand-written malicious report", () => {
    const doc = document.implementation.createHTMLDocument();
    const rebuilder = new Rebuilder(doc);
    rebuilder.load(
      el(1, "html", {}, [
        el(2, "body", { onload: "steal()" }, [
          el(3, "script", { src: "https://evil.example/x.js" }),
          el(4, "SCRIPT"),
          el(5, "iframe", { srcdoc: "<script>steal()</script>" }),
          el(6, "a", { href: "java\nscript:steal()" }),
          el(7, "img", { src: "x", ONERROR: "steal()" }),
          el(8, "link", { rel: "stylesheet", href: "data:text/css,x" }),
          el(9, "meta", { "http-equiv": "refresh", content: "0;url=https://evil.example" }),
        ]),
      ]),
    );
    rebuilder.applyDom({ removes: [], adds: [], attrs: [{ id: 6, name: "onclick", value: "steal()" }], texts: [] });
    const html = doc.documentElement.outerHTML;
    expect(html).not.toMatch(/steal|evil|<script|<iframe|<meta|<link/i);
    expect(doc.querySelectorAll("img")).toHaveLength(1);
  });
});

describe("SegmentBuffer", () => {
  it("drops the oldest segment and always starts with a snapshot", () => {
    const buffer = new SegmentBuffer();
    for (const t of [0, 100, 200]) {
      buffer.startSegment(snapshotAt(t));
      buffer.push({ type: "move", t: t + 1, x: 0, y: 0 });
    }
    expect(buffer.events().map((event) => [event.type, event.t])).toEqual([
      ["snapshot", 100], ["move", 101], ["snapshot", 200], ["move", 201],
    ]);
  });
});

describe("stepsOf", () => {
  it("merges a click and keystrokes in one field, skips changes made by the page and counts from the first event", () => {
    const input = (t: number, id: number, label?: string) => ({ type: "input" as const, t, id, form: {}, label });
    const report: Report = {
      version: 1, id: "a", url: "", startedAt: 0, userAgent: "",
      events: [
        snapshotAt(1000),
        { type: "click", t: 1900, x: 0, y: 0, label: 'field "name"' },
        input(2000, 5, 'field "name"'), input(2100, 5, 'field "name"'), input(2150, 9),
        { type: "click", t: 3000, x: 0, y: 0, label: 'button "Pay"' },
        { type: "error", t: 3010, source: "error", message: "boom" },
      ],
    };
    expect(stepsOf(report)).toEqual([
      { kind: "input", time: 1000, text: 'Changed field "name"' },
      { kind: "click", time: 2000, text: 'Clicked button "Pay"' },
      { kind: "error", time: 2010, text: "boom" },
    ]);
  });
});
