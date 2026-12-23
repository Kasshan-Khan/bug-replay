import type { DomChange, SerializedElement } from "../shared/events";
import { Mirror } from "./mirror";
import { isPrivacyAttribute, privacyOf } from "./privacy";
import { hidesChildren, isPlaceholder, readAttribute, readText, serialize } from "./serialize";

const ELEMENT = 1;

interface Handlers {
  onChange(change: DomChange): void;
  /** <html> itself was replaced, so a new snapshot is needed. */
  onRootReplaced(): void;
}

/**
 * MutationObserver records arrive late and in batches, so they only tell us which nodes
 * were touched. What gets recorded is the difference between the last batch and the DOM now.
 */
export class DomRecorder {
  readonly mirror = new Mirror();
  private observer: MutationObserver;

  constructor(
    private doc: Document,
    private handlers: Handlers,
    guard: <A extends unknown[]>(fn: (...args: A) => void) => (...args: A) => void = (fn) => fn,
  ) {
    const Observer = (doc.defaultView as (Window & typeof globalThis) | null)?.MutationObserver ?? MutationObserver;
    this.observer = new Observer(guard((records: MutationRecord[]) => this.process(records)));
  }

  start(): void {
    this.observer.observe(this.doc, { childList: true, attributes: true, characterData: true, subtree: true });
  }

  stop(): void {
    this.observer.disconnect();
  }

  flush(): void {
    const records = this.observer.takeRecords();
    if (records.length) this.process(records);
  }

  snapshot(): SerializedElement {
    return serialize(this.doc.documentElement, this.mirror) as SerializedElement;
  }

  isRecorded(node: Node): boolean {
    return this.mirror.get(node) !== undefined && this.locate(node) === "visible";
  }

  private process(records: MutationRecord[]): void {
    const added = new Set<Node>();
    const removed = new Set<Node>();
    const attrs = new Map<Element, Set<string>>();
    const texts = new Set<Node>();

    for (const record of records) {
      const { target } = record;
      if (record.type === "childList") {
        record.removedNodes.forEach((node) => removed.add(node));
        record.addedNodes.forEach((node) => added.add(node));
      } else if (record.type === "characterData") {
        texts.add(target);
      } else if (record.attributeName) {
        // Privacy changed for this subtree, or a stylesheet was swapped: record it again from scratch.
        if (isPrivacyAttribute(record.attributeName) || (target as Element).localName === "link") added.add(target);
        const names = attrs.get(target as Element) ?? new Set();
        attrs.set(target as Element, names.add(record.attributeName));
      }
    }

    const roots = [...added].filter((node) => this.locate(node, added) === "visible");
    if (roots.some((node) => node.parentNode === this.doc && node.nodeType === ELEMENT)) {
      this.handlers.onRootReplaced();
      return;
    }

    const change: DomChange = { removes: [], adds: [], attrs: [], texts: [] };

    // A moved node is removed and added again, which also covers reordering.
    for (const node of new Set([...removed, ...added])) {
      const id = this.mirror.get(node);
      if (id !== undefined) change.removes.push(id);
    }

    // Last in document order first, so the sibling to insert before always exists already.
    roots.sort((a, b) => (a.compareDocumentPosition(b) & 4 /* b follows a */ ? 1 : -1));
    const fresh = new Set<number>();
    for (const node of roots) {
      const parent = this.mirror.get(node.parentNode!);
      if (parent === undefined) continue;
      const next = this.nextRecordedSibling(node);
      const serialized = serialize(node, this.mirror, (id) => fresh.add(id));
      if (serialized) change.adds.push({ parent, next, node: serialized });
    }

    for (const [el, names] of attrs) {
      const id = this.mirror.get(el);
      if (id === undefined || fresh.has(id) || isPlaceholder(el) || !this.isRecorded(el)) continue;
      const privacy = privacyOf(el);
      for (const name of names) change.attrs.push({ id, name, value: readAttribute(el, name, privacy) });
    }

    for (const node of texts) {
      const id = this.mirror.get(node);
      if (id === undefined || fresh.has(id) || !this.isRecorded(node)) continue;
      if (node.nodeType !== 3) continue;
      change.texts.push({ id, text: readText(node, privacyOf(node.parentElement)) });
    }

    if (change.removes.length || change.adds.length || change.attrs.length || change.texts.length) {
      this.handlers.onChange(change);
    }
  }

  private nextRecordedSibling(node: Node): number | null {
    for (let next = node.nextSibling; next; next = next.nextSibling) {
      const id = this.mirror.get(next);
      if (id !== undefined) return id;
    }
    return null;
  }

  /** "nested" means inside another node of `within`, which will bring it along. */
  private locate(node: Node, within?: Set<Node>): "nested" | "hidden" | "visible" {
    let nested = false;
    for (let parent = node.parentNode; parent; parent = parent.parentNode) {
      if (parent === this.doc) return nested ? "nested" : "visible";
      if (parent.nodeType === ELEMENT && hidesChildren(parent as Element)) return "hidden";
      if (within?.has(parent)) nested = true;
    }
    return "hidden";
  }
}
