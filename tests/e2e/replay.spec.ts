import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test, type Page } from "@playwright/test";
import { SHOP } from "../../playwright.config";
import { DEMO } from "../../server/demo-account";
import type { startRecorder } from "../../src/recorder/index";
import type { SerializedNode, SnapshotEvent } from "../../src/shared/events";
import { breakTheShop, countReports, EMAIL, newProject, onlyRecording } from "./support";

declare const BugReplay: { startRecorder: typeof startRecorder };

const replayFrame = (page: Page) => page.frameLocator(".replay-frame");

test("a bug in the shop can be watched in the dashboard, exactly as the user saw it", async ({ page }) => {
  const blocked: string[] = [];
  page.on("console", (message) => {
    if (/content security policy/i.test(message.text())) blocked.push(message.text());
  });

  await breakTheShop(page);
  const cartText = await page.locator(".cart").innerText();
  const cartBox = await page.locator(".cart").boundingBox();

  await page.getByRole("link", { name: "Watch the replay" }).click();
  await page.getByLabel("Email").fill(DEMO.email);
  await page.getByLabel("Password").fill(DEMO.password);
  await page.getByRole("button", { name: "Sign in" }).click();

  await expect(page.getByRole("heading", { level: 1 })).toContainText("Cannot read properties of undefined");
  await expect(page.locator(".replay pre")).toContainText("placeOrder");
  await expect(replayFrame(page).getByRole("heading", { name: "Slow Pour" })).toBeVisible(); // Not a blank page.
  await expect(page.locator(".steps button")).toContainText([
    /Clicked button "Add Gooseneck kettle"/,
    /Clicked button "Add Stoneware mug"/,
    /Changed field "Discount code"/,
    /Clicked button "Apply"/,
    /Clicked button "Remove Gooseneck kettle"/,
    /Changed field "name"/,
    /Changed field "email"/,
    /Changed checkbox "gift"/,
    /Clicked button "Place order"/,
    /Cannot read properties of undefined/,
  ]);

  // At the error, the replayed page has the same text and the same layout as the real one.
  await page.locator(".steps .error").click();
  const replay = replayFrame(page);
  expect(await replay.locator(".cart").innerText()).toBe(cartText);
  const replayedBox = await replay.locator(".cart").evaluate((el) => {
    const { x, y, width, height } = el.getBoundingClientRect();
    return { x, y, width, height };
  });
  for (const side of ["x", "y", "width", "height"] as const) {
    expect(Math.abs(replayedBox[side] - cartBox![side]), side).toBeLessThan(1);
  }
  await expect(replay.locator('[name="coupon"]')).toHaveValue("BREW10");
  await expect(replay.locator('[name="gift"]')).toBeChecked();
  await expect(replay.locator('[name="email"]')).toHaveValue("•".repeat(EMAIL.length));

  // Seeking backwards undoes changes; playing to the end applies them again.
  await page.locator(".steps button").nth(1).click();
  await expect(replay.locator(".lines")).toContainText("Gooseneck kettle");
  await page.getByLabel("Speed").selectOption("4");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect(replay.locator('[name="gift"]')).toBeChecked();
  await expect(replay.locator(".lines")).not.toContainText("Gooseneck kettle");
  expect(blocked).toEqual([]);
});

