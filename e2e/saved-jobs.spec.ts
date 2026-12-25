import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
test("unfinished jobs stay private and convert once after confirmation", async ({
  page,
  browser,
}) => {
  const owner = randomUUID(),
    headers = { "x-browser-test-user": owner };
  await page.setExtraHTTPHeaders(headers);
  const endpoint = "http://127.0.0.1:5019/api/";
  const auth = { ...headers, Authorization: "Bearer browser-test-token" };
  const job = {
    company: "Cascade Robotics",
    role: "Software intern",
    jobLink: "https://app.joinhandshake.com/jobs/12345",
  };
  await page.goto("/applications?view=finish");
  await page.getByRole("button", { name: /Save a job/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Company").fill(job.company);
  await dialog.getByLabel("Position").fill(job.role);
  await dialog.getByLabel("Original job URL").fill(job.jobLink);
  await dialog.getByText("Add task").click();
  await dialog.getByLabel("Task", { exact: true }).fill("Request transcript");
  await dialog.getByText("Save job", { exact: true }).click();
  await expect(page.getByText("Request transcript")).toBeVisible();
  expect(
    (
      await page.request.post(endpoint + "saved-jobs", {
        headers: auth,
        data: job,
      })
    ).status(),
  ).toBe(409);
  expect(
    await (
      await page.request.get(endpoint + "saved-jobs", {
        headers: { ...auth, "x-browser-test-user": randomUUID() },
      })
    ).json(),
  ).toEqual([]);
  const stats = async () =>
    (
      await (
        await page.request.get(endpoint + "dashboard", { headers: auth })
      ).json()
    ).total;
  expect(await stats()).toBe(0);
  const second = await browser.newPage({ extraHTTPHeaders: headers });
  await second.goto("http://127.0.0.1:5179/dashboard");
  await second.getByRole("link", { name: /Continue →/ }).click();
  await second.getByLabel("I confirm").check();
  await second.getByLabel("Applied date").fill("2026-12-25");
  await second.getByText("Record as Applied").click();
  await expect(second.getByRole("dialog")).toHaveCount(0);
  expect(await stats()).toBe(1);
  await second.close();
  await page.reload();
  await expect(page.getByText(/Save a job here/)).toBeVisible();
});
