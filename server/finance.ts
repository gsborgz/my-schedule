import { Router } from 'express';
import type { Row } from '@libsql/client';
import { isExpenseCategory, type ExpenseCategory } from '../shared/finance.js';
import { db } from './db.js';

// Módulo Gastos: gastos e ganhos, recorrentes (todo mês) ou avulsos (um mês só).
// Regras:
// - valores sempre em centavos (inteiros); meses sempre "YYYY-MM";
// - recorrente tem uma faixa [minAmount, maxAmount]; valor fixo = os dois iguais;
// - mudar o valor de um recorrente vale do mês informado em diante (finance_recurring_values
//   guarda um valor por "a partir de"), então os meses anteriores não mudam;
// - inativar segue a mesma lógica: vale do mês informado em diante, até reativar;
// - finance_month_values guarda o valor real de um recorrente em um mês específico;
// - categoria é opcional e só existe em gastos (lista em shared/finance.ts).

type Kind = 'expense' | 'income';

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const MAX_CENTS = 9_999_999_999; // R$ 99.999.999,99

/** datetime('now') do SQLite (UTC, sem fuso no texto) → ISO. */
const toISO = (v: unknown) => `${String(v).replace(' ', 'T')}Z`;

function recurringFromRow(row: Row) {
  return {
    id: Number(row.id),
    kind: row.kind as Kind,
    title: String(row.title),
    notes: String(row.notes),
    category: row.category as ExpenseCategory | null,
    startMonth: String(row.start_month),
    endMonth: row.end_month === null ? null : String(row.end_month),
    minAmount: Number(row.min_amount),
    maxAmount: Number(row.max_amount),
    /** false = aparece na lista, mas não entra nos totais */
    active: Number(row.active) === 1,
    /** valor real informado para o mês consultado, ou null */
    monthAmount: row.month_amount === null ? null : Number(row.month_amount),
    createdAt: toISO(row.created_at),
  };
}

function oneOffFromRow(row: Row) {
  return {
    id: Number(row.id),
    kind: row.kind as Kind,
    title: String(row.title),
    notes: String(row.notes),
    category: row.category as ExpenseCategory | null,
    month: String(row.month),
    amount: Number(row.amount),
    active: Number(row.active) === 1,
    createdAt: toISO(row.created_at),
  };
}

const isMonth = (v: unknown): v is string => typeof v === 'string' && MONTH_RE.test(v);
const isCents = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= MAX_CENTS;

function previousMonth(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return m === 1 ? `${String(y - 1).padStart(4, '0')}-12` : `${month.slice(0, 5)}${String(m - 1).padStart(2, '0')}`;
}

interface CommonInput {
  kind: Kind;
  title: string;
  notes: string;
  category: ExpenseCategory | null;
  month: string;
}

function parseCommon(b: Record<string, unknown>): CommonInput | string {
  if (b.kind !== 'expense' && b.kind !== 'income') return 'Tipo inválido';
  const title = typeof b.title === 'string' ? b.title.trim() : '';
  if (!title) return 'Informe um nome';
  if (title.length > 120) return 'Nome muito longo';
  const notes = typeof b.notes === 'string' ? b.notes.trim().slice(0, 2000) : '';
  const category = b.kind === 'expense' ? (b.category ?? null) : null;
  if (category !== null && !isExpenseCategory(category)) return 'Categoria inválida';
  if (!isMonth(b.month)) return 'Mês inválido';
  return { kind: b.kind, title, notes, category, month: b.month };
}

function parseRecurring(body: unknown): (CommonInput & { minAmount: number; maxAmount: number }) | string {
  const b = (body ?? {}) as Record<string, unknown>;
  const common = parseCommon(b);
  if (typeof common === 'string') return common;
  const { minAmount, maxAmount } = b;
  if (!isCents(minAmount) || !isCents(maxAmount) || maxAmount === 0) return 'Informe um valor maior que zero';
  if (minAmount > maxAmount) return 'O valor mínimo não pode ser maior que o máximo';
  if (common.kind === 'income' && minAmount !== maxAmount) return 'Ganhos mensais têm valor fixo';
  return { ...common, minAmount, maxAmount };
}

function parseOneOff(body: unknown): (CommonInput & { amount: number }) | string {
  const b = (body ?? {}) as Record<string, unknown>;
  const common = parseCommon(b);
  if (typeof common === 'string') return common;
  if (!isCents(b.amount) || b.amount === 0) return 'Informe um valor maior que zero';
  return { ...common, amount: b.amount };
}

