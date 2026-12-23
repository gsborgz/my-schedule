import fs from 'node:fs';
import { createClient } from '@libsql/client';
import { config } from './config.js';

if (config.database.url.startsWith('file:')) fs.mkdirSync(config.database.dataDir, { recursive: true });

export const db = createClient({ url: config.database.url, authToken: config.database.authToken });

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS activities (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    title         TEXT    NOT NULL,
    notes         TEXT    NOT NULL DEFAULT '',
    days          TEXT    NOT NULL,              -- JSON: [0..6], 0 = domingo
    start_time    TEXT    NOT NULL,              -- "HH:MM"
    end_time      TEXT,                          -- "HH:MM" ou NULL
    remind_before INTEGER DEFAULT 10,            -- minutos antes; NULL = sem lembrete
    color         TEXT    NOT NULL DEFAULT '#6366f1',
    enabled       INTEGER NOT NULL DEFAULT 1,
    created_at    TEXT    NOT NULL DEFAULT (datetime('now')),
    updated_at    TEXT    NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS push_subscriptions (
    endpoint   TEXT PRIMARY KEY,
    keys       TEXT NOT NULL,                    -- JSON: { p256dh, auth }
    user_agent TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  // Evita enviar o mesmo lembrete duas vezes.
  `CREATE TABLE IF NOT EXISTS notification_log (
    activity_id INTEGER NOT NULL,
    fire_key    TEXT    NOT NULL,                -- "YYYY-MM-DDTmmmm" (data + minuto do dia)
    PRIMARY KEY (activity_id, fire_key)
  )`,
  // Módulo Lembretes: itens avulsos com data/hora opcionais.
  `CREATE TABLE IF NOT EXISTS reminders (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    title       TEXT NOT NULL,
    notes       TEXT NOT NULL DEFAULT '',
    due_date    TEXT,                            -- "YYYY-MM-DD" ou NULL
    due_time    TEXT,                            -- "HH:MM" ou NULL (exige due_date)
    notified_at TEXT,                            -- ISO; push já enviado (ou horário passado ao salvar)
    done_at     TEXT,                            -- ISO; concluído
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  // Módulo Gastos. Valores em centavos; meses "YYYY-MM"; kind = 'expense' | 'income'.
  `CREATE TABLE IF NOT EXISTS finance_recurring (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    kind        TEXT NOT NULL,
    title       TEXT NOT NULL,
    notes       TEXT NOT NULL DEFAULT '',
    start_month TEXT NOT NULL,
    end_month   TEXT,                            -- último mês ativo; NULL = sem fim
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  // Valor vigente a partir de from_month (histórico de reajustes). Fixo: min = max.
  `CREATE TABLE IF NOT EXISTS finance_recurring_values (
    recurring_id INTEGER NOT NULL,
    from_month   TEXT    NOT NULL,
    min_amount   INTEGER NOT NULL,
    max_amount   INTEGER NOT NULL,
    PRIMARY KEY (recurring_id, from_month)
  )`,
  // Valor real de um recorrente em um mês específico.
  `CREATE TABLE IF NOT EXISTS finance_month_values (
    recurring_id INTEGER NOT NULL,
    month        TEXT    NOT NULL,
    amount       INTEGER NOT NULL,
    PRIMARY KEY (recurring_id, month)
  )`,
  `CREATE TABLE IF NOT EXISTS finance_one_offs (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    kind       TEXT    NOT NULL,
    title      TEXT    NOT NULL,
    notes      TEXT    NOT NULL DEFAULT '',
    month      TEXT    NOT NULL,
    amount     INTEGER NOT NULL,
    created_at TEXT    NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT    NOT NULL DEFAULT (datetime('now'))
  )`,
  'CREATE INDEX IF NOT EXISTS finance_one_offs_month ON finance_one_offs (month)',
  // Valores avulsos (ex.: última execução do agendador).
  `CREATE TABLE IF NOT EXISTS meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )`,
];

export async function setMeta(key: string, value: string): Promise<void> {
  await db.execute({
    sql: 'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    args: [key, value],
  });
}

export async function getMeta(key: string): Promise<string | null> {
  const { rows } = await db.execute({ sql: 'SELECT value FROM meta WHERE key = ?', args: [key] });
  return rows.length ? String(rows[0].value) : null;
}

let ready: Promise<void> | undefined;

/** Colunas adicionadas depois da primeira versão, por tabela (bancos existentes são atualizados). */
const ADDED_COLUMNS: Record<string, Record<string, string>> = {
  activities: {
    repeat_type: "TEXT NOT NULL DEFAULT 'weekly'", // 'weekly' | 'interval'
    start_date: 'TEXT', //                             "YYYY-MM-DD" (interval)
    interval_days: 'INTEGER', //                       a cada N dias (interval)
  },
  // id de shared/finance.ts; NULL = sem categoria
  finance_recurring: { category: 'TEXT' },
  // active: 0 = inativo (continua na lista, mas não entra nos totais)
  finance_one_offs: { category: 'TEXT', active: 'INTEGER NOT NULL DEFAULT 1' },
  finance_recurring_values: { active: 'INTEGER NOT NULL DEFAULT 1' },
};

async function migrate(): Promise<void> {
  await db.batch(SCHEMA, 'write');
  for (const [table, columns] of Object.entries(ADDED_COLUMNS)) {
    const { rows } = await db.execute(`PRAGMA table_info(${table})`);
    const existing = new Set(rows.map((r) => String(r.name)));
    const missing = Object.entries(columns).filter(([name]) => !existing.has(name));
    if (missing.length) {
      await db.batch(
        missing.map(([name, type]) => `ALTER TABLE ${table} ADD COLUMN ${name} ${type}`),
        'write',
      );
    }
  }
}

/** Cria/atualiza as tabelas (uma vez por instância). */
export function ensureSchema(): Promise<void> {
  ready ??= migrate().catch((err) => {
    ready = undefined;
    throw err;
  });
  return ready;
}
