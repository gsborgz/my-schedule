import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { api } from '../../lib/api';
import { relativeDayLabel, toHHMM, toISODate } from '../../lib/days';
import type { Reminder } from '../../types';
import { ReminderForm } from './ReminderForm';

type GroupId = 'overdue' | 'today' | 'upcoming' | 'nodate';

const GROUPS: { id: GroupId; label: string }[] = [
  { id: 'overdue', label: 'Atrasados' },
  { id: 'today', label: 'Hoje' },
  { id: 'upcoming', label: 'Próximos' },
  { id: 'nodate', label: 'Sem data' },
];

function groupOf(r: Reminder, today: string, nowTime: string): GroupId {
  if (!r.dueDate) return 'nodate';
  if (r.dueDate < today || (r.dueDate === today && r.dueTime && r.dueTime < nowTime)) return 'overdue';
  if (r.dueDate === today) return 'today';
  return 'upcoming';
}

/** Ordena por data/hora; sem horário vem depois dos com horário no mesmo dia. */
function byDue(a: Reminder, b: Reminder): number {
  const key = (r: Reminder) => `${r.dueDate ?? '9999-99-99'}T${r.dueTime ?? '99:99'}`;
  return key(a).localeCompare(key(b)) || a.id - b.id;
}

export function RemindersPage() {
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [quickTitle, setQuickTitle] = useState('');
  const [editing, setEditing] = useState<Reminder | 'new' | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [now, setNow] = useState(() => new Date());

  const load = useCallback(() => {
    api.reminders
      .list()
      .then((list) => {
        setReminders(list);
        setError('');
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(() => setNow(new Date()), 30_000);

    // Recarrega quando o app volta ao primeiro plano ou quando um botão da
    // notificação (Feito / Adiar) alterou algo pelo service worker.
    const onVisible = () => document.visibilityState === 'visible' && load();
    const onSwMessage = (e: MessageEvent) => e.data?.type === 'data-changed' && load();
    document.addEventListener('visibilitychange', onVisible);
    navigator.serviceWorker?.addEventListener('message', onSwMessage);

    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      navigator.serviceWorker?.removeEventListener('message', onSwMessage);
    };
  }, [load]);

  const today = toISODate(now);
  const nowTime = toHHMM(now);

  const { groups, done } = useMemo(() => {
    const groups: Record<GroupId, Reminder[]> = { overdue: [], today: [], upcoming: [], nodate: [] };
    const done: Reminder[] = [];
    for (const r of reminders) {
      if (r.doneAt) done.push(r);
      else groups[groupOf(r, today, nowTime)].push(r);
    }
    for (const list of Object.values(groups)) list.sort(byDue);
    done.sort((a, b) => b.doneAt!.localeCompare(a.doneAt!));
    return { groups, done };
  }, [reminders, today, nowTime]);

  function upsert(saved: Reminder) {
    setReminders((list) => (list.some((r) => r.id === saved.id) ? list.map((r) => (r.id === saved.id ? saved : r)) : [...list, saved]));
  }

  async function quickAdd(e: FormEvent) {
    e.preventDefault();
    const title = quickTitle.trim();
    if (!title) return;
    setQuickTitle('');
    try {
      upsert(await api.reminders.create({ title, notes: '', dueDate: null, dueTime: null }));
    } catch (err) {
      setError((err as Error).message);
      setQuickTitle(title);
    }
  }

  async function toggleDone(r: Reminder) {
    const done = !r.doneAt;
    upsert({ ...r, doneAt: done ? new Date().toISOString() : null }); // otimista
    try {
      upsert(await api.reminders.setDone(r.id, done));
    } catch (err) {
      upsert(r);
      setError((err as Error).message);
    }
  }

  if (loading) return <p className="muted">Carregando lembretes…</p>;

  const pendingCount = reminders.length - done.length;

  return (
    <section className="reminders">
      <div className="agenda-header">
        <div>
          <h1>Lembretes</h1>
          <p className="muted">{pendingCount === 0 ? 'Nada pendente 🎉' : `${pendingCount} pendente(s)`}</p>
        </div>
        <button className="btn primary new-btn" onClick={() => setEditing('new')}>
          + Novo lembrete
        </button>
      </div>

      <form className="quick-add" onSubmit={quickAdd}>
        <input
          value={quickTitle}
          onChange={(e) => setQuickTitle(e.target.value)}
          placeholder="Adicionar lembrete rápido (sem data)…"
          maxLength={120}
          enterKeyHint="done"
        />
        <button className="btn" disabled={!quickTitle.trim()}>
          Adicionar
        </button>
      </form>

      {error && <p className="error">{error}</p>}

      {GROUPS.map(({ id, label }) =>
        groups[id].length === 0 ? null : (
          <div key={id} className={`reminder-group ${id}`}>
            <h2 className="group-title">
              {label} <span className="muted">{groups[id].length}</span>
            </h2>
            <ul className="reminder-list">
              {groups[id].map((r) => (
                <ReminderRow key={r.id} reminder={r} overdue={id === 'overdue'} onToggle={toggleDone} onOpen={setEditing} />
              ))}
            </ul>
          </div>
        ),
      )}

      {pendingCount === 0 && done.length === 0 && (
        <div className="empty">
          <div className="empty-icon">📝</div>
          <p className="muted">Nenhum lembrete ainda. Adicione o primeiro acima.</p>
        </div>
      )}

      {done.length > 0 && (
        <div className="reminder-group done">
          <button className="group-title as-button" onClick={() => setShowDone((v) => !v)} aria-expanded={showDone}>
            {showDone ? '▾' : '▸'} Concluídos <span className="muted">{done.length}</span>
          </button>
          {showDone && (
            <ul className="reminder-list">
              {done.map((r) => (
                <ReminderRow key={r.id} reminder={r} overdue={false} onToggle={toggleDone} onOpen={setEditing} />
              ))}
            </ul>
          )}
        </div>
      )}

      <button className="fab" aria-label="Novo lembrete" onClick={() => setEditing('new')}>
        +
      </button>

      {editing && (
        <ReminderForm
          reminder={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(r) => {
            upsert(r);
            setEditing(null);
          }}
          onDeleted={(id) => {
            setReminders((list) => list.filter((r) => r.id !== id));
            setEditing(null);
          }}
        />
      )}
    </section>
  );
}

interface RowProps {
  reminder: Reminder;
  overdue: boolean;
  onToggle: (r: Reminder) => void;
  onOpen: (r: Reminder) => void;
}

function ReminderRow({ reminder: r, overdue, onToggle, onOpen }: RowProps) {
  const done = Boolean(r.doneAt);
  return (
    <li className={`reminder-row ${done ? 'done' : ''} ${overdue ? 'overdue' : ''}`}>
      <button
        className={`check ${done ? 'on' : ''}`}
        role="checkbox"
        aria-checked={done}
        aria-label={done ? `Reabrir "${r.title}"` : `Concluir "${r.title}"`}
        onClick={() => onToggle(r)}
      >
        {done && '✓'}
      </button>
      <button className="reminder-body" onClick={() => onOpen(r)}>
        <span className="reminder-title">{r.title}</span>
        {(r.dueDate || r.notes) && (
          <span className="reminder-meta">
            {r.dueDate && (
              <span className="reminder-when">
                {relativeDayLabel(r.dueDate)}
                {r.dueTime && ` · ${r.dueTime}`}
                {r.dueTime && !done && ' 🔔'}
              </span>
            )}
            {r.notes && <span className="reminder-notes">{r.notes}</span>}
          </span>
        )}
      </button>
    </li>
  );
}
