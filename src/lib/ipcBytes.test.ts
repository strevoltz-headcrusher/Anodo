import { describe, expect, it } from 'vitest';
import { bytesToBase64, toBytes } from './ipcBytes';

describe('bytes do lado nativo', () => {
  it('aceita ArrayBuffer, Uint8Array e lista de números', () => {
    expect([...toBytes(new Uint8Array([1, 2, 3]).buffer)]).toEqual([1, 2, 3]);
    expect([...toBytes(new Uint8Array([4, 5]))]).toEqual([4, 5]);
    expect([...toBytes([7, 8, 9])]).toEqual([7, 8, 9]);
    expect([...toBytes(new Uint8Array([0, 1, 2, 3]).subarray(2))]).toEqual([2, 3]);
    expect(() => toBytes('x')).toThrow();
  });
});

describe('base64', () => {
  it('converte imagens grandes sem estourar', () => {
    const big = new Uint8Array(200_000).map((_, i) => i % 256);
    const back = Uint8Array.from(atob(bytesToBase64(big)), (c) => c.charCodeAt(0));
    expect(back).toEqual(big);
  });
});