test("a new user can set up a project, get a bug, resolve it and see it come back", async ({ page }) => {
  await page.goto("/signup");
  await page.getByLabel("Email").fill(`new-${Date.now()}@example.test`);
  await page.getByLabel("Password").fill("correct horse battery");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByLabel("Name").fill("My shop");
  await page.getByRole("button", { name: "Create project" }).click();

  // A plain website with nothing but the tag that the setup page shows. It has to be really served:
  // Chrome does not let pages made up by the test tool load scripts from this computer.
  const snippet = await page.locator("pre").innerText();
  const website = createServer((_request, response) => {
    response.setHeader("content-type", "text/html");
    response.end(`<!doctype html><head>${snippet}</head><button onclick="missingFunction()">Break</button>`);
  });
  await new Promise<void>((resolve) => website.listen(0, "localhost", resolve));
  const address = `http://localhost:${(website.address() as AddressInfo).port}`;

  const origins = page.getByLabel(/One address per line/);
  await origins.fill("shop.example/path");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("should look like https://shop.example")).toBeVisible();
  await origins.fill(address);
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();

  const visitor = await page.context().newPage();
  const breakPage = async () => {
    await visitor.goto(address);
    const answer = visitor.waitForResponse((response) => response.url().includes("/api/ingest/"));
    await visitor.getByRole("button", { name: "Break" }).click();
    expect((await answer).status()).toBe(202);
  };
  await breakPage();

  await page.getByRole("link", { name: "Bug Replay" }).click();
  await page.getByRole("link", { name: /missingFunction is not defined/ }).click();
  await page.getByRole("button", { name: "Mark as resolved" }).click();
  await expect(page.getByRole("button", { name: "Reopen" })).toBeVisible();
  await page.getByRole("link", { name: "Bug Replay" }).click();
  await expect(page.getByText("No open issues.")).toBeVisible();
  await page.getByRole("link", { name: "Resolved" }).click();
  await expect(page.getByRole("link", { name: /missingFunction/ })).toBeVisible();

  await breakPage();
  await page.getByRole("link", { name: "Open", exact: true }).click();
  await expect(page.getByRole("link", { name: /missingFunction/ })).toContainText(/Came back.*2 reports/);

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Sign in to Bug Replay" })).toBeVisible();
  website.close();
});

test("a user can delete an issue and a project, but not by accident", async ({ page }) => {
  const project = await newProject(page);
  await breakTheShop(page, project.shop);
  await onlyRecording(page, project.id);
  await page.goto(`/projects/${project.id}`);
  await page.getByRole("link", { name: /Cannot read properties/ }).click();

  page.once("dialog", (dialog) => dialog.dismiss());
  await page.getByRole("button", { name: "Delete" }).click();
  expect(await countReports(page, project.id)).toBe(1);

  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByText("No open issues.")).toBeVisible();

  await page.getByRole("link", { name: "Setup", exact: true }).click();
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Delete project" }).click();
  await expect(page.getByRole("heading", { name: "New project" })).toBeVisible();
});

test("warns before the storage of an account is full", async ({ page }) => {
  await newProject(page);
  let used = 39_000_000;
  await page.route("**/api/storage", (route) => route.fulfill({ json: { used, limit: 50_000_000, serverFull: false } }));
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Issues" })).toBeVisible();
  await expect(page.getByText(/Your storage is/)).toHaveCount(0);
  used = 46_000_000;
  await page.reload();
  await expect(page.getByText(/Your storage is 92% full/)).toBeVisible();
});

test("a report never contains what the user typed into unapproved fields", async ({ page }) => {
  const project = await newProject(page);
  await breakTheShop(page, project.shop);
  const recording = JSON.stringify(await onlyRecording(page, project.id));
  expect(recording).toContain("BREW10");
  expect(recording).not.toContain(EMAIL);
  expect(recording).not.toContain("Lovelace");
});

test("sends nothing when nothing breaks, and still reports when the user leaves at once", async ({ page }) => {
  const project = await newProject(page);
  await page.goto(project.shop);
  await page.getByRole("button", { name: "Add Stoneware mug" }).click();
  await page.goto("about:blank");
  expect(await countReports(page, project.id)).toBe(0);

  await breakTheShop(page, project.shop);
  await page.goto("about:blank"); // Before the recorder's timer has fired.
  const recording = await onlyRecording(page, project.id);
  expect(recording.events.at(-1)!.type).toBe("error");
});

test("delivers a report on the next visit when the server could not be reached", async ({ page }) => {
  const project = await newProject(page);
  await page.route("**/api/ingest/**", (route) => route.abort());
  const failed = page.waitForEvent("requestfailed");
  await breakTheShop(page, project.shop);
  await failed;
  await page.unroute("**/api/ingest/**");
  expect(await countReports(page, project.id)).toBe(0);

  await page.goto(project.shop);
  await onlyRecording(page, project.id);
  await page.reload();
  expect(await countReports(page, project.id)).toBe(1);
});

