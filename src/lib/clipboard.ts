/** Copia texto puro. */
export async function copyText(text: string): Promise<void> {
  await navigator.clipboard.writeText(text);
}

/** Copia com formatação (para e-mail) e com texto puro como alternativa. */
export async function copyRich(html: string, plain: string): Promise<void> {
  if (typeof ClipboardItem === 'undefined') return copyText(plain);
  await navigator.clipboard.write([
    new ClipboardItem({
      'text/html': new Blob([html], { type: 'text/html' }),
      'text/plain': new Blob([plain], { type: 'text/plain' }),
    }),
  ]);
}

/** Imagem que vem com o app (endereço) como data URL, para ir dentro do e-mail. */
export async function urlToDataUrl(url: string): Promise<string> {
  if (url.startsWith('data:')) return url;
  const b = await (await fetch(url)).blob();
  return fileToDataUrl(b);
}

/** Lê um arquivo de imagem escolhido pelo usuário como data URL. */
export function fileToDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}
