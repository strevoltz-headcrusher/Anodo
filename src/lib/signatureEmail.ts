import defaultLogo from '../assets/logo-am-branco.png';
import { urlToDataUrl } from './clipboard';
import { signatureHtml, type Signature } from './templates';
import type { Theme } from './theme';

/** Logo da assinatura. Sem logo para fundo claro, vai o do menu sobre a cor da marca. */
export function signatureLogo(theme: Theme): { url: string; onBrand: boolean } {
  return { url: theme.logoLight ?? theme.logoDark ?? defaultLogo, onBrand: !theme.logoLight };
}

/** Assinatura em HTML, com o logo dentro do próprio texto. */
export async function emailSignature(s: Signature, theme: Theme): Promise<string> {
  const logo = signatureLogo(theme);
  return signatureHtml(s, s.withLogo ? await urlToDataUrl(logo.url) : null, theme.primary, logo.onBrand);
}
