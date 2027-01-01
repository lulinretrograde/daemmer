import type { Host, ImageVerdict } from './host';

const MAX_IMAGES = 80;
const LOGO = { width: 420, height: 220 };

/** Finds large bright backgrounds and dark logos. The pixels are checked outside the page. */
export class Images {
  private verdicts = new Map<string, ImageVerdict | 'waiting'>();
  private logos = new Set<string>();
  logosChanged = false;

  constructor(
    private host: Host,
    private onBackgroundKnown: () => void,
    private onLogoFound: () => void,
  ) {}

  isBrightBackground(url: string, element: Element): boolean {
    const { width, height } = element.getBoundingClientRect();
    if (width * height < 40000) return false;
    return this.ask(url, (verdict) => verdict === 'bright' && this.onBackgroundKnown()) === 'bright';
  }

  checkLogo(image: HTMLImageElement): void {
    const source = image.getAttribute('src');
    if (!source || !image.complete || !/\.(svg|png|webp|gif)\b|^data:image\/(svg|png|webp)/i.test(source)) return;
    if (image.width === 0 || image.width > LOGO.width || image.height > LOGO.height) return;
    const add = (verdict: ImageVerdict) => {
      if (verdict !== 'dark-logo' || this.logos.has(source)) return;
      this.logos.add(source);
      this.logosChanged = true;
      this.onLogoFound();
    };
    const known = this.ask(image.currentSrc || image.src, add);
    if (known && known !== 'waiting') add(known);
  }

  css(): string {
    this.logosChanged = false;
    if (this.logos.size === 0) return '';
    const selector = [...this.logos].map((source) => `img[src=${JSON.stringify(source)}]`).join(',');
    return `${selector}{filter:invert(1) hue-rotate(180deg)!important}`;
  }

  private ask(url: string, answer: (verdict: ImageVerdict) => void): ImageVerdict | 'waiting' | undefined {
    const known = this.verdicts.get(url);
    if (known || this.verdicts.size >= MAX_IMAGES) return known;
    this.verdicts.set(url, 'waiting');
    void this.host.judgeImage(url).then((verdict) => {
      this.verdicts.set(url, verdict);
      answer(verdict);
    });
    return 'waiting';
  }
}
