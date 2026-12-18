import { describe, expect, it } from 'vitest';
import { toBytes } from './ipcBytes';

describe('bytes do lado nativo', () => {
  it('aceita ArrayBuffer, Uint8Array e lista de números', () => {
    expect([...toBytes(new Uint8Array([1, 2, 3]).buffer)]).toEqual([1, 2, 3]);
    expect([...toBytes(new Uint8Array([4, 5]))]).toEqual([4, 5]);
    expect([...toBytes([7, 8, 9])]).toEqual([7, 8, 9]);
    expect([...toBytes(new Uint8Array([0, 1, 2, 3]).subarray(2))]).toEqual([2, 3]);
    expect(() => toBytes('x')).toThrow();
  });
});
