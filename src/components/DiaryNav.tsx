import { useEffect, useMemo, useRef, useState } from 'react';
import { dayKey } from '../lib/diary';
import { formatDate } from '../lib/vault';

interface Props {
  /** Dia da nota aberta. */
  date: Date;
  /** Dias (AAAA-MM-DD) que têm nota, em ordem. */
  days: string[];
  onOpen: (d: Date) => void;
  onCreate: (d: Date) => void;
}

const WEEK = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const WEEKDAYS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

const fromKey = (k: string) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
};

/** Barra do diário: dia anterior, Hoje, próximo dia e um mini calendário. */
export function DiaryNav({ date, days, onOpen, onCreate }: Props) {
  const [open, setOpen] = useState(false);
  const key = dayKey(date);
  const today = dayKey(new Date());
  const prev = [...days].reverse().find((k) => k < key);
  const next = days.find((k) => k > key);

  return (
    <div className="diary-nav">
      <button className="ghost small" disabled={!prev} onClick={() => prev && onOpen(fromKey(prev))} title={prev ? `Ir para ${formatDate(fromKey(prev))}` : 'Não há nota antes'}>
        ‹ Anterior
      </button>
      <div className="diary-date-wrap">
        <button className="diary-date" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-haspopup="dialog">
          {WEEKDAYS[date.getDay()]}, {formatDate(date)} ▾
        </button>
        {open && <MiniCalendar date={date} days={days} onClose={() => setOpen(false)} onOpen={onOpen} onCreate={onCreate} />}
      </div>
      <button className="ghost small" disabled={key === today} onClick={() => onOpen(new Date())}>
        Hoje
      </button>
      <button className="ghost small" disabled={!next} onClick={() => next && onOpen(fromKey(next))} title={next ? `Ir para ${formatDate(fromKey(next))}` : 'Não há nota depois'}>
        Próximo ›
      </button>
    </div>
  );
}

function MiniCalendar({ date, days, onClose, onOpen, onCreate }: Props & { onClose: () => void }) {
  const [month, setMonth] = useState(() => new Date(date.getFullYear(), date.getMonth(), 1));
  const [picked, setPicked] = useState<Date | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const has = useMemo(() => new Set(days), [days]);
  const today = dayKey(new Date());

  useEffect(() => {
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && onClose();
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', esc);
    };
  }, [onClose]);

  const cells: (Date | null)[] = [];
  for (let i = 0; i < month.getDay(); i++) cells.push(null);
  const last = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  for (let d = 1; d <= last; d++) cells.push(new Date(month.getFullYear(), month.getMonth(), d));

  const shift = (n: number) => setMonth((m) => new Date(m.getFullYear(), m.getMonth() + n, 1));

  return (
    <div ref={ref} className="mini-cal" role="dialog" aria-label="Escolher dia do diário">
      <div className="mini-cal-head">
        <button className="ghost small" onClick={() => shift(-1)} aria-label="Mês anterior">
          ‹
        </button>
        <strong>
          {MONTHS[month.getMonth()][0].toUpperCase() + MONTHS[month.getMonth()].slice(1)} de {month.getFullYear()}
        </strong>
        <button className="ghost small" onClick={() => shift(1)} aria-label="Próximo mês">
          ›
        </button>
      </div>
      <div className="mini-cal-grid">
        {WEEK.map((w, i) => (
          <span key={i} className="mini-cal-week">
            {w}
          </span>
        ))}
        {cells.map((c, i) => {
          if (!c) return <span key={i} />;
          const k = dayKey(c);
          const cls = ['mini-cal-day', has.has(k) ? 'has' : '', k === dayKey(date) ? 'current' : '', k === today ? 'today' : '', picked && dayKey(picked) === k ? 'picked' : '']
            .filter(Boolean)
            .join(' ');
          return (
            <button
              key={i}
              className={cls}
              aria-label={`${formatDate(c)}${has.has(k) ? ', tem nota' : ''}`}
              onClick={() => {
                if (has.has(k)) {
                  onOpen(c);
                  onClose();
                } else setPicked(c);
              }}
            >
              {c.getDate()}
            </button>
          );
        })}
      </div>
      {picked && (
        <div className="mini-cal-foot">
          <span className="muted small">{formatDate(picked)} ainda não tem nota.</span>
          <button
            className="primary small"
            onClick={() => {
              onCreate(picked);
              onClose();
            }}
          >
            Criar nota deste dia
          </button>
        </div>
      )}
    </div>
  );
}
