import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const endpoint = "http://127.0.0.1:5019/api/saved-jobs";
  const headers = { Authorization: "Bearer browser-test-token" };
  const get = async () =>
    (await page.request.get(endpoint, { headers })).json();
  const rows = await get();
  for (const [company, role, nextAction, stage, days] of [
    [
      "Cedar Labs",
      "Software engineering intern",
      "Attach transcript",
      "Blocked",
      1,
    ],
    [
      "Field Notes",
      "Product engineer",
      "Record a one-minute video",
      "In progress",
      3,
    ],
    [
      "Orbit Research",
      "Backend developer",
      "Review answers",
      "Ready to submit",
      5,
    ],
    ["Lakeview Studio", "Frontend engineer", "Select résumé", "Saved", 8],
  ]) {
    const jobLink =
      "https://jobs.example.invalid/" + company.replaceAll(" ", "-");
    if (rows.some((j) => j.details.jobLink === jobLink)) continue;
    const r = await page.request.post(endpoint, {
      headers,
      data: {
        company,
        role,
        jobLink,
        nextAction,
        stage,
        deadline: new Date(Date.now() + days * 86400000)
          .toISOString()
          .slice(0, 10),
        checklist: [
          { label: "Read requirements", done: true },
          { label: nextAction, done: false },
        ],
      },
    });
    assert.equal(r.status(), 200);
  }
  for (const [path, name] of [
    ["dashboard", "dashboard"],
    ["applications?view=finish", "to-finish"],
  ]) {
    await page.goto("http://127.0.0.1:5179/" + path);
    await page.getByText("Cedar Labs", { exact: true }).waitFor();
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const theme of ["light", "dark"]) {
      if ((await page.locator(".app").getAttribute("data-theme")) !== theme)
        await page
          .getByRole("button", {
            name: theme === "dark" ? "Dark mode" : "Light mode",
          })
          .click();
      for (const width of [1440, 768, 390]) {
        await page.setViewportSize({ width, height: 900 });
        await page.evaluate(() => document.fonts.ready);
        assert(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        );
        if (
          (width === 1440 && theme === "light") ||
          (width === 390 && theme === "dark")
        )
          await page.screenshot({
            path:
              "docs/screenshots/" +
              name +
              (width === 1440 ? "-desktop" : "-mobile") +
              ".png",
            fullPage: false,
            animations: "disabled",
          });
      }
    }
  }
} finally {
  await browser.close();
}
