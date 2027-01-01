// Tries real websites and saves screenshots. Run `npx wxt build --mode e2e` first.
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';

const PAGES = {
  news: ['https://www.theguardian.com/international', 'https://www.tagesschau.de/', 'https://www.bbc.com/news', 'https://simonwillison.net/'],
  docs: ['https://en.wikipedia.org/wiki/Twilight', 'https://developer.mozilla.org/en-US/docs/Web/CSS/color', 'https://docs.python.org/3/library/json.html'],
  shops: ['https://www.ikea.com/de/de/', 'https://www.thomann.de/de/index.html', 'https://www.etsy.com/'],
  forums: ['https://news.ycombinator.com/', 'https://stackoverflow.com/questions/11227809', 'https://old.reddit.com/r/programming/'],
  apps: ['https://github.com/darkreader/darkreader', 'https://www.youtube.com/', 'https://excalidraw.com/', 'https://www.openstreetmap.org/'],
  dark: ['https://store.steampowered.com/', 'https://www.spotify.com/de/', 'https://linear.app/'],
};
const OUT = new URL('./live-results/', import.meta.url).pathname;
const extension = new URL('../.output/chrome-mv3-e2e', import.meta.url).pathname;
const only = process.argv[2];
const jobs = Object.entries(PAGES).flatMap(([group, urls]) => urls.map((url) => ({ group, url }))).filter(({ url }) => !only || url.includes(only));

await mkdir(OUT, { recursive: true });
const context = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  colorScheme: 'light',
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
});
const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
await worker.evaluate(async () => {
  while ((await chrome.scripting.getRegisteredContentScripts()).length < 2) await new Promise((done) => setTimeout(done, 50));
});

const measure = () => {
  const canvas = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true });
  const read = (color) => {
    canvas.clearRect(0, 0, 1, 1);
    canvas.fillStyle = color;
    canvas.fillRect(0, 0, 1, 1);
    return [...canvas.getImageData(0, 0, 1, 1).data].map((v) => v / 255);
  };
  const luminance = (c) => c.slice(0, 3).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0.05);
  const result = { texts: 0, weak: [], bright: [] };
  for (const element of [...document.querySelectorAll('body, body *')].slice(0, 6000)) {
    if (!(element instanceof HTMLElement) || !element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const box = element.getBoundingClientRect();
    if (box.width === 0 || box.top > innerHeight * 2 || box.bottom < 0) continue;
    const name = `${element.localName}.${String(element.className).split(' ').slice(0, 2).join('.')}`;
    const style = getComputedStyle(element);
    const own = read(style.backgroundColor);
    if (own[3] > 0.5 && luminance(own) > 0.45 && box.width * box.height > 8000) result.bright.push(name);
    if (![...element.childNodes].some((n) => n.nodeType === 3 && n.data.trim())) continue;
    let back = null;
    let onImage = false;
    for (let e = element; e && !back; e = e.parentElement) {
      const s = getComputedStyle(e);
      if (s.backgroundImage !== 'none') onImage = true;
      const c = read(s.backgroundColor);
      if (c[3] > 0.5) back = c;
    }
    const color = read(style.color);
    if (onImage || color[3] < 0.3) continue;
    const a = luminance(color);
    const b = luminance(back ?? [1, 1, 1]);
    result.texts++;
    if (Math.max(a, b) / Math.min(a, b) < 4.4) result.weak.push(name);
  }
  return result;
};

const setMode = (mode) =>
  worker.evaluate((value) => chrome.storage.local.set({ settings: { version: 1, mode: value, theme: { brightness: 100, contrast: 100, overrides: {} }, sites: {} } }), mode);

async function visit({ group, url }) {
  const name = new URL(url).hostname.replace(/^www\./, '');
  const page = await context.newPage();
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20_000 });
    await page.waitForTimeout(3000);
    return { group, name, page };
  } catch (error) {
    await page.close();
    return { group, name, error: error.message.split('\n')[0] };
  }
}

// All pages load bright and side by side. The switch itself is measured one page at a time.
await setMode('off');
const visits = await Promise.all(jobs.map(visit));
const results = [];
for (const { page, ...entry } of visits) {
  if (!page) {
    results.push(entry);
    continue;
  }
  try {
    await page.bringToFront();
    const before = await page.evaluate(measure);
    // The page's own long task list leaves out the work of extensions, so Chrome's counters are used.
    const session = await context.newCDPSession(page);
    await session.send('Performance.enable');
    const taskTime = async () => (await session.send('Performance.getMetrics')).metrics.find((m) => m.name === 'TaskDuration').value * 1000;
    const start = await taskTime();
    await page.waitForTimeout(700);
    const idle = (await taskTime()) - start;
    const switched = await taskTime();
    await setMode('on');
    await page.waitForTimeout(700);
    const work = Math.max(0, Math.round((await taskTime()) - switched - idle));
    const after = { texts: 0, weak: [], bright: [] };
    for (const frame of page.frames()) {
      const part = await Promise.race([frame.evaluate(measure), new Promise((done) => setTimeout(done, 1500, null))]).catch(() => null);
      if (!part) continue;
      after.texts += part.texts;
      after.weak.push(...part.weak);
      after.bright.push(...part.bright);
    }
    await page.screenshot({ path: `${OUT}${entry.name}.png`, timeout: 8000 });
    await setMode('off');
    await page.waitForTimeout(150);
    const top = (list) => Object.entries(Object.groupBy(list, (x) => x)).sort((a, b) => b[1].length - a[1].length).slice(0, 4).map(([key, all]) => `${key} x${all.length}`);
    results.push({ ...entry, texts: after.texts, weakBefore: before.weak.length, weakAfter: after.weak.length, bright: after.bright.length, work, weakNames: top(after.weak), brightNames: top(after.bright) });
  } catch (error) {
    results.push({ ...entry, error: error.message.split('\n')[0] });
  }
}
await writeFile(`${OUT}results.json`, JSON.stringify(results, null, 2));
for (const r of results) console.log(r.error ? `${r.name}: ${r.error}` : `${r.group}/${r.name} texts ${r.texts} weak ${r.weakBefore}>${r.weakAfter} bright ${r.bright} work ${r.work}ms | ${r.weakNames.join(', ')} | ${r.brightNames.join(', ')}`);
await context.close();
