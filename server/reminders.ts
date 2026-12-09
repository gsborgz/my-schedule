import { Router } from 'express';
import type { Row } from '@libsql/client';
import { signScope, verifyScope } from './auth.js';
import { db } from './db.js';
import { sendToAll } from './push.js';
import { localTime } from './time.js';

// Módulo Lembretes: itens avulsos (uma vez só), com data/hora opcionais.
// Regras:
// - push só quando há data E hora; dispara mesmo atrasado (ex.: cron fora do ar);
// - salvar com horário já passado não dispara push (fica como atrasado);
// - "Adiar" reagenda para agora + SNOOZE_MINUTES e dispara de novo.

export const SNOOZE_MINUTES = 15;

export interface Reminder {
  id: number;
  title: string;
  notes: string;
  /** "YYYY-MM-DD" ou null */
  dueDate: string | null;
  /** "HH:MM" ou null (exige dueDate) */
  dueTime: string | null;
  /** ISO de quando foi concluído, ou null */
  doneAt: string | null;
}

function fromRow(row: Row): Reminder {
  return {
    id: Number(row.id),
    title: String(row.title),
    notes: String(row.notes),
    dueDate: row.due_date === null ? null : String(row.due_date),
    dueTime: row.due_time === null ? null : String(row.due_time),
    doneAt: row.done_at === null ? null : String(row.done_at),
  };
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

type ReminderInput = Pick<Reminder, 'title' | 'notes' | 'dueDate' | 'dueTime'>;

function parseInput(body: unknown): ReminderInput | string {
  if (typeof body !== 'object' || body === null) return 'Corpo inválido';
  const b = body as Record<string, unknown>;

  const title = typeof b.title === 'string' ? b.title.trim() : '';
  if (!title) return 'Informe um título';
  if (title.length > 120) return 'Título muito longo';

  const notes = typeof b.notes === 'string' ? b.notes.trim().slice(0, 2000) : '';

  let dueDate: string | null = null;
  if (b.dueDate) {
    if (typeof b.dueDate !== 'string' || !DATE_RE.test(b.dueDate)) return 'Data inválida';
    dueDate = b.dueDate;
  }

  let dueTime: string | null = null;
  if (b.dueTime) {
    if (typeof b.dueTime !== 'string' || !TIME_RE.test(b.dueTime)) return 'Horário inválido';
    if (!dueDate) return 'Informe a data para usar um horário';
    dueTime = b.dueTime;
  }

  return { title, notes, dueDate, dueTime };
}

/**
 * Valor de notified_at ao salvar: se o horário já passou, marca como notificado
 * (não dispara push retroativo); senão, limpa para o cron enviar no horário.
 */
function notifiedAtFor(dueDate: string | null, dueTime: string | null): string | null {
  if (!dueDate || !dueTime) return null;
  // Estritamente antes do minuto atual: um lembrete para "agora" ainda é enviado pelo cron.
  return `${dueDate}T${dueTime}` < localTime().stamp ? new Date().toISOString() : null;
}

async function getReminder(id: number): Promise<Reminder | undefined> {
  const { rows } = await db.execute({ sql: 'SELECT * FROM reminders WHERE id = ?', args: [id] });
  return rows[0] && fromRow(rows[0]);
}

/** Envia os lembretes com data/hora já alcançadas e ainda não notificados. */
export async function runDueReminders(now = new Date()): Promise<string[]> {
  const { rows } = await db.execute({
    sql: `SELECT * FROM reminders
          WHERE done_at IS NULL AND notified_at IS NULL
            AND due_date IS NOT NULL AND due_time IS NOT NULL
            AND (due_date || 'T' || due_time) <= ?
          ORDER BY due_date, due_time`,
    args: [localTime(now).stamp],
  });
  const sent: string[] = [];

  for (const row of rows) {
    const r = fromRow(row);
    // Marca antes de enviar; se outra execução já marcou, pula (evita duplicata).
    const claim = await db.execute({
      sql: 'UPDATE reminders SET notified_at = ? WHERE id = ? AND notified_at IS NULL',
      args: [now.toISOString(), r.id],
    });
    if (claim.rowsAffected === 0) continue;

    const { delivered, failures } = await sendToAll({
      title: `🔔 ${r.title}`,
      body: r.notes || `Agendado para ${r.dueTime}`,
      url: '/#/lembretes',
      tag: `reminder-${r.id}`,
      requireInteraction: true,
      actions: [
        { action: 'done', title: '✓ Feito' },
        { action: 'snooze', title: `Adiar ${SNOOZE_MINUTES} min` },
      ],
      actionUrl: `/api/reminders/${r.id}/action`,
      actionToken: signScope(`reminder:${r.id}`),
    });
    console.log(`[lembretes] "${r.title}" → ${delivered} enviado(s), ${failures.length} falha(s)`);
    sent.push(r.title);
  }
  return sent;
}

async function markDone(id: number, done: boolean): Promise<Reminder | undefined> {
  await db.execute({
    sql: 'UPDATE reminders SET done_at = ?, updated_at = datetime(\'now\') WHERE id = ?',
    args: [done ? new Date().toISOString() : null, id],
  });
  return getReminder(id);
}

async function snooze(id: number): Promise<Reminder | undefined> {
  const at = localTime(Date.now() + SNOOZE_MINUTES * 60_000);
  await db.execute({
    sql: `UPDATE reminders SET due_date = ?, due_time = ?, notified_at = NULL, done_at = NULL,
            updated_at = datetime('now') WHERE id = ?`,
    args: [at.date, at.time, id],
  });
  return getReminder(id);
}

/** Rotas que exigem sessão. */
export const remindersRouter = Router();

remindersRouter.get('/', async (_req, res) => {
  // Pendentes + concluídos nos últimos 30 dias.
  const { rows } = await db.execute(
    `SELECT * FROM reminders
     WHERE done_at IS NULL OR done_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-30 days')
     ORDER BY due_date IS NULL, due_date, due_time IS NULL, due_time, id`,
  );
  res.json(rows.map(fromRow));
});

remindersRouter.post('/', async (req, res) => {
  const input = parseInput(req.body);
  if (typeof input === 'string') return void res.status(400).json({ error: input });
  const { rows } = await db.execute({
    sql: `INSERT INTO reminders (title, notes, due_date, due_time, notified_at)
          VALUES (?, ?, ?, ?, ?) RETURNING *`,
    args: [input.title, input.notes, input.dueDate, input.dueTime, notifiedAtFor(input.dueDate, input.dueTime)],
  });
  res.status(201).json(fromRow(rows[0]));
});

remindersRouter.put('/:id', async (req, res) => {
  const input = parseInput(req.body);
  if (typeof input === 'string') return void res.status(400).json({ error: input });
  const { rows } = await db.execute({
    sql: `UPDATE reminders SET title = ?, notes = ?, due_date = ?, due_time = ?, notified_at = ?,
            updated_at = datetime('now')
          WHERE id = ? RETURNING *`,
    args: [input.title, input.notes, input.dueDate, input.dueTime, notifiedAtFor(input.dueDate, input.dueTime), Number(req.params.id)],
  });
  if (rows.length === 0) return void res.status(404).json({ error: 'Lembrete não encontrado' });
  res.json(fromRow(rows[0]));
});

remindersRouter.patch('/:id/done', async (req, res) => {
  const reminder = await markDone(Number(req.params.id), Boolean(req.body?.done));
  if (!reminder) return void res.status(404).json({ error: 'Lembrete não encontrado' });
  res.json(reminder);
});

remindersRouter.delete('/:id', async (req, res) => {
  const result = await db.execute({ sql: 'DELETE FROM reminders WHERE id = ?', args: [Number(req.params.id)] });
  if (result.rowsAffected === 0) return void res.status(404).json({ error: 'Lembrete não encontrado' });
  res.status(204).end();
});

/**
 * Rota pública para os botões da notificação (o service worker pode não ter cookie).
 * Protegida pelo token assinado que vai no próprio push, válido só para este lembrete.
 */
export const reminderActionRouter = Router();

reminderActionRouter.post('/:id/action', async (req, res) => {
  const id = Number(req.params.id);
  const { action, token } = req.body ?? {};
  if (!verifyScope(`reminder:${id}`, token)) return void res.status(401).json({ error: 'Token inválido' });

  let reminder: Reminder | undefined;
  if (action === 'done') reminder = await markDone(id, true);
  else if (action === 'snooze') reminder = await snooze(id);
  else return void res.status(400).json({ error: 'Ação inválida' });

  if (!reminder) return void res.status(404).json({ error: 'Lembrete não encontrado' });
  res.json(reminder);
});
