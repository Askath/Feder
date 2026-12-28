import { expect, test } from '../../fixtures';
import { expectNoAccessibilityViolations } from '../../utils/accessibility';

test('opens the project explorer to the left of the editor from the toolbar', async ({
  editorPage,
  window,
}) => {
  const footer = window.locator('main footer');
  await expect(footer).toBeVisible();
  const toggle = window
    .getByRole('toolbar', { name: 'Editor toolbar' })
    .getByRole('button', { name: 'Toggle project explorer' });
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await toggle.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  const explorer = window.locator('#project-explorer .explorer-panel');
  await expect(explorer).toBeHidden();
  await toggle.press('Enter');
  await expect(explorer).toBeVisible();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await window.getByRole('button', { name: 'Toggle sidebar' }).click();
  await expect(explorer).toBeVisible();
  await expect
    .poll(async () => {
      const explorerBounds = await explorer.boundingBox();
      const editorBounds = await editorPage.editor.boundingBox();
      if (!explorerBounds || !editorBounds) return Infinity;
      return explorerBounds.x + explorerBounds.width - editorBounds.x;
    })
    .toBeLessThanOrEqual(0);
  await expect(footer).toContainText('Markdown');
  await expectNoAccessibilityViolations(window);
});

test('keeps focus on the explorer toggle and respects reduced motion', async ({ window }) => {
  const toggle = window.getByRole('button', { name: 'Toggle project explorer' });
  const panel = window.locator('#project-explorer');
  await window.emulateMedia({ reducedMotion: 'no-preference' });
  await toggle.press('Enter');
  await expect(toggle).toBeFocused();
  await expect(panel).toHaveCSS('transition-property', 'width');
  await window.emulateMedia({ reducedMotion: 'reduce' });
  await toggle.press('Enter');
  await expect(toggle).toBeFocused();
  await expect(panel).toHaveCSS('transition-property', 'none');
  await expect(panel.locator('.explorer-panel')).toBeVisible();
  await toggle.press('Enter');
  await expect(panel.locator('.explorer-panel')).toBeHidden();
  await expect(toggle).toBeFocused();
});
