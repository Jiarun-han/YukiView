import { test, expect } from "@playwright/test";

test("First launch has no ledgers, transactions, reports or evaluation cases", async ({
  page,
}) => {
  if (
    process.env.APP_ENV !== "test" ||
    !process.env.YUKIVIEW_TEST_SCHEMA?.startsWith("test_")
  )
    throw Error("Use the isolated test runner");
  await page.goto("/");
  await expect(page).toHaveTitle(/YukiView/);
  await expect(page.locator(".logo")).toHaveText("YukiView");
  await expect(
    page.getByRole("heading", { name: "Start with your own trades." }),
  ).toBeVisible();
  await expect(page.locator(".accounts")).toHaveCount(0);
  await page.getByRole("button", { name: "Use dark theme" }).click();
  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Expand sidebar" }),
  ).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByRole("button", { name: "Expand sidebar" }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390,
  );
  await page
    .getByRole("button", { name: "Create your first portfolio" })
    .click();
  const pane = page.getByRole("dialog");
  await pane.locator('[name="name"]').fill("Empty ledger");
  await pane.locator('[name="broker"]').fill("Local");
  await pane.locator('[name="ledger_code"]').fill("EMPTY");
  await pane.getByRole("button", { name: "Create portfolio" }).click();
  await expect(
    page.getByText("No positions yet.", { exact: false }),
  ).toBeVisible();
  await page.setViewportSize({ width: 1366, height: 850 });
  await page.getByRole("link", { name: "AI review", exact: true }).click();
  await expect(
    page.getByText("No trades in this portfolio yet.", { exact: false }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Use light theme" }).click();
  await page.getByRole("link", { name: "TraceDance", exact: true }).click();
  await expect(page.getByText("Start with a real review")).toBeVisible();
  await page.getByRole("link", { name: "Evidence A/B/C" }).click();
  await expect(page.getByText("No matching candidates")).toBeVisible();
  await page.getByRole("link", { name: "Data pipeline" }).click();
  await expect(page.getByText("Create your first report")).toBeVisible();
  await page.getByRole("link", { name: "Trade history" }).click();
  await expect(page.locator("tbody tr")).toHaveCount(0);
});
