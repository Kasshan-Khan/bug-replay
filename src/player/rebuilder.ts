import type { DomChange, FormState, SerializedElement, SerializedNode } from "../shared/events";
import { INERT_TAGS, isAllowedAttribute, isSafeUrl } from "../shared/sanitize";

const XLINK_NS = "http://www.w3.org/1999/xlink";
const ALLOWED_NS = new Set(["http://www.w3.org/2000/svg", "http://www.w3.org/1998/Math/MathML"]);

/** Rebuilds a recorded page. The recording is untrusted, so everything is sanitised again here. */
export class Rebuilder {
  private nodes = new Map<number, Node>();
  private ids = new WeakMap<Node, number>();
  private pendingScroll: [Element, number, number][] = [];

  constructor(private doc: Document) {}

  load(root: SerializedElement): void {
    this.nodes.clear();
    this.ids = new WeakMap();
    const el = this.build(root);
    if (this.doc.documentElement) this.doc.replaceChild(el, this.doc.documentElement);
    else this.doc.appendChild(el);
    this.applyPendingScroll();
  }

  applyDom(change: DomChange): void {
    for (const id of change.removes) {
      const node = this.nodes.get(id);
      if (!node) continue; // Already gone together with an ancestor.
      node.parentNode?.removeChild(node);
      this.forget(node);
    }
    for (const { parent, next, node } of change.adds) {
      const parentNode = this.nodes.get(parent);
      if (!parentNode) continue;
      const nextNode = next === null ? undefined : this.nodes.get(next);
      parentNode.insertBefore(this.build(node), nextNode?.parentNode === parentNode ? nextNode : null);
    }
    for (const { id, name, value } of change.attrs) {
      const el = this.nodes.get(id) as Element | undefined;
      if (el) this.setAttribute(el, name, value);
    }
    for (const { id, text } of change.texts) {
      const node = this.nodes.get(id);
      if (node) node.nodeValue = text;
    }
    this.applyPendingScroll();
  }

  applyForm(id: number, form: FormState): void {
    const el = this.nodes.get(id);
    if (el) setForm(el as Element, form);
  }

  scrollElement(id: number, x: number, y: number): void {
    const el = this.nodes.get(id) as Element | undefined;
    if (el) scrollInstantly(el, x, y);
  }

  private build(node: SerializedNode): Node {
    const built = this.create(node);
    this.nodes.set(node.id, built);
    this.ids.set(built, node.id);
    return built;
  }

  private create(node: SerializedNode): Node {
    if (node.k === "text") return this.doc.createTextNode(node.text);
    if (node.k === "comment") return this.doc.createComment("");
    if (node.box) return this.createBox(node);
    // An empty <template> is inert and invisible, but still counts for :nth-child().
    if (INERT_TAGS.has(node.tag.toLowerCase())) return this.doc.createElement("template");
    if (node.tag === "link") return this.createLink(node);

    const el = this.createElement(node);
    for (const [name, value] of Object.entries(node.attrs)) this.setAttribute(el, name, value);
    if (node.css !== undefined) el.textContent = node.css;
    for (const child of node.children) el.appendChild(this.build(child));
    if (node.form) setForm(el, node.form); // After the children: a <select> needs its options.
    if (node.scroll) this.pendingScroll.push([el, ...node.scroll]);
    return el;
  }

  private createElement(node: SerializedElement): Element {
    try {
      if (node.ns && ALLOWED_NS.has(node.ns)) return this.doc.createElementNS(node.ns, node.tag);
      return this.doc.createElement(node.tag);
    } catch {
      return this.doc.createElement("div"); // The HTML parser accepts names that createElement() rejects.
    }
  }

  private createBox(node: SerializedElement): Element {
    const [width, height] = node.box!;
    const box = this.doc.createElement("div");
    box.style.cssText =
      `display:inline-block;box-sizing:border-box;width:${Number(width)}px;height:${Number(height)}px;` +
      "background:repeating-linear-gradient(45deg,#d9dce1 0 6px,#eceef1 6px 12px)";
    return box;
  }

  private createLink(node: SerializedElement): Element {
    if (node.css !== undefined) {
      const style = this.doc.createElement("style");
      if (node.attrs.media) style.setAttribute("media", node.attrs.media);
      style.textContent = node.css;
      return style;
    }
    const { rel = "", href = "", media } = node.attrs;
    if (!/\bstylesheet\b/i.test(rel) || !/^https?:/i.test(href) || !isSafeUrl(href)) {
      return this.doc.createElement("template");
    }
    const link = this.doc.createElement("link");
    link.rel = "stylesheet";
    link.href = href;
    if (media) link.media = media;
    return link;
  }

  private setAttribute(el: Element, name: string, value: string | null): void {
    if (value === null || !isAllowedAttribute(name, value)) {
      el.removeAttribute(name);
      return;
    }
    try {
      if (name.startsWith("xlink:")) el.setAttributeNS(XLINK_NS, name, value);
      else el.setAttribute(name, value);
    } catch {
      // The HTML parser accepts attribute names, such as "@click", that setAttribute() rejects.
    }
  }

  private forget(node: Node): void {
    const id = this.ids.get(node);
    if (id !== undefined) this.nodes.delete(id);
    for (let child = node.firstChild; child; child = child.nextSibling) this.forget(child);
  }

  /** Scrolling only works once the element is on the page. */
  private applyPendingScroll(): void {
    for (const [el, x, y] of this.pendingScroll) scrollInstantly(el, x, y);
    this.pendingScroll = [];
  }
}

function setForm(el: Element, form: FormState): void {
  if (form.checked !== undefined) (el as HTMLInputElement).checked = form.checked;
  if (form.value !== undefined && (el as HTMLInputElement).type !== "file") {
    (el as HTMLInputElement).value = form.value;
  }
  if (form.selected) {
    const chosen = new Set(form.selected);
    Array.from((el as HTMLSelectElement).options ?? []).forEach((option, index) => {
      option.selected = chosen.has(index);
    });
  }
}

function scrollInstantly(el: Element, x: number, y: number): void {
  el.scrollTo?.({ left: x, top: y, behavior: "instant" }); // Ignore `scroll-behavior: smooth`.
}
