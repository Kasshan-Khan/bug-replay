import { describe, expect, it } from "vitest";
import { describe as describeTarget } from "../../src/recorder/describe";
import { Mirror } from "../../src/recorder/mirror";
import { serialize } from "../../src/recorder/serialize";

/** Everything that would leave the browser for this piece of HTML. */
function record(html: string, prepare?: (root: HTMLElement) => void): string {
  document.body.innerHTML = html;
  prepare?.(document.body);
  return JSON.stringify(serialize(document.body, new Mirror()));
}

describe("what leaves the browser", () => {
  it("masks typed text by default, in the property and in the attribute", () => {
    const typed = (root: HTMLElement) => (root.querySelector("input")!.value = "typed-secret");
    expect(record('<input value="attr-secret">')).not.toContain("secret");
    expect(record("<input>", typed)).not.toContain("secret");
    expect(record("<textarea>area-secret</textarea>")).not.toContain("secret");
    expect(record("<div contenteditable>note-secret</div>")).not.toContain("secret");
  });

  it("records typed text only where the site opts in", () => {
    expect(record('<input data-replay-unmask value="BREW10">')).toContain("BREW10");
    expect(record('<form data-replay-unmask><input value="BREW10"></form>')).toContain("BREW10");
  });

  it("never records passwords, card fields or hidden fields, even when opted in", () => {
    expect(record('<input data-replay-unmask type="password" value="secret">')).not.toContain("secret");
    expect(record('<input data-replay-unmask autocomplete="cc-number" value="4242">')).not.toContain("4242");
    expect(record('<input data-replay-unmask type="hidden" value="csrf-secret">')).not.toContain("secret");
  });

  it("does not reveal how long a password is", () => {
    expect(record('<input type="password" value="abc">')).toContain(`"${"•".repeat(8)}"`);
  });

  it("keeps masking a password after a 'show password' toggle", () => {
    document.body.innerHTML = '<input data-replay-unmask type="password" value="secret">';
    const mirror = new Mirror();
    serialize(document.body, mirror);
    document.querySelector("input")!.type = "text";
    expect(JSON.stringify(serialize(document.body, mirror))).not.toContain("secret");
  });

  it("masks all text and choices inside data-replay-mask", () => {
    const html = `<div data-replay-mask>Ada <img alt="Ada"><a href="mailto:ada@example.com" title="Ada">Ada</a>
      <select><option selected>Ada</option></select><input type="checkbox" checked></div>`;
    const recorded = record(html);
    expect(recorded).not.toMatch(/ada/i);
    expect(recorded).not.toContain('"checked"');
    expect(recorded).not.toContain('"selected"');
  });

  it("records nothing about a blocked element except its size", () => {
    const recorded = record('<div data-replay-block class="secret" title="secret"><p>secret</p></div>');
    expect(recorded).not.toContain("class");
    expect(recorded).not.toMatch(/"secret"/);
    expect(recorded).toContain('"box":[0,0]');
  });

  it("leaves masked text out of step descriptions", () => {
    const label = (html: string) => {
      document.body.innerHTML = html;
      return describeTarget(document.body.querySelector("[data-target]")!);
    };
    expect(label("<button data-target>Remove</button>")).toBe('button "Remove"');
    expect(label("<button data-target data-replay-mask>Ada</button>")).toBe("button");
    expect(label("<button data-target>Hi <b data-replay-mask>Ada</b></button>")).toBe("button");
    expect(label('<input data-target name="email" value="ada@example.com">')).toBe('field "email"');
  });
});
