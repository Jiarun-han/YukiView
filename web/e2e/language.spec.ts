import { test, expect } from "@playwright/test";

test("Language choice survives refresh and never invokes the review provider", async ({
  page,
}) => {
  if (
    process.env.APP_ENV !== "test" ||
    !process.env.YUKIVIEW_TEST_SCHEMA?.startsWith("test_")
  )
    throw Error("Use the isolated test runner");
  const writes: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().includes("/insights/"))
      writes.push(r.url());
  });
  await page.goto("/#/portfolios");
  await expect(
    page.getByRole("button", { name: "New portfolio", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "切换到中文" }).click();
  await expect(
    page.getByRole("button", { name: "新建组合", exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
  await page.getByRole("button", { name: "Switch to English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(
    page.getByRole("button", { name: "New portfolio", exact: true }),
  ).toBeVisible();
  await expect(page).toHaveURL(/#\/portfolios$/);
  expect(writes).toEqual([]);
});
