import { expect, test, type Page } from '@playwright/test';

test.skip(
  process.env.CHAMELO_MOTION_E2E !== '1',
  'Use the isolated landing-motion configuration',
);

const runtimeErrors = new WeakMap<Page, string[]>();
test.beforeEach(({ page }) => {
  const errors: string[] = [];
  runtimeErrors.set(page, errors);
  page.on('pageerror', (error) => errors.push(error.message));
});
test.afterEach(({ page }) => expect(runtimeErrors.get(page)).toEqual([]));

async function device(
  page: Page,
  {
    saveData = false,
    noWebGL = false,
  }: { saveData?: boolean; noWebGL?: boolean } = {},
) {
  await page.route('**/v1/**', (route) => route.abort());
  await page.addInitScript(
    ({ saveData, noWebGL }) => {
      Object.defineProperty(navigator, 'hardwareConcurrency', {
        configurable: true,
        value: 8,
      });
      Object.defineProperty(navigator, 'deviceMemory', {
        configurable: true,
        value: 8,
      });
      const connection = new EventTarget();
      Object.assign(connection, { saveData, effectiveType: '4g' });
      Object.defineProperty(navigator, 'connection', {
        configurable: true,
        value: connection,
      });
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (
        this: HTMLCanvasElement,
        type: string,
        options?: unknown,
      ) {
        if (type.includes('webgl')) {
          if (noWebGL) return null;
          // Permit software rendering in this test; production keeps its caveat guard.
          options = {
            ...(options as object),
            failIfMajorPerformanceCaveat: false,
          };
        }
        return original.call(
          this,
          type as '2d',
          options as CanvasRenderingContext2DSettings,
        );
      } as typeof original;
      const tracked = window as Window & { drawCount?: number };
      tracked.drawCount = 0;
      const draw = WebGL2RenderingContext.prototype.drawElements;
      WebGL2RenderingContext.prototype.drawElements = function (...args) {
        tracked.drawCount = (tracked.drawCount ?? 0) + 1;
        return draw.apply(this, args);
      };
    },
    { saveData, noWebGL },
  );
}

async function open(page: Page) {
  await page.goto('/onboarding');
  await expect(
    page.getByRole('heading', {
      name: 'Your keys. Your call.',
      exact: true,
    }),
  ).toBeVisible();
}