test("says in the console why a report was refused", async ({ page }) => {
  const hint = page.waitForEvent("console", (message) => message.text().startsWith("[bug-replay]"));
  await breakTheShop(page, `${SHOP}/?key=pk_unknown`);
  expect((await hint).text()).toBe("[bug-replay] The report was refused: There is no project with this key.");
});

test("records form values and scrolling that no event has announced yet", async ({ page }) => {
  const project = await newProject(page);
  await page.setViewportSize({ width: 900, height: 400 });
  await page.goto(project.shop);
  await page.getByLabel("Discount code").fill("OLD");
  await page.evaluate(() => {
    setTimeout(() => {
      document.querySelector<HTMLInputElement>('[name="coupon"]')!.value = "SETBYCODE";
      scrollTo(0, 150);
      throw new Error("test error");
    });
  });
  await onlyRecording(page, project.id);
  await page.goto("/");
  await page.getByRole("link", { name: /test error/ }).click();
  await page.locator(".steps .error").click();
  await expect(replayFrame(page).locator('[name="coupon"]')).toHaveValue("SETBYCODE");
  const scrollY = () => page.locator(".replay-frame").evaluate((el) => (el as HTMLIFrameElement).contentWindow!.scrollY);
  await expect.poll(scrollY).toBe(150);
});

test("merging old changes gives the same page as a fresh snapshot", async ({ page }) => {
  await page.goto(SHOP);
  const { merged, fresh } = await page.evaluate(async () => {
    const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
    const add = <K extends keyof HTMLElementTagNameMap>(tag: K, parent: Element = document.body) =>
      parent.appendChild(document.createElement(tag));
    const addList = () => {
      const list = add("div");
      list.style.cssText = "height: 50px; overflow: auto";
      list.innerHTML = "<p>line</p>".repeat(20);
      return list;
    };
    const click = (selector: string) => document.querySelector<HTMLElement>(selector)!.click();

    const scrolledBefore = addList();
    scrolledBefore.scrollTop = 40;
    const recorder = BugReplay.startRecorder({ onReport() {}, keepMs: 0 });

    click("[data-add=kettle]");
    click("[data-add=mug]");
    click("[data-remove=kettle]");
    addList().scrollTop = 60;
    const select = add("select");
    select.multiple = true;
    select.innerHTML = "<option>One<option selected>Two<option>Three";
    const frame = add("iframe");
    const blocked = add("div");
    blocked.dataset.replayBlock = "";
    const rules = add("style", document.head);
    const sheet = add("link", document.head);
    sheet.rel = "stylesheet";
    sheet.href = URL.createObjectURL(new Blob([".late { color: teal }"], { type: "text/css" }));
    await wait(300);

    // None of these is a DOM change that the recorder could be told about.
    document.querySelector<HTMLInputElement>("[name=coupon]")!.value = "BY CODE";
    document.querySelector<HTMLInputElement>("[name=gift]")!.checked = true;
    select.options[2]!.selected = true;
    rules.sheet!.insertRule(".by-script { color: red }");
    frame.style.width = "123px";
    blocked.innerHTML = "<p>private</p>".repeat(5);
    scrollTo(0, 80);
    await wait(1_500);

    const snapshotOf = ({ capture }: typeof recorder) => capture().events[0] as SnapshotEvent;
    snapshotOf(recorder);
    await wait(50);
    return { merged: snapshotOf(recorder), fresh: snapshotOf(BugReplay.startRecorder({ onReport() {} })) };
  });

  expect(withoutIds(merged.root)).toEqual(withoutIds(fresh.root));
  expect([merged.viewport, merged.scroll]).toEqual([fresh.viewport, fresh.scroll]);
  const text = JSON.stringify(merged);
  for (const part of ["BY CODE", ".by-script", ".late", '"scroll":[0,40]', '"scroll":[0,60]', '"scroll":[0,80]']) {
    expect(text).toContain(part);
  }
});

function withoutIds(node: SerializedNode): unknown {
  const { id: _id, ...rest } = node;
  return node.k === "el" ? { ...rest, children: node.children.map(withoutIds) } : rest;
}
