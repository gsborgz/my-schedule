import { useState, type FormEvent } from 'react';
import { Modal } from '../../components/Modal';
import { api } from '../../lib/api';
import { addDays, toHHMM, toISODate } from '../../lib/days';
import type { Reminder, ReminderInput } from '../../types';

interface Props {
  reminder: Reminder | null;
  onClose: () => void;
  onSaved: (r: Reminder) => void;
  onDeleted: (id: number) => void;
}

export function ReminderForm({ reminder, onClose, onSaved, onDeleted }: Props) {
  const [form, setForm] = useState<ReminderInput>(
    reminder
      ? { title: reminder.title, notes: reminder.notes, dueDate: reminder.dueDate, dueTime: reminder.dueTime }
      : { title: '', notes: '', dueDate: null, dueTime: null },
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const set = <K extends keyof ReminderInput>(key: K, value: ReminderInput[K]) => setForm((f) => ({ ...f, [key]: value }));

  const now = new Date();
  const setWhen = (date: Date, withTime: boolean) =>
    setForm((f) => ({ ...f, dueDate: toISODate(date), dueTime: withTime ? toHHMM(date) : f.dueTime }));

  // Avisos sobre quando o push vai (ou não) ser enviado.
  let hint = '';
  if (form.dueDate && !form.dueTime) hint = 'Sem horário: aparece na lista, mas não envia notificação.';
  else if (form.dueDate && form.dueTime && `${form.dueDate}T${form.dueTime}` < `${toISODate(now)}T${toHHMM(now)}`)
    hint = 'Esse horário já passou: o lembrete fica como atrasado e não envia notificação.';
  else if (form.dueDate && form.dueTime) hint = 'Você vai receber uma notificação nesse horário.';

  async function submit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      onSaved(reminder ? await api.reminders.update(reminder.id, form) : await api.reminders.create(form));
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  }

  async function remove() {
    if (!reminder || !confirm(`Excluir "${reminder.title}"?`)) return;
    setSaving(true);
    try {
      await api.reminders.remove(reminder.id);
      onDeleted(reminder.id);
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  }

  return (
    <Modal title={reminder ? 'Editar lembrete' : 'Novo lembrete'} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <label>
          Título
          <input
            value={form.title}
            onChange={(e) => set('title', e.target.value)}
            placeholder="Ex.: Pagar boleto"
            maxLength={120}
            autoFocus
            required
          />
        </label>

        <fieldset>
          <legend>Quando</legend>
          <div className="row gap small">
            <button type="button" className="chip-btn" onClick={() => setWhen(now, false)}>
              Hoje
            </button>
            <button type="button" className="chip-btn" onClick={() => setWhen(addDays(now, 1), false)}>
              Amanhã
            </button>
            <button type="button" className="chip-btn" onClick={() => setWhen(new Date(now.getTime() + 60 * 60_000), true)}>
              Em 1 hora
            </button>
            {form.dueDate && (
              <button type="button" className="link" onClick={() => setForm((f) => ({ ...f, dueDate: null, dueTime: null }))}>
                Sem data
              </button>
            )}
          </div>
          <div className="row gap">
            <label className="grow">
              <span>Data</span>
              <input
                type="date"
                value={form.dueDate ?? ''}
                onChange={(e) => setForm((f) => ({ ...f, dueDate: e.target.value || null, dueTime: e.target.value ? f.dueTime : null }))}
              />
            </label>
            <label className="grow">
              <span>
                Hora <span className="muted small">(opcional)</span>
              </span>
              <div className="input-action">
                <input
                  type="time"
                  value={form.dueTime ?? ''}
                  disabled={!form.dueDate}
                  onChange={(e) => set('dueTime', e.target.value || null)}
                />
                {form.dueTime && (
                  <button type="button" className="icon-btn" aria-label="Limpar hora" onClick={() => set('dueTime', null)}>
                    ✕
                  </button>
                )}
              </div>
            </label>
          </div>
          {hint && <p className="muted small hint">{hint}</p>}
        </fieldset>

        <label>
          Observações
          <textarea rows={3} value={form.notes} onChange={(e) => set('notes', e.target.value)} placeholder="Opcional" />
        </label>

        {error && <p className="error">{error}</p>}

        <div className="form-actions">
          {reminder && (
            <button type="button" className="btn danger" onClick={remove} disabled={saving}>
              Excluir
            </button>
          )}
          <span className="grow" />
          <button type="button" className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn primary" disabled={saving}>
            {saving ? 'Salvando…' : 'Salvar'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
