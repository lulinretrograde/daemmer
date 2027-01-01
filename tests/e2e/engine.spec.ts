import { address, expect, inspect, snapshot, test } from './extension';
import type { Page } from '@playwright/test';

const LIGHT_PAGES = ['article', 'variables', 'protected', 'webapp', 'foreign', 'images'];
const css = (page: Page, selector: string, property: string) =>
  page.locator(selector).first().evaluate((element, name) => getComputedStyle(element).getPropertyValue(name), property);
const lightness = (page: Page, selector: string, property = 'background-color') =>
  page.locator(selector).first().evaluate((element, name) => {
    const canvas = new OffscreenCanvas(1, 1).getContext('2d')!;
    canvas.fillStyle = getComputedStyle(element).getPropertyValue(name);
    canvas.fillRect(0, 0, 1, 1);
    const [r, g, b] = canvas.getImageData(0, 0, 1, 1).data;
    return (0.2126 * r! + 0.7152 * g! + 0.0722 * b!) / 255;
  }, property);
const settled = (page: Page) => page.waitForTimeout(700);

for (const name of LIGHT_PAGES) {
  test(`${name}: readable when dark, identical after turning off`, async ({ page, save }) => {
    await page.goto(address(`${name}.html`));
    await settled(page);
    // Playwright's screenshot leaves an empty style attribute on inputs, so it has to come first.
    const image = await page.screenshot();
    const before = await snapshot(page);
    const original = await inspect(page);

    await save({ mode: 'on' });
    await settled(page);
    const dark = await inspect(page);
    expect(dark.bright).toBeLessThan(3000);
    for (const [i, { text, contrast }] of dark.texts.entries()) {
      expect(contrast, text).toBeGreaterThanOrEqual(Math.min(4.5, original.texts[i]!.contrast) - 0.05);
    }

    await save({ mode: 'off' });
    await settled(page);
    const after = await snapshot(page);
    expect(after.html).toBe(before.html);
    expect(after.sheets).toBe(before.sheets);
    expect(after.styles.findIndex((style, i) => style !== before.styles[i])).toBe(-1);
    expect((await page.screenshot()).equals(image)).toBe(true);
  });
}

test('keeps the page order of precedence', async ({ page, save }) => {
  await save({ mode: 'on' });
  await page.goto(address('protected.html'));
  await settled(page);
  for (const id of ['layered', 'inline', 'normal']) expect(await lightness(page, `#${id}`), id).toBeLessThan(0.2);
  for (const id of ['layered', 'inline', 'normal']) expect(await lightness(page, `#${id}`, 'color'), id).toBeGreaterThan(0.6);
  const [r, g] = (await css(page, '#id', 'color')).match(/\d+/g)!.map(Number);
  expect(r).toBeGreaterThan(g!);
  expect(await css(page, '#none', 'background-color')).toBe('rgba(0, 0, 0, 0)');
  expect(await lightness(page, 'td')).toBeLessThan(0.2);
  expect(await lightness(page, 'path', 'fill')).toBeGreaterThan(0.6);
});

test('follows a variable that the page changes', async ({ page, save }) => {
  await save({ mode: 'on' });
  await page.goto(address('variables.html'));
  await settled(page);
  expect(await css(page, '.partly', 'background-image')).not.toContain('255, 255, 255)');
  expect(await lightness(page, '.partly', 'border-top-color')).toBeLessThan(0.2);
  await page.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<p class="later">Added later</p>'));
  await settled(page);
  const green = await css(page, '.later', 'background-color');
  expect(green).not.toBe('rgba(0, 0, 0, 0)');
  expect(await lightness(page, '.later')).toBeLessThan(0.2);
  const before = await css(page, '.button', 'background-color');
  await page.evaluate(() => document.documentElement.style.setProperty('--brand', '#d93025'));
  expect(await css(page, '.button', 'background-color')).not.toBe(before);
  expect(await css(page, '.fade', 'background-image')).not.toContain('255, 255, 255');
});

test('converts shadow content, also in closed roots and frames', async ({ page, save }) => {
  await save({ mode: 'on' });
  await page.goto(address('webapp.html'));
  await settled(page);
  expect(await lightness(page, 'x-card div')).toBeLessThan(0.2);
  const shot = await page.locator('x-card[closed]').screenshot();
  const brightest = await page.evaluate(async (data) => {
    const bitmap = await createImageBitmap(await (await fetch(data)).blob());
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!;
    canvas.drawImage(bitmap, 0, 0);
    return canvas.getImageData(bitmap.width - 5, 5, 1, 1).data[0];
  }, `data:image/png;base64,${shot.toString('base64')}`);
  expect(brightest).toBeLessThan(60);

  await page.goto(address('foreign.html'));
  await settled(page);
  expect(await lightness(page, '.box')).toBeLessThan(0.2);
  expect(await lightness(page, 'body')).toBeLessThan(0.2);
  const inside = await page.frames()[1]!.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(inside).toBe('rgb(27, 27, 27)');
});

test('leaves dark pages alone unless asked, and notices a theme switch', async ({ page, save }) => {
  await save({ mode: 'on' });
  await page.goto(address('already-dark.html'));
  await settled(page);
  expect(await css(page, 'body', 'background-color')).toBe('rgb(18, 18, 18)');
  await page.evaluate(() => document.body.classList.add('light'));
  await settled(page);
  expect(await css(page, 'body', 'background-color')).toBe('rgb(27, 27, 27)');
  await page.evaluate(() => document.body.classList.remove('light'));
  await settled(page);
  expect(await css(page, 'body', 'background-color')).toBe('rgb(18, 18, 18)');
  await save({ mode: 'on', sites: { localhost: { enabled: true } } });
  await settled(page);
  expect(await css(page, 'body', 'background-color')).not.toBe('rgb(18, 18, 18)');
});

test('does not take the backdrop of a dialog for a dark page', async ({ page, save }) => {
  await save({ mode: 'on' });
  await page.goto(address('dialog-frame.html'));
  await settled(page);
  expect(await lightness(page, '.dialog')).toBeLessThan(0.2);
});

test('finds dark logos, bright backgrounds and gradient text', async ({ page, save }) => {
  await save({ mode: 'on' });
  await page.goto(address('images.html'));
  await settled(page);
  expect(await css(page, '#logo', 'filter')).toContain('invert');
  expect(await css(page, '.clip', 'background-image')).toContain('gradient');
  expect(await css(page, '.clip', 'color')).toBe('rgba(0, 0, 0, 0)');
});

test('follows the system setting and never paints white first', async ({ page, save }) => {
  await save({ mode: 'system' });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.addInitScript(() => {
    const seen: string[] = [];
    Object.assign(window, { seen });
    const look = () => {
      if (document.body) seen.push(getComputedStyle(document.body).backgroundColor);
      if (seen.length < 20) requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await page.goto(address('article.html'));
  await settled(page);
  expect(new Set(await page.evaluate(() => (window as unknown as { seen: string[] }).seen))).toEqual(new Set(['rgb(27, 27, 27)']));
  await page.emulateMedia({ colorScheme: 'light' });
  await settled(page);
  expect(await css(page, 'body', 'background-color')).toBe('rgb(255, 255, 255)');
});

test('stays bright on paper', async ({ page, save }) => {
  await save({ mode: 'on' });
  await page.goto(address('article.html'));
  await settled(page);
  await page.emulateMedia({ media: 'print' });
  expect(await css(page, 'body', 'background-color')).toBe('rgb(255, 255, 255)');
});