/** Recorrentes que existem no mês (inclusive inativos), com o valor vigente nele. */
async function listRecurring(month: string, id: number | null = null) {
  const { rows } = await db.execute({
    sql: `SELECT r.*, v.min_amount, v.max_amount, v.active, m.amount AS month_amount
          FROM finance_recurring r
          JOIN finance_recurring_values v ON v.recurring_id = r.id AND v.from_month = (
            SELECT MAX(from_month) FROM finance_recurring_values WHERE recurring_id = r.id AND from_month <= :month
          )
          LEFT JOIN finance_month_values m ON m.recurring_id = r.id AND m.month = :month
          WHERE r.start_month <= :month AND (r.end_month IS NULL OR r.end_month >= :month)
            AND (:id IS NULL OR r.id = :id)
          ORDER BY r.title COLLATE NOCASE, r.id`,
    args: { month, id },
  });
  return rows.map(recurringFromRow);
}

export const financeRouter = Router();

financeRouter.get('/:month', async (req, res) => {
  const { month } = req.params;
  if (!isMonth(month)) return void res.status(400).json({ error: 'Mês inválido' });
  const [recurring, oneOffs] = await Promise.all([
    listRecurring(month),
    db.execute({ sql: 'SELECT * FROM finance_one_offs WHERE month = ? ORDER BY id', args: [month] }),
  ]);
  res.json({ month, recurring, oneOffs: oneOffs.rows.map(oneOffFromRow) });
});

// --- Recorrentes ---

financeRouter.post('/recurring', async (req, res) => {
  const input = parseRecurring(req.body);
  if (typeof input === 'string') return void res.status(400).json({ error: input });
  const [created] = await db.batch(
    [
      {
        sql: 'INSERT INTO finance_recurring (kind, title, notes, category, start_month) VALUES (?, ?, ?, ?, ?) RETURNING id',
        args: [input.kind, input.title, input.notes, input.category, input.month],
      },
      {
        sql: `INSERT INTO finance_recurring_values (recurring_id, from_month, min_amount, max_amount)
              VALUES (last_insert_rowid(), ?, ?, ?)`,
        args: [input.month, input.minAmount, input.maxAmount],
      },
    ],
    'write',
  );
  const [item] = await listRecurring(input.month, Number(created.rows[0].id));
  res.status(201).json(item);
});

/**
 * Garante uma linha de valores começando em `month` (cópia da vigente), para que um UPDATE
 * com `from_month >= month` mude só um campo dali em diante, sem tocar nos meses anteriores.
 */
function startVersion(id: number, month: string) {
  return {
    sql: `INSERT OR IGNORE INTO finance_recurring_values (recurring_id, from_month, min_amount, max_amount, active)
          SELECT recurring_id, ?, min_amount, max_amount, active FROM finance_recurring_values
          WHERE recurring_id = ? AND from_month <= ? ORDER BY from_month DESC LIMIT 1`,
    args: [month, id, month] as (string | number | null)[],
  };
}

/** Nome, categoria e observações valem para todos os meses; o valor, só de `month` em diante. */
financeRouter.put('/recurring/:id', async (req, res) => {
  const input = parseRecurring(req.body);
  if (typeof input === 'string') return void res.status(400).json({ error: input });
  const id = Number(req.params.id);
  const [current] = await listRecurring(input.month, id);
  if (!current) return void res.status(404).json({ error: 'Item não encontrado neste mês' });
  if (current.kind !== input.kind) return void res.status(400).json({ error: 'Não é possível trocar entre gasto e ganho' });

  const statements = [
    {
      sql: "UPDATE finance_recurring SET title = ?, notes = ?, category = ?, updated_at = datetime('now') WHERE id = ?",
      args: [input.title, input.notes, input.category, id] as (string | number | null)[],
    },
  ];
  // Só mexe no histórico se o valor mudou: renomear não pode desfazer reajustes posteriores.
  if (current.minAmount !== input.minAmount || current.maxAmount !== input.maxAmount) {
    statements.push(
      startVersion(id, input.month),
      {
        sql: 'UPDATE finance_recurring_values SET min_amount = ?, max_amount = ? WHERE recurring_id = ? AND from_month >= ?',
        args: [input.minAmount, input.maxAmount, id, input.month],
      },
    );
  }
  await db.batch(statements, 'write');
  const [item] = await listRecurring(input.month, id);
  res.json(item);
});

/** Ativa ou inativa de `month` em diante. */
financeRouter.patch('/recurring/:id/active', async (req, res) => {
  const id = Number(req.params.id);
  const { month, active } = (req.body ?? {}) as Record<string, unknown>;
  if (!isMonth(month)) return void res.status(400).json({ error: 'Mês inválido' });
  if (typeof active !== 'boolean') return void res.status(400).json({ error: 'Estado inválido' });
  const [current] = await listRecurring(month, id);
  if (!current) return void res.status(404).json({ error: 'Item não encontrado neste mês' });

  await db.batch(
    [
      startVersion(id, month),
      {
        sql: 'UPDATE finance_recurring_values SET active = ? WHERE recurring_id = ? AND from_month >= ?',
        args: [active ? 1 : 0, id, month],
      },
    ],
    'write',
  );
  res.json({ ...current, active });
});

