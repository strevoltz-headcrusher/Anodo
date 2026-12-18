// Aparência e marca (whitelabel). Fica em .anodo/tema.json dentro da pasta
// de notas, então acompanha o Google Drive para qualquer PC.

export interface Theme {
  appName: string;
  subtitle: string;
  primary: string; // cor do menu e dos botões principais
  accent: string; // links e seleção
  background: string;
  mode: 'claro' | 'escuro' | 'auto';
  logoDark: string | null; // data URL, logo para fundo escuro (menu)
  logoLight: string | null; // data URL, logo para fundo claro (assinatura)
  openOnStart: 'diario' | 'ultima' | 'modelos' | 'galeria';
}

export const DEFAULT_THEME: Theme = {
  appName: 'Ânodo',
  subtitle: 'by AM TECH',
  primary: '#0E2340',
  accent: '#2456C9',
  background: '#F4F6FA',
  mode: 'claro',
  logoDark: null,
  logoLight: null,
  openOnStart: 'diario',
};

export const PRESET_COLORS: { name: string; hex: string }[] = [
  { name: 'Azul marinho AM', hex: '#0E2340' },
  { name: 'Preto', hex: '#111111' },
  { name: 'Azul aço', hex: '#1F4E79' },
  { name: 'Grafite', hex: '#2F3A45' },
  { name: 'Roxo', hex: '#3A2A5C' },
];

const HEX = /^#[0-9a-fA-F]{6}$/;

/** Lê o tema salvo, aceitando arquivos antigos ou editados à mão. */
export function parseTheme(json: string | null): Theme {
  if (!json) return { ...DEFAULT_THEME };
  let raw: Partial<Theme>;
  try {
    raw = JSON.parse(json);
  } catch {
    return { ...DEFAULT_THEME };
  }
  const t = { ...DEFAULT_THEME };
  if (typeof raw.appName === 'string' && raw.appName.trim()) t.appName = raw.appName.trim().slice(0, 40);
  if (typeof raw.subtitle === 'string') t.subtitle = raw.subtitle.slice(0, 60);
  for (const k of ['primary', 'accent', 'background'] as const) {
    if (typeof raw[k] === 'string' && HEX.test(raw[k] as string)) t[k] = raw[k] as string;
  }
  if (raw.mode === 'claro' || raw.mode === 'escuro' || raw.mode === 'auto') t.mode = raw.mode;
  for (const k of ['logoDark', 'logoLight'] as const) {
    const v = raw[k];
    if (typeof v === 'string' && /^data:image\/(png|jpeg|webp|svg\+xml);base64,/.test(v)) t[k] = v;
  }
  if (raw.openOnStart === 'diario' || raw.openOnStart === 'ultima' || raw.openOnStart === 'modelos' || raw.openOnStart === 'galeria') {
    t.openOnStart = raw.openOnStart;
  }
  return t;
}

/** Variáveis CSS aplicadas no documento. */
export function themeCssVars(t: Theme, prefersDark: boolean): Record<string, string> {
  const dark = t.mode === 'escuro' || (t.mode === 'auto' && prefersDark);
  return {
    '--brand': t.primary,
    '--accent': t.accent,
    '--bg': dark ? '#0F1620' : t.background,
    '--surface': dark ? '#18212D' : '#FFFFFF',
    '--border': dark ? '#2A3646' : '#DDE3EC',
    '--text': dark ? '#E6ECF5' : '#142033',
    '--muted': dark ? '#9AA8BB' : '#5A6678',
    '--soft': dark ? '#1F2B3A' : '#E8EEF9',
  };
}
