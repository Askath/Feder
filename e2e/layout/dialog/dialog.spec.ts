import { expect, test } from '../../fixtures';
import { expectNoAccessibilityViolations } from '../../utils/accessibility';

for (const name of ['Settings', 'Open note', 'Save note'] as const) {
  test(`${name} resizes and keeps actions reachable by keyboard`, async ({
    editorPage,
    window,
  }, testInfo) => {
    await expect(editorPage.editor).toBeVisible();
    if (name === 'Settings') {
      if ((await editorPage.sidebarToggle.getAttribute('aria-expanded')) === 'false') {
        await editorPage.sidebarToggle.click();
      }
      await editorPage.settings.click();
    } else {
      await editorPage.editor.fill('Draft');
      await editorPage.editor.press(name === 'Save note' ? 'ControlOrMeta+s' : 'ControlOrMeta+o');
    }

    const dialog = window.getByRole('dialog', { name });
    await expect(dialog).toBeVisible();
    async function bounds() {
      const box = await dialog.boundingBox();
      if (!box) throw new Error(`${name} dialog is no longer visible`);
      return box;
    }
    async function dragCorner(distance: number) {
      const box = await bounds();
      const x = box.x + box.width - 5;
      const y = box.y + box.height - 5;
      await window.mouse.move(x, y);
      await window.mouse.down();
      await window.mouse.move(x + distance, y + distance);
      await window.mouse.up();
    }
    const original = await bounds();
    await dragCorner(35);
    const larger = await bounds();
    expect(larger.width).toBeGreaterThan(original.width);
    expect(larger.height).toBeGreaterThan(original.height);
    await dragCorner(-300);
    const smaller = await bounds();
    expect(smaller.width).toBeLessThan(larger.width);
    expect(smaller.height).toBeLessThan(larger.height);
    expect(
      await dialog.evaluate(
        (el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight,
      ),
    ).toBe(true);
    const cancel = dialog.getByRole('button', { name: 'Cancel' });
    // Focus can start on the resize surface or a control. Allow a full pass
    // through the dialog, including Chromium's focusable scroll containers.
    const limit = await dialog.locator('*').count();
    for (let i = 0; i < limit; i++) {
      await window.keyboard.press('Tab');
      await expect(dialog.locator(':focus')).toHaveCount(1);
      if (await cancel.evaluate((button) => button.matches(':focus'))) break;
    }
    await expect(cancel).toBeFocused();
    await expect(cancel).toBeInViewport();
    await expectNoAccessibilityViolations(window);
    await window.screenshot({ path: testInfo.outputPath('resized.png') });
    await window.keyboard.press('Enter');
    await expect(dialog).toBeHidden();
  });
}