/** Valor real de um mês. `amount: null` volta para o valor cadastrado; 0 = não houve neste mês. */
financeRouter.put('/recurring/:id/months/:month', async (req, res) => {
  const id = Number(req.params.id);
  const { month } = req.params;
  const amount: unknown = req.body?.amount;
  if (!isMonth(month)) return void res.status(400).json({ error: 'Mês inválido' });
  if (amount !== null && !isCents(amount)) return void res.status(400).json({ error: 'Valor inválido' });
  const [current] = await listRecurring(month, id);
  if (!current) return void res.status(404).json({ error: 'Item não encontrado neste mês' });

  if (amount === null) {
    await db.execute({ sql: 'DELETE FROM finance_month_values WHERE recurring_id = ? AND month = ?', args: [id, month] });
  } else {
    await db.execute({
      sql: `INSERT INTO finance_month_values (recurring_id, month, amount) VALUES (?, ?, ?)
            ON CONFLICT(recurring_id, month) DO UPDATE SET amount = excluded.amount`,
      args: [id, month, amount],
    });
  }
  res.json({ ...current, monthAmount: amount });
});

function deleteRecurring(id: number) {
  return db.batch(
    [
      { sql: 'DELETE FROM finance_month_values WHERE recurring_id = ?', args: [id] },
      { sql: 'DELETE FROM finance_recurring_values WHERE recurring_id = ?', args: [id] },
      { sql: 'DELETE FROM finance_recurring WHERE id = ?', args: [id] },
    ],
    'write',
  );
}

/** Encerra: deixa de aparecer de `month` em diante, preservando os meses anteriores. */
financeRouter.post('/recurring/:id/end', async (req, res) => {
  const id = Number(req.params.id);
  const month: unknown = req.body?.month;
  if (!isMonth(month)) return void res.status(400).json({ error: 'Mês inválido' });
  const [current] = await listRecurring(month, id);
  if (!current) return void res.status(404).json({ error: 'Item não encontrado neste mês' });

  if (current.startMonth === month) {
    await deleteRecurring(id); // não sobraria nenhum mês
  } else {
    await db.batch(
      [
        { sql: 'DELETE FROM finance_month_values WHERE recurring_id = ? AND month >= ?', args: [id, month] },
        { sql: 'DELETE FROM finance_recurring_values WHERE recurring_id = ? AND from_month >= ?', args: [id, month] },
        {
          sql: "UPDATE finance_recurring SET end_month = ?, updated_at = datetime('now') WHERE id = ?",
          args: [previousMonth(month), id],
        },
      ],
      'write',
    );
  }
  res.status(204).end();
});

/** Exclui de todos os meses, inclusive os passados. */
financeRouter.delete('/recurring/:id', async (req, res) => {
  const results = await deleteRecurring(Number(req.params.id));
  if (results[2].rowsAffected === 0) return void res.status(404).json({ error: 'Item não encontrado' });
  res.status(204).end();
});

// --- Avulsos ---

financeRouter.post('/one-offs', async (req, res) => {
  const input = parseOneOff(req.body);
  if (typeof input === 'string') return void res.status(400).json({ error: input });
  const { rows } = await db.execute({
    sql: 'INSERT INTO finance_one_offs (kind, title, notes, category, month, amount) VALUES (?, ?, ?, ?, ?, ?) RETURNING *',
    args: [input.kind, input.title, input.notes, input.category, input.month, input.amount],
  });
  res.status(201).json(oneOffFromRow(rows[0]));
});

financeRouter.put('/one-offs/:id', async (req, res) => {
  const input = parseOneOff(req.body);
  if (typeof input === 'string') return void res.status(400).json({ error: input });
  const { rows } = await db.execute({
    sql: `UPDATE finance_one_offs SET kind = ?, title = ?, notes = ?, category = ?, month = ?, amount = ?,
            updated_at = datetime('now')
          WHERE id = ? RETURNING *`,
    args: [input.kind, input.title, input.notes, input.category, input.month, input.amount, Number(req.params.id)],
  });
  if (rows.length === 0) return void res.status(404).json({ error: 'Item não encontrado' });
  res.json(oneOffFromRow(rows[0]));
});

financeRouter.patch('/one-offs/:id/active', async (req, res) => {
  const active: unknown = req.body?.active;
  if (typeof active !== 'boolean') return void res.status(400).json({ error: 'Estado inválido' });
  const { rows } = await db.execute({
    sql: "UPDATE finance_one_offs SET active = ?, updated_at = datetime('now') WHERE id = ? RETURNING *",
    args: [active ? 1 : 0, Number(req.params.id)],
  });
  if (rows.length === 0) return void res.status(404).json({ error: 'Item não encontrado' });
  res.json(oneOffFromRow(rows[0]));
});

financeRouter.delete('/one-offs/:id', async (req, res) => {
  const result = await db.execute({ sql: 'DELETE FROM finance_one_offs WHERE id = ?', args: [Number(req.params.id)] });
  if (result.rowsAffected === 0) return void res.status(404).json({ error: 'Item não encontrado' });
  res.status(204).end();
});
