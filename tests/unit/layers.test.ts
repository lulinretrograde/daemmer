import { expect, it } from 'vitest';
import { LayerTree } from '../../engine/layers';

it('lists layers from strongest to weakest for !important rules', () => {
  const layers = new LayerTree();
  for (const path of ['', 'base', 'utilities']) layers.add(path);
  const names = {
    plain: layers.name('', false),
    base: layers.name('base', false),
    utilities: layers.name('utilities', false),
    plainImportant: layers.name('', true),
    baseImportant: layers.name('base', true),
    utilitiesImportant: layers.name('utilities', true),
  };
  expect(layers.statement()).toBe(
    `@layer ${[
      'daemmer.inline-important',
      names.baseImportant,
      names.utilitiesImportant,
      names.plainImportant,
      'daemmer.inline',
      names.plain,
      names.utilities,
      names.base,
      'daemmer.attributes',
    ].join(',')};`,
  );
});
