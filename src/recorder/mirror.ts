/** Stable ids for DOM nodes. */
export class Mirror {
  private ids = new WeakMap<Node, number>();
  private next = 1;
  /** Last recorded state of each form control, to notice changes that fire no event. */
  readonly forms = new WeakMap<Element, string>();
  /** Elements that have ever been scrolled. Asking every element for its position is slow. */
  readonly scrolled = new WeakSet<Element>();
  /** Last recorded sizes of boxes and lengths of stylesheets, which also change without an event. */
  readonly silent = new WeakMap<Element, string>();

  get(node: Node): number | undefined {
    return this.ids.get(node);
  }

  assign(node: Node): number {
    let id = this.ids.get(node);
    if (id === undefined) {
      id = this.next++;
      this.ids.set(node, id);
    }
    return id;
  }
}