test('reduced motion uses readable static content and working dashboard tabs', async ({
  page,
}) => {
  await device(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  await expect(page.locator('[data-enhanced-motion]')).toHaveAttribute(
    'data-enhanced-motion',
    'false',
  );
  await expect(page.locator('[data-scene-state]')).toHaveAttribute(
    'data-scene-state',
    'fallback',
  );
  await expect(page.locator('canvas')).toHaveCount(0);
  await expect(page.locator('html')).not.toHaveClass(/lenis/);
  const tabs = page.getByRole('tablist', { name: 'Illustrative wallet type' });
  await tabs.getByRole('tab', { name: 'Shared wallet' }).click();
  await expect(page.getByRole('tabpanel')).toContainText('0.1800');
  await expect(page.getByRole('tabpanel')).toContainText('2 of 3');
  await tabs.getByRole('tab', { name: 'Shared wallet' }).press('Home');
  await expect(
    tabs.getByRole('tab', { name: 'Individual wallet' }),
  ).toBeFocused();
  await expect(page.getByRole('tabpanel')).toContainText('0.4200');
});

test('phone uses a static fallback without pinning or document overflow', async ({
  page,
}) => {
  await device(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await expect(page.locator('[data-enhanced-motion]')).toHaveAttribute(
    'data-enhanced-motion',
    'false',
  );
  await expect(page.locator('canvas, .pin-spacer')).toHaveCount(0);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page
    .getByRole('link', { name: 'Create a new wallet', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Before you start' }),
  ).toBeVisible();
});

test('data-saving desktop avoids the optional scene and smooth-scrolling runtime', async ({
  page,
}) => {
  await device(page, { saveData: true });
  await open(page);
  await expect(page.locator('[data-enhanced-motion]')).toHaveAttribute(
    'data-enhanced-motion',
    'false',
  );
  await expect(page.locator('canvas, .pin-spacer')).toHaveCount(0);
  await expect(page.locator('html')).not.toHaveClass(/lenis/);
});

test('capable desktop caps DPR, pauses off-screen, resumes and recovers from context loss', async ({
  page,
}) => {
  await device(page);
  await open(page);
  const scene = page.locator('[data-scene-state]');
  await scene.scrollIntoViewIfNeeded();
  await expect(scene).toHaveAttribute('data-scene-state', 'active');
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as Window & { drawCount?: number }).drawCount,
      ),
    )
    .toBeGreaterThan(0);
  const ratio = await page
    .locator('canvas')
    .evaluate((canvas: HTMLCanvasElement) => canvas.width / canvas.clientWidth);
  expect(ratio).toBeLessThanOrEqual(2.01);
  await page.evaluate(() => scrollTo(0, 0));
  await expect(scene).toHaveAttribute('data-scene-state', 'paused');
  await page.waitForTimeout(300);
  const paused = await page.evaluate(
    () => (window as Window & { drawCount?: number }).drawCount,
  );
  await page.waitForTimeout(500);
  expect(
    await page.evaluate(
      () => (window as Window & { drawCount?: number }).drawCount,
    ),
  ).toBe(paused);
  await scene.scrollIntoViewIfNeeded();
  await expect(scene).toHaveAttribute('data-scene-state', 'active');
  await page.locator('canvas').evaluate((canvas: HTMLCanvasElement) => {
    canvas
      .getContext('webgl2')
      ?.getExtension('WEBGL_lose_context')
      ?.loseContext();
  });
  await expect(scene).toHaveAttribute('data-scene-state', 'fallback');
  await expect(page.locator('canvas')).toHaveCount(0);
  await expect(
    page.getByRole('link', { name: 'Create a new wallet', exact: true }),
  ).toBeVisible();
});

test('unavailable WebGL preserves the illustration and onboarding links', async ({
  page,
}) => {
  await device(page, { noWebGL: true });
  await open(page);
  await page.locator('[data-scene-state]').scrollIntoViewIfNeeded();
  await expect(page.locator('[data-scene-state]')).toHaveAttribute(
    'data-scene-state',
    'fallback',
  );
  await expect(page.locator('canvas')).toHaveCount(0);
  await page
    .getByRole('link', { name: 'I have a recovery phrase', exact: true })
    .click();
  await expect(page.getByLabel('Word 1', { exact: true })).toBeVisible();
  await expect(page.locator('html')).not.toHaveClass(/lenis/);
});

