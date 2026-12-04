const { test, expect } = require('@playwright/test');

test('form submission', async ({ page }) => {
  const url = process.env.OG_TEST_URL;
  if (!url) throw new Error('Set OG_TEST_URL to the form under test');
  await page.goto(url);
  await page.getByLabel("Weekly digest", { exact: true }).setChecked(true);
  await page.getByRole('button', { name: "Save preferences", exact: true }).click();
  await expect(page.getByRole('status')).toHaveText("Preferences saved");
});
