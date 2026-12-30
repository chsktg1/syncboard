import { chromium, type Page } from "playwright";
import assert from "node:assert/strict";
import { fixture } from "./fixture.js";

const f = await fixture();
const browser = await chromium.launch();
const errors: string[] = [];
try {
  async function open(url: string) {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 820 },
      permissions: ["clipboard-read", "clipboard-write"],
    });
    page.setDefaultTimeout(5000);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(url);
    await synced(page);
    return page;
  }
  async function synced(p: Page) {
    await p.locator("#status.live").waitFor();
  }
  const a = await open(f.url);
  assert.equal(await a.locator(".item").count(), 9);
  if (process.env.SCREENSHOT)
    await a.screenshot({ path: process.env.SCREENSHOT });
  const b = await open(a.url());
  await a.locator("#people span").nth(1).waitFor();
  await a.locator(".note").first().click();
  await b.locator(".outline").waitFor();
  await b.locator(".cursor").waitFor();
  const card = a.locator(".note").first();
  const bounds = (await card.boundingBox())!;
  await a.mouse.move(bounds.x + 30, bounds.y + 30);
  await a.mouse.down();
  await a.mouse.move(bounds.x + 70, bounds.y + 65, { steps: 5 });
  await a.mouse.up();
  await synced(a);
  await b.waitForFunction(
    (x) => document.querySelector(".note")!.getBoundingClientRect().x > x + 30,
    bounds.x,
  );
  for (const p of [a, b]) await p.click("#status");
  await card.dblclick();
  await a.fill("textarea", "Offline draft");
  await a.keyboard.press("Enter");
  await b.locator(".note").first().click();
  await b.click("[title=Peach]");
  await b.click("#circle");
  await b.fill("textarea", "Orbit");
  await b.keyboard.press("Enter");
  for (const page of [b, a]) {
    await page.click("#status");
    await synced(page);
  }
  for (const p of [a, b]) {
    await p.getByText("Offline draft", { exact: true }).waitFor();
    await p.getByText("Orbit", { exact: true }).waitFor();
    assert.equal(
      await p
        .locator(".note")
        .first()
        .evaluate((n) => getComputedStyle(n).backgroundColor),
      "rgb(255, 187, 165)",
    );
  }
  await a.click("#share");
  await a.click("text=Copy view link");
  await a.getByText("Copied view link").waitFor();
  const viewer = await open(
    await a.evaluate(() => navigator.clipboard.readText()),
  );
  await viewer.getByText("View only").waitFor();
  assert.ok(await viewer.isDisabled("#note"));
  await b.locator(".circle").click();
  await b.click("#delete");
  await viewer.locator(".circle").waitFor({ state: "detached" });
  await viewer.close();
  await a.locator("#people span").nth(2).waitFor({ state: "detached" });
  await a.keyboard.press("Escape");
  await f.restart(async () => {
    await b.getByText("Offline", { exact: true }).waitFor();
    await b.click("#box");
    await b.fill("textarea", "During outage");
    await b.keyboard.press("Enter");
    await b.getByText("Offline · 2", { exact: true }).waitFor();
  });
  await synced(b);
  await a.getByText("During outage", { exact: true }).waitFor();
  await a.reload();
  await synced(a);
  await a.getByText("During outage", { exact: true }).waitFor();
  await a.getByText("Offline draft", { exact: true }).waitFor();
  assert.equal(await a.locator(".circle").count(), 0);
  assert.deepEqual(errors, []);
  console.log(
    "PASS: two editors + viewer; presence, drag, offline merge, add, share, delete, leave, server outage, auto-reconnect, reload",
  );
} finally {
  await browser.close();
  await f.cleanup();
}
