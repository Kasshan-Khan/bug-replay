import { expect, test } from "@playwright/test";
import { DEMO_SERVER } from "../../playwright.config";
import { breakTheShop } from "./support";

test.use({ baseURL: DEMO_SERVER });

test("a visitor of the public demo can break the shop and watch the replay without signing up", async ({ page }) => {
  const problems: string[] = [];
  page.on("console", (message) => {
    if (/content security policy/i.test(message.text())) problems.push(message.text());
  });

  expect((await page.request.head("/")).status()).toBe(200); // What link previews ask for.
  await page.goto("/");
  await page.getByRole("button", { name: "Open the demo shop" }).click();
  await expect(page.getByRole("heading", { name: "Slow Pour" })).toBeVisible();
  await breakTheShop(page, "/shop/");
  await page.getByRole("link", { name: "Watch the replay" }).click();

  await expect(page.getByRole("heading", { level: 1 })).toContainText("Cannot read properties of undefined");
  await expect(page.locator(".replay pre")).toContainText("placeOrder"); // Not a minified name.
  await expect(page.frameLocator(".replay-frame").getByRole("heading", { name: "Slow Pour" })).toBeVisible();
  await expect(page.getByText("Guest")).toBeVisible();

  await page.getByRole("link", { name: "Demo shop" }).click();
  await expect(page.getByRole("heading", { name: "Slow Pour" })).toBeVisible();
  expect(problems).toEqual([]);
});

test("a real account works next to the demo", async ({ page }) => {
  const account = { email: `${Date.now()}@example.test`, password: "correct horse battery" };
  await page.goto("/");
  await page.getByRole("link", { name: "Sign in" }).click();
  await page.getByRole("link", { name: "Create an account" }).click();
  await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible(); // Both pages have the same fields.
  await page.getByLabel("Email").fill(account.email);
  await page.getByLabel("Password").fill(account.password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "New project" })).toBeVisible();
  await expect(page.getByText(account.email)).toBeVisible();

  await page.goto("/demo");
  await page.getByRole("button", { name: "Open the demo shop" }).click();
  await expect(page.getByRole("alert")).toHaveText("Sign out first to try the demo as a guest.");

  await page.goto("/");
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("button", { name: "Open the demo shop" })).toBeVisible();
  await page.getByRole("link", { name: "Sign in" }).click();
  await page.getByLabel("Email").fill(account.email);
  await page.getByLabel("Password").fill(account.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText(account.email)).toBeVisible();
});
