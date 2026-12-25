import type { DomChange, ReplayEvent, SerializedElement, SerializedNode, SnapshotEvent } from "../shared/events";

/**
 * The recent past: one snapshot and the events since. Each event builds on those before it, so old
 * ones cannot simply be dropped. They are merged into the snapshot instead.
 *
 * Merging has to have the same effect as playing the event, see player.ts and rebuilder.ts. It
 * never changes an event, because reports share those.
 */
export class History {
  private snapshot: SnapshotEvent | undefined;
  private events: ReplayEvent[] = [];
  /** Every node of the snapshot. Empty until the first event is merged. */
  private nodes = new Map<number, { node: SerializedNode; parent: SerializedElement | null }>();
  /** The rest of the work for the oldest event, once that has been started. */
  private unfinished: Iterator<void> | undefined;

  push(event: ReplayEvent): void {
    if (this.snapshot) this.events.push(event);
    else if (event.type === "snapshot") this.snapshot = event;
  }

  get length(): number {
    return this.events.length;
  }

  /** The time of the oldest event that is not merged yet. */
  get oldest(): number {
    return this.events[0]?.t ?? Infinity;
  }

  /** Does a small part of merging the oldest event, so that a large one does not block the page. */
  mergeSome(steps = 100): void {
    const event = this.events[0];
    if (!event) return;
    this.unfinished ??= this.merge(event);
    for (let i = 0; i < steps; i++) {
      if (!this.unfinished.next().done) continue;
      this.unfinished = undefined;
      this.events.shift();
      return;
    }
  }

  mergeOldest(): void {
    do this.mergeSome();
    while (this.unfinished);
  }

  /** Everything from `time` on. */
  since(time: number): ReplayEvent[] {
    while (this.unfinished || this.oldest < time) this.mergeOldest();
    if (!this.snapshot) return [];
    // Nothing happened between the last merged event and `time`, so the snapshot is right for both.
    return [{ ...structuredClone(this.snapshot), t: Math.max(this.snapshot.t, time) }, ...this.events];
  }

  /** Every `yield` is a place to pause. */
  private *merge(event: ReplayEvent): Generator<void> {
    if (event.type === "snapshot") return yield* this.load(event);
    if (!this.nodes.size) yield* this.load(this.snapshot!);
    const snapshot = this.snapshot!;
    snapshot.t = event.t;

    if (event.type === "dom") yield* this.mergeDom(event);
    else if (event.type === "input") {
      const el = this.element(event.id);
      if (el) el.form = event.form;
    } else if (event.type === "scroll") {
      const target = event.id === null ? snapshot : this.element(event.id);
      if (target) target.scroll = [event.x, event.y];
    } else if (event.type === "resize") snapshot.viewport = [event.width, event.height];
  }

  private *load(snapshot: SnapshotEvent): Generator<void> {
    this.nodes.clear();
    const root = this.copy(snapshot.root, null) as SerializedElement;
    this.snapshot = { ...snapshot, root };
    yield* this.copyChildren(snapshot.root, root);
  }

  private *mergeDom(change: DomChange): Generator<void> {
    for (const id of change.removes) {
      const entry = this.nodes.get(id);
      if (!entry) continue; // Already gone together with an ancestor.
      const siblings = entry.parent?.children;
      siblings?.splice(siblings.indexOf(entry.node), 1);
      yield* this.forget(entry.node);
    }
    for (const { parent, next, node } of change.adds) {
      const el = this.element(parent);
      if (!el) continue;
      const before = next === null ? undefined : this.nodes.get(next);
      const index = before?.parent === el ? el.children.indexOf(before.node) : el.children.length;
      const copy = this.copy(node, el);
      el.children.splice(index, 0, copy);
      yield* this.copyChildren(node, copy);
    }
    for (const { id, name, value } of change.attrs) {
      const el = this.element(id);
      if (el && value === null) delete el.attrs[name];
      else if (el && value !== null) el.attrs[name] = value;
      yield;
    }
    for (const { id, text } of change.texts) {
      const node = this.nodes.get(id)?.node;
      if (node?.k === "text") node.text = text;
      yield;
    }
  }

  private element(id: number): SerializedElement | undefined {
    const node = this.nodes.get(id)?.node;
    return node?.k === "el" ? node : undefined;
  }

  /** Without its children. */
  private copy(node: SerializedNode, parent: SerializedElement | null): SerializedNode {
    const copy = node.k === "el" ? { ...node, attrs: { ...node.attrs }, children: [] } : { ...node };
    this.nodes.set(node.id, { node: copy, parent });
    return copy;
  }

  private *copyChildren(from: SerializedNode, to: SerializedNode): Generator<void> {
    const todo = [[from, to]] as [SerializedNode, SerializedNode][];
    for (let pair = todo.pop(); pair; pair = todo.pop()) {
      const [source, target] = pair;
      if (source.k === "el" && target.k === "el") {
        for (const child of source.children) {
          const copy = this.copy(child, target);
          target.children.push(copy);
          if (child.k === "el") todo.push([child, copy]);
        }
      }
      yield;
    }
  }

  private *forget(removed: SerializedNode): Generator<void> {
    const todo = [removed];
    for (let node = todo.pop(); node; node = todo.pop()) {
      this.nodes.delete(node.id);
      if (node.k === "el") for (const child of node.children) todo.push(child);
      yield;
    }
  }
}
