import { expect, test } from '../../fixtures';
import { expectNoAccessibilityViolations } from '../../utils/accessibility';

test('launches the application without accessibility violations', async ({
  window,
  editorPage,
}, testInfo) => {
  const toggle = editorPage.sidebarToggle;
  const editor = editorPage.editor;
  const sidebar = editorPage.library;
  const project = editorPage.project;
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(project).toHaveText('Default project');
  await expect(sidebar.getByRole('button', { name: 'Ideas 1', exact: true })).toBeVisible();
  await expect(
    sidebar.getByRole('button', { name: 'Getting started 3', exact: true }),
  ).toBeVisible();
  await expect(window.getByRole('heading', { name: 'Feder workspace', level: 1 })).toBeAttached();
  await expect(sidebar.getByRole('separator', { name: 'Resize folders' })).toBeVisible();
  await expect(
    window
      .getByRole('complementary', { name: 'Project explorer' })
      .getByRole('separator', { name: 'Resize note list' }),
  ).toBeVisible();
  await expect(sidebar.getByRole('button', { name: 'New note', exact: true })).toHaveCount(0);
  await expect(editorPage.newNote).toBeVisible();
  const toolbar = window.getByRole('toolbar', { name: 'Editor toolbar' });
  await expect(toolbar.getByRole('button', { name: 'Toggle sidebar' })).toBeVisible();
  if (process.platform === 'darwin') {
    await expect(sidebar.locator('.sidebar')).toHaveCSS('app-region', 'drag');
    await expect(window.locator('app-toolbar')).toHaveCSS('app-region', 'drag');
    await expect(toggle).toHaveCSS('app-region', 'no-drag');
    expect((await project.boundingBox())!.y).toBeGreaterThanOrEqual(47);
  }
  await expectNoAccessibilityViolations(window);
  const expandedWidth = (await editor.boundingBox())!.width;
  await toggle.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(sidebar).toBeHidden();
  await expect.poll(async () => (await editor.boundingBox())!.width).toBeGreaterThan(expandedWidth);
  await toggle.press('Space');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect.poll(async () => (await editor.boundingBox())!.width).toBeCloseTo(expandedWidth, 0);
  await sidebar.getByRole('button', { name: 'Recent', exact: true }).click();
  await expect(
    window.locator('.note-entry').getByText('Welcome to Feder', { exact: true }),
  ).toBeVisible();
  await window.screenshot({ path: testInfo.outputPath('new-note-toolbar.png') });
  await expect(editor).toBeVisible();
  await editor.fill('# A note');
  await expect(editor).toBeFocused();
  await expect(editor).toContainText('# A note');

  await expectNoAccessibilityViolations(window);
});
