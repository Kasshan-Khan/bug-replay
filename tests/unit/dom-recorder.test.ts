import { afterEach, describe, expect, it } from "vitest";
import { Rebuilder } from "../../src/player/rebuilder";
import { DomRecorder } from "../../src/recorder/dom-recorder";
import { History } from "../../src/recorder/history";
import { Mirror } from "../../src/recorder/mirror";
import { serialize } from "../../src/recorder/serialize";
import type { ReplayEvent, SerializedElement } from "../../src/shared/events";

const newDocument = () => document.implementation.createHTMLDocument();
let running: DomRecorder | undefined;
afterEach(() => running?.stop());

/** Records `live` and mirrors it into `replay`, the way a report would. */
function mirrorPage(html: string) {
  const live = newDocument();
  live.body.innerHTML = html;
  const replay = newDocument();
  const rebuilder = new Rebuilder(replay);
  const history = new History();
  let t = 0;
  const recorder = new DomRecorder(live, {
    onChange: (change) => {
      history.push({ type: "dom", t: t++, ...change });
      rebuilder.applyDom(JSON.parse(JSON.stringify(change)));
    },
    onRootReplaced: () => start(),
  });
  const start = () => {
    const root = recorder.snapshot();
    history.push({ type: "snapshot", t: t++, root, viewport: [800, 600], scroll: [0, 0] });
    rebuilder.load(root);
  };
  running = recorder;
  start();
  recorder.start();
  return { live, replay, recorder, history };
}

/** The page at the end of a report. */
function replayOf(history: History): string {
  const doc = newDocument();
  const rebuilder = new Rebuilder(doc);
  for (const event of JSON.parse(JSON.stringify(history.since(0))) as ReplayEvent[]) {
    if (event.type === "snapshot") rebuilder.load(event.root);
    else if (event.type === "dom") rebuilder.applyDom(event);
  }
  return outline(doc.documentElement);
}

/** The page a brand-new snapshot would produce: what the replay should look like by now. */
function expected(live: Document): string {
  const doc = newDocument();
  new Rebuilder(doc).load(serialize(live.documentElement, new Mirror()) as SerializedElement);
  return outline(doc.documentElement);
}

/** Like outerHTML, but keeps neighbouring text nodes apart and ignores attribute order. */
function outline(node: Node, depth = 0): string {
  const pad = " ".repeat(depth);
  if (node.nodeType !== 1) return `${pad}${node.nodeName} ${JSON.stringify(node.nodeValue)}\n`;
  const el = node as Element;
  const attrs = Array.from(el.attributes, ({ name, value }) => ` ${name}=${JSON.stringify(value)}`).sort();
  return `${pad}<${el.localName}${attrs.join("")}>\n${Array.from(el.childNodes, (c) => outline(c, depth + 1)).join("")}`;
}

