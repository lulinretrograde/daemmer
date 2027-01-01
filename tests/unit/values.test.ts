import { describe, expect, it } from 'vitest';
import { convertColor, convertShadow, convertToken, mapColors, splitTopLevel, type ValueContext } from '../../engine/values';

const context = (variables: Record<string, string> = {}): ValueContext => ({
  theme: { brightness: 100, contrast: 100, overrides: {} },
  resolve: (text) => (text in variables ? variables[text]! : null),
});

describe('mapColors', () => {
  const tokens = (value: string) => {
    const found: string[] = [];
    mapColors(value, (token) => (found.push(token), token));
    return found;
  };

  it('finds colors and variables inside a gradient', () => {
    expect(tokens('linear-gradient(90deg, #fff 10%, rgb(1, 2, 3), var(--a, #000))')).toEqual(['#fff', 'rgb(1, 2, 3)', 'var(--a, #000)']);
  });

  it('leaves addresses and text alone', () => {
    const value = 'url("a#fff.png"), url(b.svg#abc) "#fff"';
    expect(tokens(value)).toEqual([]);
    expect(mapColors(value, () => 'x')).toBe(value);
  });
});

it('splits only between whole parts', () => {
  expect(splitTopLevel('a:url(x;y);b:";";c', ';')).toEqual(['a:url(x;y)', 'b:";"', 'c']);
});

it('lets the browser convert variables', () => {
  expect(convertColor('rgb(var(--x))', 'text', context())).toMatch(/^oklch\(from rgb\(var\(--x\)\) /);
});

it('keeps keywords and transparent colors', () => {
  for (const value of ['inherit', 'currentcolor', 'rgba(0, 0, 0, 0)']) expect(convertColor(value, 'background', context())).toBe(value);
});

it('only converts a variable in a longer value if it holds a color', () => {
  expect(convertToken('var(--angle)', 'background', context({ 'var(--angle)': '45deg' }))).toBe('45deg');
  expect(convertToken('var(--brand)', 'background', context({ 'var(--brand)': '#1a73e8' }))).toMatch(/^oklch\(from var\(--brand\)/);
});

it('treats a shadow without blur as a line', () => {
  const [line, soft] = convertShadow('0 0 0 1px #dddddd, 0 2px 8px #dddddd', context()).split(',');
  expect(line).not.toBe(soft);
  expect(soft).toContain('0 2px 8px');
});
