import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { test as base, chromium, type BrowserContext, type Page, type Worker } from '@playwright/test';

const TYPES: Record<string, string> = { '.html': 'text/html', '.css': 'text/css', '.svg': 'image/svg+xml' };
/** Each parallel worker has its own server. */
const PORT = Number(process.env.TEST_PORT ?? 4173) + Number(process.env.TEST_PARALLEL_INDEX ?? 0);
export const address = (page: string) => `http://localhost:${PORT}/${page}`;

interface Fixtures {
  page: Page;
  save(settings: object): Promise<void>;
}
interface Shared {
  extension: { context: BrowserContext; worker: Worker; id: string };
}

const DEFAULTS = { version: 1, mode: 'off', theme: { brightness: 100, contrast: 100, overrides: {} }, sites: {} };

export const test = base.extend<Fixtures, Shared>({
  extension: [
    async ({}, use) => {
      const pages = join(import.meta.dirname, '../pages');
      const server = createServer(async (request, response) => {
        const name = new URL(request.url!, address('')).pathname.slice(1);
        const body = await readFile(join(pages, name)).catch(() => null);
        const content = extname(name) === '.html' ? body?.toString().replaceAll(':4173', `:${PORT}`) : body;
        response.writeHead(body ? 200 : 404, { 'content-type': TYPES[extname(name)] ?? 'text/plain' });
        response.end(content);
      }).listen(PORT);
      const path = join(import.meta.dirname, '../../.output/chrome-mv3-e2e');
      const context = await chromium.launchPersistentContext('', {
        ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chromium' }),
        colorScheme: 'light',
        args: [`--disable-extensions-except=${path}`, `--load-extension=${path}`],
      });
      const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
      // Older versions hand out the worker before its APIs exist, so the waiting happens out here.
      const isReady = () => worker.evaluate(async () => ((await globalThis.chrome?.scripting?.getRegisteredContentScripts()) ?? []).length === 2);
      while (!(await isReady())) await new Promise((done) => setTimeout(done, 50));
      await use({ context, worker, id: new URL(worker.url()).host });
      await context.close();
      server.close();
    },
    { scope: 'worker' },
  ],
  page: async ({ extension }, use) => {
    const page = await extension.context.newPage();
    await use(page);
    await page.close();
  },
  save: async ({ extension }, use) => {
    const save = (settings: object) =>
      extension.worker.evaluate((value) => chrome.storage.local.set({ settings: value }), { ...DEFAULTS, ...settings });
    await save({});
    await use(save);
  },
});

export { expect } from '@playwright/test';

/** Everything that could show a difference: the DOM and every computed value of every element. */
export const snapshot = (page: Page) =>
  page.evaluate(() => ({
    html: document.documentElement.outerHTML,
    styles: [...document.querySelectorAll('*')].map((element) => {
      const style = getComputedStyle(element);
      return [...style].map((name) => `${name}:${style.getPropertyValue(name)}`).join(';');
    }),
    sheets: document.adoptedStyleSheets.length,
  }));

/** Contrast of each visible text with the background behind it, and the size of bright areas. */
export const inspect = (page: Page) =>
  page.evaluate(() => {
    const canvas = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true })!;
    const read = (color: string) => {
      canvas.clearRect(0, 0, 1, 1);
      canvas.fillStyle = color;
      canvas.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data;
      return [r! / 255, g! / 255, b! / 255, a! / 255] as const;
    };
    const luminance = (c: readonly number[]) => {
      const [r, g, b] = c.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const background = (start: Element) => {
      for (let element: Element | null = start; element; element = element.parentElement) {
        const color = read(getComputedStyle(element).backgroundColor);
        if (color[3] > 0.5) return color;
      }
      return read(/dark/.test(getComputedStyle(document.documentElement).colorScheme) ? '#121212' : '#fff');
    };
    const texts: { text: string; contrast: number }[] = [];
    let bright = 0;
    for (const element of document.querySelectorAll<HTMLElement>('body, body *')) {
      if (!element.checkVisibility() || element.matches('script,style,option')) continue;
      const style = getComputedStyle(element);
      const box = element.getBoundingClientRect();
      const own = read(style.backgroundColor);
      if (own[3] > 0.5 && luminance(own) > 0.4) bright = Math.max(bright, box.width * box.height);
      const text = [...element.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent!.trim()).join('');
      const color = read(style.color);
      if (!text || color[3] < 0.1) continue;
      const a = luminance(color) + 0.05;
      const b = luminance(background(element)) + 0.05;
      texts.push({ text: text.slice(0, 40), contrast: Math.max(a, b) / Math.min(a, b) });
    }
    return { texts, bright };
  });
