import type { Page } from '@playwright/test';
import { address, expect, test } from './extension';

/** Opens the popup in a tab of its own and tells it that `target` is the active tab. */
async function openPopup(target: Page, id: string, options: { access?: boolean; scheme?: 'light' | 'dark' } = {}): Promise<Page> {
  const popup = await target.context().newPage();
  await popup.emulateMedia({ colorScheme: options.scheme ?? 'light' });
  await popup.setViewportSize({ width: 324, height: 600 });
  await popup.addInitScript(
    ({ url, access }) => {
      const query = chrome.tabs.query.bind(chrome.tabs);
      const known = /^https?:/.test(url) ? { url } : {};
      chrome.tabs.query = (async () => (await query(known)).slice(0, 1).map((tab) => ({ ...tab, url }))) as typeof chrome.tabs.query;
      if (!access) chrome.permissions.contains = (async () => false) as typeof chrome.permissions.contains;
    },
    { url: target.url(), access: options.access ?? true },
  );
  await popup.goto(`chrome-extension://${id}/popup.html`);
  await expect(popup.locator('#host')).not.toBeEmpty();
  return popup;
}
const shoot = (popup: Page, name: string) => popup.screenshot({ path: `test-results/popup/${name}.png`, fullPage: true });
const message = (popup: Page) => popup.locator('#message');

test('changes a color with the keyboard and resets it', async ({ page, save, extension }) => {
  await save({ mode: 'on' });
  await page.goto(address('article.html'));
  const popup = await openPopup(page, extension.id);
  await expect(message(popup)).toHaveText('Dark right now');
  await expect(popup.locator('.capsule')).toHaveCount(6);
  await popup.waitForTimeout(400);
  await shoot(popup, 'dark-light-theme');

  const paper = popup.getByRole('button', { name: 'Background #ffffff' });
  await paper.focus();
  await popup.keyboard.press('Enter');
  await expect(paper).toHaveAttribute('aria-expanded', 'true');
  await shoot(popup, 'picker');
  const code = popup.getByLabel('Color code');
  await code.fill('#002b36');
  await code.press('Enter');
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await expect.poll(background).toBe('rgb(0, 43, 54)');
  await code.fill('#e0e0e0');
  await code.press('Enter');
  await expect(popup.locator('#picker [role=status]')).toContainText('hard to read');
  await popup.getByRole('button', { name: 'Reset' }).click();
  await expect.poll(background).toBe('rgb(27, 27, 27)');
  await popup.close();
});

test('sliders and switch work', async ({ page, save, extension }) => {
  await save({ mode: 'on' });
  await page.goto(address('article.html'));
  const popup = await openPopup(page, extension.id, { scheme: 'dark' });
  await expect(popup.locator('.capsule')).toHaveCount(6);
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await popup.getByLabel('Brightness').focus();
  for (let i = 0; i < 5; i++) await popup.keyboard.press('PageUp');
  await expect.poll(background).not.toBe('rgb(27, 27, 27)');
  await popup.locator('#switch').click();
  await expect.poll(background).toBe('rgb(255, 255, 255)');
  await expect(message(popup)).toHaveText('Off for this website');
  await popup.waitForTimeout(400);
  await shoot(popup, 'off');
  await popup.locator('#switch').click();
  await expect.poll(background).not.toBe('rgb(255, 255, 255)');
  await popup.getByRole('button', { name: 'Looks wrong' }).click();
  await shoot(popup, 'looks-wrong');
  await popup.getByRole('button', { name: 'Use the simple filter here' }).click();
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).filter)).toContain('invert');
  await expect(message(popup)).toHaveText('Dark with the simple filter');
  await popup.close();
});

test('matches the draft in the dark theme', async ({ page, save, extension }) => {
  await save({ mode: 'system' });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto(address('article.html'));
  const popup = await openPopup(page, extension.id, { scheme: 'dark' });
  await expect(message(popup)).toHaveText('Dark to match your system');
  await expect(popup.locator('.capsule:enabled')).toHaveCount(6);
  await popup.waitForTimeout(400);
  await shoot(popup, 'dark-dark-theme');
  await popup.close();
});

test('asks for access', async ({ page, extension }) => {
  await page.goto(address('article.html'));
  const popup = await openPopup(page, extension.id, { access: false });
  await expect(message(popup)).toHaveText('Dämmer needs access to this website');
  await expect(popup.getByRole('button', { name: 'Allow on this website' })).toBeVisible();
  await shoot(popup, 'no-access');
  await popup.close();
});

test('darkens a dark page on request', async ({ page, save, extension }) => {
  await save({ mode: 'on' });
  await page.goto(address('already-dark.html'));
  const popup = await openPopup(page, extension.id);
  await expect(message(popup)).toHaveText('This website has its own dark mode');
  await shoot(popup, 'already-dark');
  await popup.getByRole('button', { name: 'Darken it anyway' }).click();
  await expect(message(popup)).toHaveText('Dark right now');
  await popup.close();
});

test('explains protected pages', async ({ page, extension }) => {
  await page.goto('chrome://version');
  const popup = await openPopup(page, extension.id);
  await expect(message(popup)).toHaveText('Chrome doesn’t allow changes here');
  await shoot(popup, 'not-allowed');
  await popup.close();
});

test('settings page lists websites and changes the mode', async ({ page, save, extension }) => {
  await save({ mode: 'on', sites: { 'example.com': { enabled: false } } });
  await page.goto(`chrome-extension://${extension.id}/options.html`);
  await expect(page.getByRole('switch', { name: 'example.com' })).not.toBeChecked();
  await page.screenshot({ path: 'test-results/popup/settings.png', fullPage: true });
  await page.getByLabel('Only where I turn it on').check();
  await page.getByRole('button', { name: 'Reset example.com' }).click();
  await expect(page.locator('#no-sites')).toBeVisible();
  const stored = await extension.worker.evaluate(async () => (await chrome.storage.local.get('settings')).settings);
  expect(stored).toMatchObject({ mode: 'off', sites: {} });
});
