import { expect, type Page } from '@playwright/test';

/** In-page navigation preserves the unlocked vault and pending signing work. */
export async function openSharedTask(page: Page, anchor: string) {
  // Right after a wallet opens, the page may still rewrite its own URL
  // (?wallet=…) and drop a hash set a moment earlier: set it until it sticks.
  await expect
    .poll(
      async () => {
        await page.evaluate((value) => {
          if (window.location.hash !== `#${value}`) window.location.hash = value;
        }, anchor);
        return page.url();
      },
      { timeout: 20_000 },
    )
    .toMatch(new RegExp(`#${anchor}$`));
}

export async function openSharedDetails(page: Page, summary: string) {
  const control = page.locator('summary').filter({ hasText: summary }).first();
  const details = control.locator('..');
  if (!(await details.evaluate((element) => (element as HTMLDetailsElement).open))) await control.click();
}
