import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

for (const colorScheme of ['light', 'dark'] as const) {
  for (const width of [390, 1440]) {
    test(`${colorScheme} appearance at ${width}px`, async ({ page, baseURL }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme });
      const unexpected: string[] = [];
      page.on('pageerror', (error) => unexpected.push(error.message));
      page.on('request', (request) => {
        if (new URL(request.url()).origin !== baseURL) unexpected.push(request.url());
      });
      await page.goto('/');
      const preview = page.locator('picture img');
      await expect(preview).toHaveJSProperty('complete', true);
      expect(await preview.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(
        0,
      );
      expect(await preview.evaluate((img: HTMLImageElement) => img.currentSrc)).toContain(
        'feder-' + colorScheme,
      );

      await expect(page.getByRole('heading', { level: 1 })).toHaveText('A quieter place to think.');
      await expect(page.getByRole('link', { name: 'Get Feder' })).toHaveAttribute(
        'href',
        'https://github.com/Askath/Feder/releases',
      );
      await page.evaluate(() => document.fonts.ready);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);

      const features = page.getByRole('link', { name: 'Features', exact: true }).first();
      if (width === 390) {
        const menu = page.getByRole('button', { name: /menu/i });
        await expect(features).toBeHidden();
        await menu.click();
        await expect(features).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(menu).toBeFocused();
        await expect(features).toBeHidden();
        await menu.click();
      }

      const { violations } = await new AxeBuilder({ page }).analyze();
      expect(violations.map(({ id, nodes }) => [id, nodes.map((node) => node.target)])).toEqual([]);

      expect(unexpected).toEqual([]);
      await features.click();
      await expect(page).toHaveURL(/#features$/);
      await expect(page.locator('#features')).toBeInViewport();
    });
  }
}

test('Raven navigation uses a solid surface when transparency is reduced', async ({ page }) => {
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav).toHaveCSS('backdrop-filter', /blur\(24px\)/);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }],
  });
  await expect(nav).toHaveCSS('backdrop-filter', 'none');
  await expect(nav).toHaveCSS('background-color', /^rgb\(/);
});
