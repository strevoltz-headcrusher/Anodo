/**
 * Bytes vindos do lado nativo. Conforme o caminho do IPC no Windows, a resposta
 * chega como ArrayBuffer, Uint8Array ou lista de números: aceita os três.
 */
export function toBytes(x: unknown): Uint8Array {
  if (x instanceof Uint8Array) return x;
  if (x instanceof ArrayBuffer) return new Uint8Array(x);
  if (ArrayBuffer.isView(x)) return new Uint8Array(x.buffer, x.byteOffset, x.byteLength);
  if (Array.isArray(x)) return Uint8Array.from(x as number[]);
  if (x && typeof x === 'object' && 'byteLength' in x) return new Uint8Array(x as ArrayBufferLike);
  throw new Error(`Resposta em formato inesperado (${Object.prototype.toString.call(x)}).`);
}

/** Bytes em base64, em pedaços para não estourar a pilha com imagens grandes. */
export function bytesToBase64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
