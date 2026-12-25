import { describe, expect, it } from "vitest";
import { History } from "../../src/recorder/history";
import type { SerializedElement } from "../../src/shared/events";

const field: SerializedElement = { k: "el", id: 2, tag: "input", attrs: {}, children: [] };
const page: SerializedElement = { k: "el", id: 1, tag: "html", attrs: {}, children: [field] };

function newHistory(): History {
  const history = new History();
  history.push({ type: "snapshot", t: 0, root: structuredClone(page), viewport: [800, 600], scroll: [0, 0] });
  return history;
}

// Changes of the page itself are covered by the random changes in dom-recorder.test.ts.
describe("History", () => {
  it("starts exactly at the time asked for", () => {
    const history = newHistory();
    for (const t of [10, 100, 200]) history.push({ type: "move", t, x: 0, y: 0 });
    const times = (since: number) => history.since(since).map(({ type, t }) => `${type} ${t}`);
    expect(times(-500)).toEqual(["snapshot 0", "move 10", "move 100", "move 200"]);
    expect(times(50)).toEqual(["snapshot 50", "move 100", "move 200"]);
    expect(times(5_000)).toEqual(["snapshot 5000"]);
  });

  it("merges form values, scrolling and the window size, and ignores nodes it does not know", () => {
    const history = newHistory();
    history.push({ type: "input", t: 1, id: 2, form: { value: "a" }, label: "field" });
    history.push({ type: "input", t: 2, id: 2, form: { value: "ab" } });
    history.push({ type: "scroll", t: 3, id: 2, x: 0, y: 30 });
    history.push({ type: "scroll", t: 4, id: null, x: 0, y: 400 });
    history.push({ type: "resize", t: 5, width: 400, height: 300 });
    history.push({ type: "input", t: 6, id: 99, form: {} });
    history.push({ type: "scroll", t: 7, id: 99, x: 1, y: 1 });
    history.push({ type: "dom", t: 8, removes: [99], adds: [{ parent: 99, next: null, node: field }], attrs: [], texts: [] });
    expect(history.since(100)).toEqual([
      {
        type: "snapshot",
        t: 100,
        root: { ...page, children: [{ ...field, form: { value: "ab" }, scroll: [0, 30] }] },
        viewport: [400, 300],
        scroll: [0, 400],
      },
    ]);
  });
});
