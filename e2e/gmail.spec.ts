import { expect, test } from "@playwright/test";

test("review a synthetic Gmail update and open the existing calendar form", async ({
  page,
}) => {
  const item = {
    id: "email-1",
    account: "jobs@example.test",
    threadId: "thread-1",
    sender: "Recruiting <team@example.test>",
    subject: "Maple Studio interview invitation",
    receivedAt: new Date().toISOString(),
    category: "Interview",
    applicationId: "job-1",
  };
  const job = {
    id: "job-1",
    company: "Maple Studio",
    role: "Engineer",
    status: "Applied",
  };
  let items = [item];
  await page.route(/\/api\/email-updates(?:\/|$)/, async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/count"))
      return route.fulfill({ json: { pending: items.length } });
    if (route.request().method() === "PATCH") {
      expect(route.request().postDataJSON()).toEqual({
        action: "link",
        applicationId: job.id,
      });
      items = [];
      return route.fulfill({ status: 204 });
    }
    return route.fulfill({
      json: {
        connection: { account: item.account, lastSyncedAt: null },
        pending: items.length,
        items,
      },
    });
  });
  await page.route(/\/api\/applications\?/, (route) =>
    route.fulfill({ json: { items: [job], total: 1 } }),
  );
  await page.route("**/api/applications/job-1", (route) =>
    route.fulfill({ json: job }),
  );
  await page.goto("/dashboard");
  await page.getByRole("link", { name: "Email updates (1)" }).click();
  await expect(page.getByText(item.subject)).toBeVisible();
  await page.getByRole("button", { name: "Review", exact: true }).click();
  await expect(
    page.getByRole("checkbox", { name: /Change status/ }),
  ).not.toBeChecked();
  await page.getByRole("button", { name: "Link and schedule" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByRole("dialog").getByLabel("Category")).toHaveValue(
    "Interview",
  );
  await page.keyboard.press("Escape");
  await expect(page.getByText("No emails waiting for review.")).toBeVisible();
});

test("OAuth return exchanges the code once and keeps broader search opt-in", async ({
  page,
}) => {
  let callbacks = 0;
  await page.route("**/api/email-updates**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/callback")) {
      callbacks++;
      expect(route.request().postDataJSON().code).toBe("sample");
      return route.fulfill({ status: 204 });
    }
    return route.fulfill({
      json: {
        connection: callbacks
          ? { account: "jobs@example.test", discovery: false }
          : null,
        items: [],
        pending: 0,
      },
    });
  });
  await page.goto("/email-updates?code=sample&state=synthetic");
  await expect(
    page.getByRole("checkbox", { name: /Search beyond/ }),
  ).not.toBeChecked();
  await expect(page.getByText(/Ready to sync/)).toBeVisible();
  expect(callbacks).toBe(1);
  expect(page.url()).not.toContain("code=");
});

test("prioritizes older requests, filters receipts and keeps sync controls together", async ({
  page,
}) => {
  const items = Array.from({ length: 113 }, (_, i) => ({
    id: "mail-" + i,
    threadId: String(i),
    account: "jobs@example.test",
    sender: "Recruiting <team@example.test>",
    subject:
      i === 112
        ? "Maple Studio interview invitation"
        : i === 111
          ? "Update from Willow"
          : "Application received at Studio " + i,
    category:
      i === 112
        ? "Interview"
        : i === 111
          ? "Hiring update"
          : "Application received",
    receivedAt: new Date(Date.UTC(2026, 11, 25, 0, -i)).toISOString(),
  }));
  await page.route("**/api/email-updates**", (route) =>
    route.fulfill({
      json: {
        connection: {
          account: "jobs@example.test",
          discovery: false,
          lastSyncedAt: "2026-12-25T18:00:00Z",
        },
        pending: items.length,
        items,
      },
    }),
  );
  await page.goto("/dashboard");
  await page
    .locator(".inbox-preview > a")
    .first()
    .filter({ hasText: "Maple Studio" })
    .click();
  await expect(page.locator(".mail-list li").first()).toContainText(
    "Maple Studio",
  );
  await expect(page.locator(".mail-list li")).toHaveCount(15);
  await expect(
    page.getByRole("checkbox", { name: /Search beyond/ }),
  ).not.toBeChecked();
  await expect(page.locator(".mail-scope")).toHaveCSS("flex-direction", "row");
  await page.getByRole("button", { name: /Receipts 111/ }).click();
  await expect(page.getByText("Maple Studio interview invitation")).toHaveCount(
    0,
  );
  await page.getByRole("button", { name: /Show more/ }).click();
  await expect(page.locator(".mail-list li")).toHaveCount(30);
  await page.getByRole("searchbox").fill("Studio 110");
  await expect(page.locator(".mail-list li")).toHaveCount(1);
  await page.getByRole("searchbox").clear();
  await page.getByRole("button", { name: /All 113/ }).click();
  for (const theme of ["light", "dark"]) {
    await page.evaluate((value) => localStorage.setItem("theme", value), theme);
    for (const width of [1440, 768, 390]) {
      await page.setViewportSize({ width, height: 900 });
      for (const path of ["email-updates", "dashboard"]) {
        await page.goto("/" + path);
        await expect(
          page.getByText("Maple Studio interview invitation"),
        ).toBeVisible();
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBeLessThanOrEqual(width);
        await page.screenshot({
          path: "test-results/" + path + "-" + theme + "-" + width + ".png",
        });
      }
    }
  }
});
