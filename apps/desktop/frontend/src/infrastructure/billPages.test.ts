import { expect, it } from 'vitest';
import { textLines } from './billPages';

const word = (str: string, x: number, y: number, turn = 0) => ({ str, width: str.length * 5, height: 8,
  transform: [8 * Math.cos(turn), 8 * Math.sin(turn), -8 * Math.sin(turn), 8 * Math.cos(turn), x, y] });

it('puts the words of a page in lines and leaves the slanting watermark out', () => {
  expect(textLines([word('1200', 200, 700), word('有功总', 20, 700.5), word('仅供核对', 90, 700, Math.PI / 6), word('峰', 20, 680), word('600', 200, 680)]))
    .toBe('有功总  1200\n峰  600');
});
