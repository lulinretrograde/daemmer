/**
 * Every rule we write is !important, and that reverses the order of layers: the first one wins.
 * To keep the page's own order of precedence, each page layer gets two of ours, one for its
 * !important rules and one for the rest, listed from strongest to weakest.
 */
interface Node {
  path: string;
  children: Map<string, Node>;
}

export const SEPARATOR = '\u0001';

export class LayerTree {
  private root: Node = { path: '', children: new Map() };
  private ids = new Map<string, string>();

  add(path: string): void {
    let node = this.root;
    for (const part of path.split(SEPARATOR)) {
      if (part === '') continue;
      let child = node.children.get(part);
      if (!child) {
        child = { path: node.path ? node.path + SEPARATOR + part : part, children: new Map() };
        node.children.set(part, child);
      }
      node = child;
    }
  }

  /** Page layers from weakest to strongest for normal rules. Rules without a layer come last. */
  private order(node = this.root): string[] {
    return [...[...node.children.values()].flatMap((child) => this.order(child)), node.path];
  }

  name(path: string, important: boolean): string {
    let id = this.ids.get(path);
    if (!id) this.ids.set(path, (id = String(this.ids.size)));
    return `daemmer.${important ? 'i' : 'n'}${id}`;
  }

  statement(): string {
    const order = this.order();
    const names = [
      'daemmer.inline-important',
      ...order.map((path) => this.name(path, true)),
      'daemmer.inline',
      ...order.reverse().map((path) => this.name(path, false)),
      'daemmer.attributes',
    ];
    return `@layer ${names.join(',')};`;
  }
}
