import { useState } from 'react';
import { addDays, dateKey, fromDateKey, startOfDay, type Calendar, type EventDraft } from '../lib/calendar';
import { formatTime } from '../lib/vault';
import { Modal } from './Dialogs';

export const REMINDERS: { minutes: number; label: string }[] = [
  { minutes: 0, label: 'Na hora' },
  { minutes: 10, label: '10 min antes' },
  { minutes: 30, label: '30 min antes' },
  { minutes: 60, label: '1 hora antes' },
  { minutes: 120, label: '2 horas antes' },
  { minutes: 1440, label: '1 dia antes' },
];

export function reminderLabel(minutes: number): string {
  const known = REMINDERS.find((r) => r.minutes === minutes);
  if (known) return known.label;
  if (minutes % 1440 === 0) return `${minutes / 1440} dias antes`;
  if (minutes % 60 === 0) return `${minutes / 60} horas antes`;
  return `${minutes} min antes`;
}

interface Props {
  title: string;
  initial: EventDraft;
  calendars: Calendar[];
  /** Evento que já existe: a agenda dele não muda aqui. */
  existing: boolean;
  onSave: (d: EventDraft) => void;
  onClose: () => void;
}

/** Novo evento e editar evento. */
export function EventForm({ title, initial, calendars, existing, onSave, onClose }: Props) {
  const [name, setName] = useState(initial.title);
  const [calendarId, setCalendarId] = useState(initial.calendarId);
  const [allDay, setAllDay] = useState(initial.allDay);
  const [day, setDay] = useState(dateKey(initial.start));
  const [time, setTime] = useState(initial.allDay ? '09:00' : formatTime(initial.start));
  // Em dia inteiro o fim guardado é o dia seguinte; na tela aparece o último dia.
  const [endDay, setEndDay] = useState(dateKey(initial.allDay ? addDays(initial.end, -1) : initial.end));
  const [endTime, setEndTime] = useState(initial.allDay ? '10:00' : formatTime(initial.end));
  const [location, setLocation] = useState(initial.location);
  const [description, setDescription] = useState(initial.description);
  const [reminders, setReminders] = useState<number[] | null>(initial.reminders);

  const at = (k: string, t: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(k) || !/^\d{2}:\d{2}/.test(t)) return null;
    const d = fromDateKey(k);
    d.setHours(Number(t.slice(0, 2)), Number(t.slice(3, 5)));
    return d;
  };
  const start = allDay ? at(day, '00:00') : at(day, time);
  const end = allDay ? at(endDay, '00:00') : at(endDay, endTime);
  const wrong = !start || !end ? 'Preencha as datas.' : allDay ? (end < start ? 'O fim está antes do começo.' : null) : end <= start ? 'O fim precisa ser depois do começo.' : null;

  /** Mudou o começo: o fim acompanha, com a mesma duração. */
  const shift = (k: string, t: string) => {
    const next = allDay ? at(k, '00:00') : at(k, t);
    if (next && start && end && end >= start) {
      const e = allDay ? addDays(next, Math.round((end.getTime() - start.getTime()) / 86_400_000)) : new Date(next.getTime() + (end.getTime() - start.getTime()));
      setEndDay(dateKey(e));
      if (!allDay) setEndTime(formatTime(e));
    }
    setDay(k);
    setTime(t);
  };

  const single = reminders === null ? 'padrao' : reminders.length === 0 ? 'nao' : reminders.length === 1 ? String(reminders[0]) : 'varios';
  const options = [...REMINDERS];
  if (reminders?.length === 1 && !options.some((o) => o.minutes === reminders[0])) options.push({ minutes: reminders[0], label: reminderLabel(reminders[0]) });

  const save = () => {
    if (wrong || !start || !end) return;
    onSave({ calendarId, title: name, start: allDay ? startOfDay(start) : start, end: allDay ? addDays(startOfDay(end), 1) : end, allDay, location, description, reminders });
  };

  return (
    <Modal title={title} onClose={onClose}>
      <form
        className="ag-form"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <label className="field">
          Título
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        {!existing && calendars.length > 1 && (
          <label className="field">
            Agenda
            <select value={calendarId} onChange={(e) => setCalendarId(e.target.value)}>
              {calendars.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="field check-field ag-allday">
          <input type="checkbox" checked={allDay} onChange={(e) => setAllDay(e.target.checked)} />
          <span>Dia inteiro</span>
        </label>
        <div className="grid-2">
          <label className="field">
            Começa
            <input type="date" value={day} onChange={(e) => shift(e.target.value, time)} />
          </label>
          {!allDay ? (
            <label className="field">
              Hora
              <input type="time" value={time} onChange={(e) => shift(day, e.target.value)} />
            </label>
          ) : (
            <label className="field">
              Último dia
              <input type="date" value={endDay} min={day} onChange={(e) => setEndDay(e.target.value)} />
            </label>
          )}
          {!allDay && (
            <>
              <label className="field">
                Termina
                <input type="date" value={endDay} min={day} onChange={(e) => setEndDay(e.target.value)} />
              </label>
              <label className="field">
                Hora do fim
                <input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} />
              </label>
            </>
          )}
        </div>
        <label className="field">
          Endereço
          <input value={location} onChange={(e) => setLocation(e.target.value)} />
        </label>
        <label className="field">
          Descrição
          <textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>
        <label className="field">
          Lembrete
          <select
            value={single}
            onChange={(e) => {
              const v = e.target.value;
              if (v !== 'varios') setReminders(v === 'padrao' ? null : v === 'nao' ? [] : [Number(v)]);
            }}
          >
            <option value="nao">Sem lembrete</option>
            {options.map((o) => (
              <option key={o.minutes} value={o.minutes}>
                {o.label}
              </option>
            ))}
            <option value="padrao">Padrão da agenda no Google</option>
            {single === 'varios' && <option value="varios">{reminders?.map(reminderLabel).join(' e ')}</option>}
          </select>
        </label>
        <div className="actions end">
          {wrong && <span className="warn small ag-wrong">{wrong}</span>}
          <button type="button" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="primary" disabled={!!wrong || !name.trim()}>
            Salvar
          </button>
        </div>
      </form>
    </Modal>
  );
}
