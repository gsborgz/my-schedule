import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { categoryLabel, type ExpenseCategory } from '../../../../shared/finance';
import { api } from '../../lib/api';
import { addMonths, formatMoney, monthLabel, toMonth } from '../../lib/money';
import type { FinanceKind, FinanceMonth, RecurringItem } from '../../types';
import { FinanceForm, type FinanceDraft } from './FinanceForm';
import { MonthValueForm } from './MonthValueForm';
import { expectedAmount, isVariable, levelColor, levelLabel, summarize, totalOf } from './summary';

export function FinancePage() {
  const [month, setMonth] = useState(() => toMonth(new Date()));
  const [data, setData] = useState<FinanceMonth | null>(null);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<FinanceDraft | null>(null);
  const [valueItem, setValueItem] = useState<RecurringItem | null>(null);
  const lastRequest = useRef(0);

  const load = useCallback(() => {
    // Trocando de mês rápido, só a resposta do último pedido vale.
    const request = ++lastRequest.current;
    api.finance
      .month(month)
      .then((d) => {
        if (request !== lastRequest.current) return;
        setData(d);
        setError('');
      })
      .catch((err) => request === lastRequest.current && setError(err.message));
  }, [month]);

  useEffect(() => {
    load();
    const onVisible = () => document.visibilityState === 'visible' && load();
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [load]);

  function changed() {
    setDraft(null);
    setValueItem(null);
    load();
  }

  const currentMonth = toMonth(new Date());
  const loaded = data?.month === month ? data : null;

  return (
    <section className="finance">
      <div className="agenda-header">
        <h1>Gastos</h1>
        <button
          className="btn primary new-btn"
          disabled={!loaded}
          onClick={() => setDraft({ recurring: false, kind: 'expense', item: null })}
        >
          + Novo gasto
        </button>
      </div>

      <div className="week-nav">
        <button className="icon-btn" aria-label="Mês anterior" onClick={() => setMonth(addMonths(month, -1))}>
          ‹
        </button>
        <span className="week-range finance-month" aria-live="polite">
          {monthLabel(month)}
        </span>
        <button className="icon-btn" aria-label="Próximo mês" onClick={() => setMonth(addMonths(month, 1))}>
          ›
        </button>
        {month !== currentMonth && (
          <button className="btn small-btn" onClick={() => setMonth(currentMonth)}>
            Este mês
          </button>
        )}
      </div>

      {error && <p className="error">{error}</p>}
      {!loaded && !error && <p className="muted">Carregando gastos…</p>}

      {loaded && (
        <>
          <SummaryCard data={loaded} />
          <div className="finance-columns">
            <Column title="Gastos" kind="expense" data={loaded} onOpen={setDraft} onValue={setValueItem} />
            <Column title="Ganhos" kind="income" data={loaded} onOpen={setDraft} onValue={setValueItem} />
          </div>
          <button
            className="fab"
            aria-label="Novo gasto"
            onClick={() => setDraft({ recurring: false, kind: 'expense', item: null })}
          >
            +
          </button>
        </>
      )}

      {draft && <FinanceForm draft={draft} month={month} onClose={() => setDraft(null)} onChanged={changed} />}
      {valueItem && (
        <MonthValueForm item={valueItem} month={month} onClose={() => setValueItem(null)} onChanged={changed} />
      )}
    </section>
  );
}

function SummaryCard({ data }: { data: FinanceMonth }) {
  const { income, expense, left, slack, ratio } = summarize(data);
  const percent = ratio !== null && Number.isFinite(ratio) ? Math.round(ratio * 100) : null;

  return (
    <div className="card finance-summary" style={{ '--level': levelColor(ratio) } as CSSProperties}>
      <dl className="finance-figures">
        <div>
          <dt>Vou gastar</dt>
          <dd className="level">{formatMoney(expense)}</dd>
        </div>
        <div>
          <dt>Disponível</dt>
          <dd>{formatMoney(income)}</dd>
        </div>
        <div className="finance-left">
          <dt>{left < 0 ? 'Vai faltar' : 'Vai sobrar'}</dt>
          <dd className="level">{formatMoney(Math.abs(left))}</dd>
        </div>
      </dl>
      <div className="finance-bar" aria-hidden>
        <span style={{ width: `${Math.min(ratio ?? 0, 1) * 100}%` }} />
      </div>
      <p className="small hint">
        <strong className="level">{levelLabel(ratio)}</strong>
        {percent !== null && <span className="muted"> · {percent}% do disponível</span>}
      </p>
      {slack > 0 && (
        <p className="muted small hint">
          Contas variáveis em aberto entram pelo máximo. Se vierem no mínimo, o gasto cai para{' '}
          {formatMoney(expense - slack)}.
        </p>
      )}
    </div>
  );
}

interface ColumnProps {
  title: string;
  kind: FinanceKind;
  data: FinanceMonth;
  onOpen: (d: FinanceDraft) => void;
  onValue: (r: RecurringItem) => void;
}

function Column({ title, kind, data, onOpen, onValue }: ColumnProps) {
  const recurring = data.recurring.filter((r) => r.kind === kind);
  const oneOffs = data.oneOffs.filter((o) => o.kind === kind);

  return (
    <div>
      <div className="finance-column-title">
        <h2>{title}</h2>
        <strong>{formatMoney(totalOf(data, kind))}</strong>
      </div>

      <Group title="Todo mês" empty={recurring.length === 0} onAdd={() => onOpen({ recurring: true, kind, item: null })}>
        {recurring.map((r) => {
          const pending = isVariable(r) && r.monthAmount === null;
          return (
            <Row
              key={r.id}
              title={r.title}
              notes={r.notes}
              category={r.category}
              meta={
                isVariable(r)
                  ? `entre ${formatMoney(r.minAmount)} e ${formatMoney(r.maxAmount)}`
                  : r.monthAmount !== null
                    ? `normalmente ${formatMoney(r.maxAmount)}`
                    : ''
              }
              amount={`${pending ? 'até ' : ''}${formatMoney(expectedAmount(r))}`}
              onOpen={() => onOpen({ recurring: true, kind, item: r })}
              action={
                <button
                  className="link small"
                  aria-label={`${pending ? 'Informar valor' : 'Ajustar mês'}: ${r.title}`}
                  onClick={() => onValue(r)}
                >
                  {pending ? 'Informar valor' : 'Ajustar mês'}
                </button>
              }
            />
          );
        })}
      </Group>

      <Group title="Só neste mês" empty={oneOffs.length === 0} onAdd={() => onOpen({ recurring: false, kind, item: null })}>
        {oneOffs.map((o) => (
          <Row
            key={o.id}
            title={o.title}
            notes={o.notes}
            category={o.category}
            amount={formatMoney(o.amount)}
            onOpen={() => onOpen({ recurring: false, kind, item: o })}
          />
        ))}
      </Group>
    </div>
  );
}

function Group({ title, empty, onAdd, children }: { title: string; empty: boolean; onAdd: () => void; children: ReactNode }) {
  return (
    <div className="reminder-group">
      <div className="finance-group-title">
        <h3 className="group-title">{title}</h3>
        <button className="link small" onClick={onAdd}>
          + Adicionar
        </button>
      </div>
      {empty ? <p className="muted small finance-empty">Nada cadastrado.</p> : <ul className="reminder-list">{children}</ul>}
    </div>
  );
}

interface RowProps {
  title: string;
  notes: string;
  category: ExpenseCategory | null;
  meta?: string;
  amount: string;
  onOpen: () => void;
  action?: ReactNode;
}

function Row({ title, notes, category, meta, amount, onOpen, action }: RowProps) {
  return (
    <li className="reminder-row">
      <button className="reminder-body" onClick={onOpen}>
        <span className="reminder-title">{title}</span>
        {(category || meta || notes) && (
          <span className="reminder-meta">
            {category && <span className="finance-category">{categoryLabel(category)}</span>}
            {meta && <span>{meta}</span>}
            {notes && <span className="reminder-notes">{notes}</span>}
          </span>
        )}
      </button>
      <div className="finance-amount">
        <strong>{amount}</strong>
        {action}
      </div>
    </li>
  );
}
