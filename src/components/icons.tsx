import type { ReactNode } from 'react';

const Svg = ({ children, size = 18 }: { children: ReactNode; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);

export const Icon = {
  notas: () => (<Svg><path d="M6 3h9l4 4v14H6z" /><path d="M14 3v5h5M9 13h7M9 17h5" /></Svg>),
  diario: () => (<Svg><path d="M5 4h12a2 2 0 0 1 2 2v14H7a2 2 0 0 1-2-2z" /><path d="M9 4v16" /></Svg>),
  modelos: () => (<Svg><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M8 9h8M8 13h5" /></Svg>),
  assinaturas: () => (<Svg><path d="M3 17c3-4 5-6 7-2s4 2 6-1 3-2 5 0" /><path d="M3 21h18" /></Svg>),
  agenda: () => (<Svg><rect x="4" y="5" width="16" height="15" rx="2" /><path d="M4 10h16M9 3v4M15 3v4" /></Svg>),
  artefatos: () => (<Svg><path d="M4 7h6l2 2h8v10H4z" /></Svg>),
  capturas: () => (<Svg><path d="M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4" /><circle cx="12" cy="12" r="3" /></Svg>),
  cofre: () => (<Svg><rect x="5" y="10" width="14" height="10" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></Svg>),
  config: () => (<Svg><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2" /></Svg>),
  plus: () => (<Svg size={16}><path d="M12 5v14M5 12h14" /></Svg>),
  search: () => (<Svg size={15}><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></Svg>),
  check: () => (<Svg size={14}><path d="m5 12 5 5 9-10" /></Svg>),
  folder: () => (<Svg size={16}><path d="M3 7h6l2 2h10v10H3z" /></Svg>),
  file: () => (<Svg size={16}><path d="M6 3h9l4 4v14H6z" /></Svg>),
  chevron: ({ open }: { open: boolean }) => (
    <Svg size={14}><path d={open ? 'm6 9 6 6 6-6' : 'm9 6 6 6-6 6'} /></Svg>
  ),
  clock: () => (<Svg size={15}><circle cx="12" cy="12" r="8" /><path d="M12 8v4l3 2" /></Svg>),
  copy: () => (<Svg size={15}><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" /></Svg>),
};
