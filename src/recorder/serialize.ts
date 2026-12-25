import type { FormState, SerializedElement, SerializedNode } from "../shared/events";
import { INERT_TAGS, isAllowedAttribute } from "../shared/sanitize";
import type { Mirror } from "./mirror";
import { isBlocked, isPrivacyAttribute, maskInputValue, maskText, privacyOf, type Privacy } from "./privacy";

const HTML_NS = "http://www.w3.org/1999/xhtml";
const ELEMENT = 1;
const TEXT = 3;
const COMMENT = 8;

/** Attributes that carry readable text, masked together with the text around them. */
const TEXT_ATTRS = new Set(["title", "alt", "placeholder", "aria-label", "aria-description", "label"]);

/** These reject bullet characters, so a masked one is replayed as a text field. */
const STRICT_TYPES = new Set(["number", "date", "time", "datetime-local", "month", "week"]);

export function isPlaceholder(el: Element): boolean {
  return INERT_TAGS.has(el.localName) || isBlocked(el);
}

export function hidesChildren(el: Element): boolean {
  return isPlaceholder(el) || el.localName === "textarea";
}

/** Elements with a state that neither a DOM change nor an event announces. */
export const SILENT = "link,style,iframe,[data-replay-block]";

export function silentState(el: Element): string {
  return hasBox(el) ? readBox(el).join() : String(readRules(el)?.length);
}

export function serialize(node: Node, mirror: Mirror, onVisit?: (id: number) => void): SerializedNode | null {
  const parent = node.parentElement;
  return visit(node, privacyOf(parent));

  function visit(current: Node, inherited: Privacy): SerializedNode | null {
    if (current.nodeType !== ELEMENT && current.nodeType !== TEXT && current.nodeType !== COMMENT) return null;
    const id = mirror.assign(current);
    onVisit?.(id);
    if (current.nodeType === COMMENT) return { k: "comment", id };
    if (current.nodeType === TEXT) return { k: "text", id, text: readText(current, inherited) };
    return visitElement(current as Element, id, inherited);
  }

  function visitElement(el: Element, id: number, inherited: Privacy): SerializedElement {
    const out: SerializedElement = { k: "el", id, tag: el.localName, attrs: {}, children: [] };
    if (el.namespaceURI && el.namespaceURI !== HTML_NS) out.ns = el.namespaceURI;

    if (hasBox(el)) out.box = readBox(el);
    if (out.box || out.tag === "link" || out.tag === "style") mirror.silent.set(el, silentState(el));
    if (isPlaceholder(el)) return out;

    const names = el.getAttributeNames();
    const privacy = names.some(isPrivacyAttribute) ? privacyOf(el) : inherited;
    for (const name of names) {
      const value = readAttribute(el, name, privacy);
      if (value !== null) out.attrs[name] = value;
    }

    const css = readStylesheet(el);
    if (css !== undefined) out.css = css;
    const form = readForm(el, privacy);
    if (form) {
      out.form = form;
      mirror.forms.set(el, JSON.stringify(form));
    }
    if (mirror.scrolled.has(el)) out.scroll = [Math.round(el.scrollLeft), Math.round(el.scrollTop)];

    if (!hidesChildren(el)) {
      for (let child = el.firstChild; child; child = child.nextSibling) {
        const serialized = visit(child, privacy);
        if (serialized) out.children.push(serialized);
      }
    }
    return out;
  }
}

export function readText(node: Node, privacy: Privacy): string {
  const text = node.nodeValue ?? "";
  if (node.parentElement?.localName === "style") return absolutizeCss(text, node.baseURI);
  return privacy === "mask" ? maskText(text) : text;
}

export function readAttribute(el: Element, name: string, privacy: Privacy): string | null {
  const value = el.getAttribute(name);
  if (value === null || !isAllowedAttribute(name, value)) return null;

  if (el.localName === "input") {
    // Frameworks mirror what the user types into this attribute.
    if (name === "value") return maskInputValue(el, value, privacy);
    if (name === "type" && STRICT_TYPES.has(value.toLowerCase()) && privacy !== "unmask") return "text";
    if (name === "checked" && privacy === "mask") return null;
  }
  if (privacy === "mask") {
    if (TEXT_ATTRS.has(name)) return maskText(value);
    if (name === "href" && el.localName === "a") return "#"; // mailto:, tel:, profile links
    if (name === "selected" && el.localName === "option") return null;
  }

  if (name === "style") return absolutizeCss(value, el.baseURI);
  if (name === "srcset") return absolutizeSrcset(value, el.baseURI);
  if (name === "src" || name === "poster") return absolutize(value, el.baseURI);
  // An SVG href such as "#icon" points into the same document and must stay relative.
  if (name === "href" && !value.startsWith("#")) return absolutize(value, el.baseURI);
  return value;
}

export function readForm(el: Element, privacy: Privacy): FormState | undefined {
  if (el.localName === "input") {
    const input = el as HTMLInputElement;
    if (input.type === "checkbox" || input.type === "radio") {
      return privacy === "mask" ? undefined : { checked: input.checked };
    }
    if (input.type === "file" || input.type === "image") return undefined;
    return { value: maskInputValue(input, input.value, privacy) };
  }
  if (el.localName === "textarea") {
    return { value: maskInputValue(el, (el as HTMLTextAreaElement).value, privacy) };
  }
  if (el.localName === "select" && privacy !== "mask") {
    const select = el as HTMLSelectElement;
    if (!select.multiple) return { selected: select.selectedIndex < 0 ? [] : [select.selectedIndex] };
    const options = Array.from(select.options);
    return { selected: options.flatMap((option, index) => (option.selected ? [index] : [])) };
  }
  return undefined;
}

function hasBox(el: Element): boolean {
  return el.localName === "iframe" || isBlocked(el);
}

function readBox(el: Element): [number, number] {
  const { width, height } = el.getBoundingClientRect();
  return [Math.round(width), Math.round(height)];
}

/** Undefined when the player can do without them, or has to load them itself. */
function readRules(el: Element): CSSRuleList | undefined {
  const isLink = el.localName === "link";
  // CSS-in-JS libraries insert rules without text, leaving the <style> looking empty.
  const isEmptyStyle = el.localName === "style" && !el.textContent?.trim();
  if (!isLink && !isEmptyStyle) return undefined;

  const sheet = (el as HTMLLinkElement | HTMLStyleElement).sheet;
  if (!sheet) return undefined;
  // Just after `href` changes, `sheet` is still the old one. Let the player load the new URL.
  if (isLink && sheet.href !== (el as HTMLLinkElement).href) return undefined;
  try {
    return sheet.cssRules;
  } catch {
    return undefined; // Cross-origin sheet: unreadable, so the player loads it by URL.
  }
}

function readStylesheet(el: Element): string | undefined {
  const rules = readRules(el);
  if (!rules) return undefined;
  const css = Array.from(rules, (rule) => rule.cssText).join("\n");
  return absolutizeCss(css, (el as HTMLLinkElement).sheet?.href ?? el.baseURI);
}

function absolutize(url: string, base: string): string {
  try {
    return new URL(url.trim(), base).href;
  } catch {
    return url;
  }
}

function absolutizeCss(css: string, base: string): string {
  return css.replace(/url\(\s*(['"]?)(?!data:|#)([^'")]+)\1\s*\)/gi, (_match, quote: string, url: string) => {
    return `url(${quote}${absolutize(url, base)}${quote})`;
  });
}

function absolutizeSrcset(srcset: string, base: string): string {
  return srcset.replace(/(^|,\s+)([^\s,]+)/g, (_match, lead: string, url: string) => lead + absolutize(url, base));
}