test('504px desktop panel has visible lightweight motion, pause/resume, and a separate security scene', async ({
  page,
}) => {
  await device(page);
  await page.setViewportSize({ width: 504, height: 900 });
  await open(page);
  const landing = page.locator('[data-motion-active]');
  await expect(landing).toHaveAttribute('data-motion-active', 'true');
  await expect(landing).toHaveAttribute('data-enhanced-motion', 'false');
  const preview = page.locator('[data-dashboard-demo]');
  const mark = page.locator('[data-hero] picture img');
  await expect.poll(() => mark.evaluate((image: HTMLImageElement) => image.currentSrc))
    .toMatch(/\/chamelo-wink\.gif$/);
  await expect
    .poll(() =>
      preview.evaluate((element) =>
        element
          .getAnimations()
          .some((animation) => animation.playState === 'running'),
      ),
    )
    .toBe(true);
  await expect(page.locator('[data-hero] [data-scene-state]')).toHaveCount(0);
  await expect(page.locator('#security [data-scene-state]')).toHaveCount(1);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page
    .getByRole('button', { name: 'Pause animations', exact: true })
    .click();
  await expect(landing).toHaveAttribute('data-motion-active', 'false');
  await expect.poll(() => mark.evaluate((image: HTMLImageElement) => image.currentSrc))
    .toMatch(/\/chamelo-static\.webp$/);
  await expect
    .poll(() => preview.evaluate((element) => element.getAnimations().length))
    .toBe(0);
  await page
    .getByRole('button', { name: 'Play animations', exact: true })
    .click();
  await expect
    .poll(() =>
      preview.evaluate((element) =>
        element
          .getAnimations()
          .some((animation) => animation.playState === 'running'),
      ),
    )
    .toBe(true);
  await expect(page.locator('canvas, .pin-spacer')).toHaveCount(0);
  const scene = page.locator('#security [data-scene-state]');
  await scene.scrollIntoViewIfNeeded();
  await expect(scene).toHaveAttribute('data-scene-state', 'active');
  const frame = (await scene.boundingBox())!;
  const security = (await page.locator('#security').boundingBox())!;
  expect(frame.x).toBeGreaterThanOrEqual(security.x);
  expect(frame.x + frame.width).toBeLessThanOrEqual(security.x + security.width);
});

test('pinned story advances once, and route exit removes its pin and Lenis owner', async ({
  page,
}) => {
  await device(page);
  await open(page);
  await expect(page.locator('[data-scroll-motion]')).toHaveAttribute(
    'data-scroll-motion',
    'active',
  );
  const story = page.locator('[data-signing-story]');
  const start = await page
    .locator('.pin-spacer')
    .evaluate(
      (element) =>
        element.getBoundingClientRect().top + scrollY - innerHeight * 0.12,
    );
  await page.evaluate((top) => scrollTo(0, top + 100), start);
  await expect(story).toHaveAttribute('data-active-step', '0');
  await expect
    .poll(() =>
      story.evaluate((element) =>
        Math.round(element.getBoundingClientRect().top),
      ),
    )
    .toBe(120);
  await page.evaluate((top) => scrollTo(0, top + 500), start);
  await expect(story).toHaveAttribute('data-active-step', '1');
  await expect
    .poll(() =>
      story.evaluate((element) =>
        Math.round(element.getBoundingClientRect().top),
      ),
    )
    .toBe(120);
  await page.evaluate((top) => scrollTo(0, top + 900), start);
  await expect(story).toHaveAttribute('data-active-step', '2');
  await expect
    .poll(() =>
      story
        .locator('[data-signing-line]')
        .last()
        .evaluate((line) =>
          parseFloat(getComputedStyle(line).strokeDashoffset),
        ),
    )
    .toBeLessThan(30);
  await page.evaluate(() => scrollTo(0, 0));
  await page
    .getByRole('link', { name: 'Create a new wallet', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Before you start' }),
  ).toBeVisible();
  await expect(page.locator('.pin-spacer, canvas')).toHaveCount(0);
  await expect(page.locator('html')).not.toHaveClass(/lenis/);
  await page.goBack();
  await expect(page.locator('[data-scroll-motion]')).toHaveAttribute(
    'data-scroll-motion',
    'active',
  );
  await expect(page.locator('.pin-spacer')).toHaveCount(1);
});

test('changing motion preference live tears down the optional runtimes', async ({
  page,
}) => {
  await device(page);
  await open(page);
  await expect(page.locator('[data-scroll-motion]')).toHaveAttribute(
    'data-scroll-motion',
    'active',
  );
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.locator('[data-enhanced-motion]')).toHaveAttribute(
    'data-enhanced-motion',
    'false',
  );
  await expect(page.locator('canvas, .pin-spacer')).toHaveCount(0);
  await expect(page.locator('html')).not.toHaveClass(/lenis/);
});

