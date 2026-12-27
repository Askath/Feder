import { expect, launchElectron, test } from '../../fixtures';
import { expectNoAccessibilityViolations } from '../../utils/accessibility';

test('interface language persists independently of the note', async ({ dataDir }) => {
  const app = await launchElectron(dataDir);
  try {
    const page = await app.firstWindow();
    await page.locator('.cm-content').first().fill('New note');
    await page.getByRole('button', { name: 'Workspace settings' }).click();
    await page.getByLabel('Interface language').selectOption('de');
    await page.getByRole('button', { name: 'Save', exact: true }).press('Enter');
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    await expect(page.locator('.cm-content').first()).toHaveText('New note');
    await expect(
      page.getByRole('button', { name: 'Neue Notiz', exact: true }).first(),
    ).toBeVisible();
    await page.screenshot({ path: 'test-results/language.png' });
    await expectNoAccessibilityViolations(page);
    await page.locator('.cm-content').first().press('ControlOrMeta+z');
  } finally {
    await app.close();
  }
  const restart = await launchElectron(dataDir);
  try {
    const page = await restart.firstWindow();
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    await page.getByRole('button', { name: 'Arbeitsbereich einstellen' }).click();
    await expect(page.getByLabel('Oberflächensprache')).toHaveValue('de');
  } finally {
    await restart.close();
  }
});