describe("DomRecorder", () => {
  it("handles a node that is added, moved and changed in one batch", () => {
    const { live, replay, recorder } = mirrorPage("<ul></ul><ol></ol>");
    const item = live.createElement("li");
    live.querySelector("ul")!.append(item);
    item.textContent = "moved";
    live.querySelector("ol")!.append(item);
    item.className = "done";
    recorder.flush();
    expect(replay.body.innerHTML).toBe('<ul></ul><ol><li class="done">moved</li></ol>');
  });

  it("handles a new wrapper around an existing node", () => {
    const { live, replay, recorder } = mirrorPage("<p>text</p><hr>");
    const wrapper = live.createElement("div");
    live.body.prepend(wrapper);
    wrapper.append(live.querySelector("p")!);
    recorder.flush();
    expect(replay.body.innerHTML).toBe("<div><p>text</p></div><hr>");
  });

  it("starts over when the root element is replaced", () => {
    const { live, replay, recorder } = mirrorPage("<p>old</p>");
    const html = live.createElement("html");
    html.innerHTML = "<head></head><body><p>new</p></body>";
    live.replaceChild(html, live.documentElement);
    recorder.flush();
    live.querySelector("p")!.append("er");
    recorder.flush();
    expect(replay.body.innerHTML).toBe("<p>newer</p>");
  });

  // Replaying random changes must give the same page as a fresh snapshot.
  it.each(Array.from({ length: 8 }, (_, group) => group))("matches a fresh snapshot after random changes, group %i", (group) => {
    for (let seed = group * 50; seed < group * 50 + 50; seed++) {
      const { live, replay, recorder, history } = mirrorPage("<main><p>one</p><p>two</p></main><footer>end</footer>");
      const change = randomChanges(live, seed);
      for (let batch = 0; batch < 12; batch++) {
        const size = 1 + (seed % 7);
        for (let i = 0; i < size; i++) change();
        recorder.flush();
        expect(outline(replay.documentElement), `seed ${seed}, batch ${batch}`).toBe(expected(live));

        // Merging old changes into the snapshot must not make a difference, nor touch an earlier report.
        const report = history.since(0);
        const before = JSON.stringify(report);
        for (let i = (seed + batch) % 5; i > 0; i--) history.mergeSome(1 + (seed % 6));
        expect(replayOf(history), `seed ${seed}, batch ${batch}, merged`).toBe(expected(live));
        expect(JSON.stringify(report)).toBe(before);
      }
      recorder.stop();
    }
  });
});

function randomChanges(doc: Document, seed: number): () => void {
  // mulberry32: small, seedable, good enough for tests.
  const random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T>(items: T[]): T => items[Math.floor(random() * items.length)]!;
  const detached: Node[] = [];
  const tags = ["div", "p", "span", "ul", "li", "section", "script", "template", "style"];
  const nodes = () => {
    const walker = doc.createTreeWalker(doc.body);
    const found: Node[] = [];
    while (walker.nextNode()) found.push(walker.currentNode);
    return found;
  };
  const elements = () => [doc.body, ...nodes().filter((node) => node.nodeType === 1)] as Element[];
  const insert = (node: Node) => {
    const parent = pick(elements().filter((el) => !node.contains(el)));
    parent.insertBefore(node, pick([null, ...Array.from(parent.childNodes).filter((child) => child !== node)]));
  };
  const create = (): Node => {
    const kind = random();
    if (kind < 0.2) return doc.createTextNode(`text ${Math.floor(random() * 100)}`);
    if (kind < 0.3) return doc.createComment("anchor");
    const el = doc.createElement(pick(tags));
    if (random() < 0.5) el.append(create());
    return el;
  };
  const operations: (() => void)[] = [
    () => insert(create()),
    () => insert(create()),
    () => insert(pick([create(), ...nodes()])), // move
    () => {
      const node = pick([create(), ...nodes()]);
      node.parentNode?.removeChild(node);
      detached.push(node);
    },
    () => insert(detached.length ? detached.splice(Math.floor(random() * detached.length), 1)[0]! : create()),
    () => pick(elements()).setAttribute(pick(["class", "title", "onclick", "data-x"]), `v${Math.floor(random() * 9)}`),
    () => pick(elements()).removeAttribute(pick(["class", "title", "data-x"])),
    () => pick(elements()).toggleAttribute(pick(["data-replay-mask", "data-replay-block", "data-replay-unmask"])),
    () => {
      const texts = nodes().filter((node) => node.nodeType === 3);
      if (texts.length) pick(texts).nodeValue = `changed ${Math.floor(random() * 100)}`;
    },
    () => (pick(elements()).innerHTML = "<b>new</b> content<!--x--><i title='t'>end</i>"),
    () => {
      const el = pick(elements());
      if (el === doc.body) return;
      const wrapper = doc.createElement("section");
      el.replaceWith(wrapper);
      wrapper.append(el);
    },
    () => pick(elements()).append(...Array.from(pick(elements()).childNodes).filter((n) => n.nodeType === 3)),
  ];
  return () => pick(operations)();
}