test('tilt returns to rest and the animated sample dashboard keeps accessible tab behaviour', async ({
  page,
}) => {
  await device(page);
  await open(page);
  await expect(page.locator('[data-scroll-motion]')).toHaveAttribute(
    'data-scroll-motion',
    'active',
  );
  const card = page.locator('#features article').first();
  await card.scrollIntoViewIfNeeded();
  const bounds = (await card.boundingBox())!;
  await page.mouse.move(
    bounds.x + bounds.width * 0.8,
    bounds.y + bounds.height * 0.25,
  );
  await expect
    .poll(() => card.evaluate((element) => element.style.transform))
    .not.toBe('none');
  await page.mouse.move(5, 5);
  await expect
    .poll(() => card.evaluate((element) => element.style.transform))
    .toBe('none');
  const tabs = page.getByRole('tablist', { name: 'Illustrative wallet type' });
  await tabs.getByRole('tab', { name: 'Shared wallet' }).click();
  await expect(
    page.getByRole('tabpanel').locator('p > span[aria-hidden="true"]').first(),
  ).toHaveText('0.1800');
  await expect(page.getByRole('tabpanel').getByRole('listitem')).toHaveCount(3);
  await tabs.getByRole('tab', { name: 'Shared wallet' }).press('ArrowLeft');
  await expect(
    tabs.getByRole('tab', { name: 'Individual wallet' }),
  ).toBeFocused();
});

test('landing demos show vote outcomes, network data and payment review feedback', async ({ page }) => {
  await device(page, { noWebGL: true });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  const vote = (name: string) => page.getByRole('button', { name, exact: true }).click();
  const result = page.locator('#approvals').getByRole('status');
  await vote('Approve as Maya');
  await vote('Reject as Sam');
  await expect(result).toContainText('1 more needed');
  await vote('Approve as Leo');
  await expect(result).toContainText('Ready to sign');
  await vote('Reset');
  await vote('Reject as Leo');
  await vote('Reject as Maya');
  await expect(result).toContainText('Proposal rejected');

  await vote('Bitcoin');
  await expect(page.locator('#chains dl')).toContainText('Bitcoin Testnet4');
  await vote('Base');
  await expect(page.locator('#chains dl')).toContainText('84532');

  const practice = page.locator('#practice');
  const select = (name: RegExp) => practice.getByRole('button', { name }).click();
  await select(/^Recipient/);
  await expect(practice.getByRole('status')).toContainText('Try another row');
  await expect(practice.getByRole('button', { name: 'Next example' })).toBeDisabled();
  for (const field of [/^Amount/, /^Network/, /^Recipient/]) {
    await select(field);
    await select(/Next example|Practice again/);
  }
  await expect(practice.getByRole('status')).toHaveText('Which detail changed?');
});

test('compact signing story tracks both scroll directions and respects pause', async ({ page }) => {
  await device(page, { noWebGL: true });
  await page.setViewportSize({ width: 458, height: 609 });
  await page.goto('/welcome');
  const story = page.locator('[data-signing-story]');
  const steps = story.locator('[data-story-step]');
  const scrollToStep = async (index: number) => {
    await steps.nth(index).evaluate(step => {
      window.scrollBy(0, step.getBoundingClientRect().top - innerHeight / 2);
    });
    await expect(story).toHaveAttribute('data-active-step', String(index));
  };
  await expect(page.locator('[data-compact-motion]')).toHaveAttribute('data-compact-motion', 'true');
  await scrollToStep(0);
  await scrollToStep(1);
  await scrollToStep(2);
  await expect.poll(() => steps.first().evaluate(step =>
    getComputedStyle(step).getPropertyValue('--line-fill'))).toBe('1');
  await scrollToStep(0);
  await page.getByRole('button', { name: 'Pause animations' }).click();
  await expect(story).not.toHaveAttribute('data-active-step');
  await page.getByRole('button', { name: 'Play animations' }).click();
  await scrollToStep(1);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(story).not.toHaveAttribute('data-active-step');
  await expect(page.locator('.pin-spacer')).toHaveCount(0);
});
