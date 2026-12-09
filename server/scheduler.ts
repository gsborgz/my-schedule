import { listActivities, type Activity } from './activities.js';
import { db, setMeta } from './db.js';
import { sendToAll } from './push.js';
import { runDueReminders } from './reminders.js';
import { localTime } from './time.js';
import { occursOn } from '../shared/recurrence.js';

/**
 * Quantos minutos para trás procurar lembretes de atividades pendentes. Cobre atrasos ou
 * execuções puladas do agendador externo; o notification_log impede duplicatas.
 */
const LOOKBACK_MINUTES = 5;

/** Chave de deduplicação: data + minuto do dia ("YYYY-MM-DDTmmmm"). */
function fireKey(instant: number): string {
  const t = localTime(instant);
  return `${t.date}T${String(t.minutes).padStart(4, '0')}`;
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

function activityBody(a: Activity): string {
  const range = a.endTime ? `${a.startTime}–${a.endTime}` : a.startTime;
  const when = a.remindBefore === 0 ? 'Começa agora' : `Começa em ${a.remindBefore} min`;
  return [`${when} (${range})`, a.notes].filter(Boolean).join('\n');
}

/** Envia os lembretes das atividades da Agenda devidos agora. Pode ser chamada quantas vezes quiser. */
export async function runActivityReminders(now = new Date()): Promise<string[]> {
  // Instantes dos últimos minutos, do mais antigo ao atual.
  const recent = Array.from({ length: LOOKBACK_MINUTES + 1 }, (_, i) => now.getTime() - (LOOKBACK_MINUTES - i) * 60_000);
  const sent: string[] = [];

  for (const a of await listActivities()) {
    if (!a.enabled || a.remindBefore === null) continue;
    const lead = a.remindBefore * 60_000;
    const start = toMinutes(a.startTime);

    // Para cada minuto recente, a ocorrência lembrada naquele minuto começaria
    // `remindBefore` minutos depois. Calcular pela data dessa ocorrência faz um
    // lembrete de 00:05 (10 min antes) disparar às 23:55 do dia anterior.
    const dueAt = recent.find((t) => {
      const occurrence = localTime(t + lead);
      return occurrence.minutes === start && occursOn(a, occurrence.date, occurrence.weekday);
    });
    if (dueAt === undefined) continue;

    const claim = await db.execute({
      sql: 'INSERT OR IGNORE INTO notification_log (activity_id, fire_key) VALUES (?, ?)',
      args: [a.id, fireKey(dueAt)],
    });
    if (claim.rowsAffected === 0) continue; // já enviado

    const { delivered, failures } = await sendToAll({ title: a.title, body: activityBody(a), url: '/#/agenda', tag: `activity-${a.id}` });
    console.log(`[agenda] "${a.title}" → ${delivered} enviado(s), ${failures.length} falha(s)`);
    sent.push(a.title);
  }

  // Limpeza ocasional do histórico.
  if (localTime(now).minutes === 0) {
    await db.execute("DELETE FROM notification_log WHERE fire_key < date('now', '-7 days')");
  }

  return sent;
}

/** Tudo que o cron dispara a cada minuto. */
export async function runScheduledJobs(now = new Date()): Promise<{ agenda: string[]; reminders: string[] }> {
  const agenda = await runActivityReminders(now);
  const reminders = await runDueReminders(now);
  await setMeta('last_cron_run', now.toISOString());
  return { agenda, reminders };
}
