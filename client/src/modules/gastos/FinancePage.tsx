import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { categoryLabel, EXPENSE_CATEGORIES, type ExpenseCategory } from '../../../../shared/finance';
import { api } from '../../lib/api';
import { addMonths, formatDateTime, formatMoney, monthLabel, toMonth } from '../../lib/money';
import type { FinanceKind, FinanceMonth, OneOffItem, RecurringItem } from '../../types';
import { carriedMonth, cycleStart, inCycle, isTransport } from './cycle';
import { FinanceForm, type FinanceDraft } from './FinanceForm';
import { MonthValueForm } from './MonthValueForm';
import {
  averageOf,
  expectedAmount,
  isVariable,
  levelColor,
  levelLabel,
  sumOneOffs,
  summarize,
  totalOf,
} from './summary';

/** `carried`: transportes do mês anterior que ainda estão no ciclo atual (só exibição). */
type PageData = FinanceMonth & { carried: OneOffItem[] };

/** Filtro da coluna Gastos; 'none' = sem categoria. */
type CategoryFilter = 'all' | 'none' | ExpenseCategory;

const COLUMNS: { kind: FinanceKind; title: string }[] = [
  { kind: 'expense', title: 'Gastos' },
  { kind: 'income', title: 'Ganhos' },
];

export function FinancePage() {
  const [month, setMonth] = useState(() => toMonth(new Date()));
  const [data, setData] = useState<PageData | null>(null);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<FinanceDraft | null>(null);
  const [valueItem, setValueItem] = useState<RecurringItem | null>(null);
  const [filter, setFilter] = useState<CategoryFilter>('all');
  const lastRequest = useRef(0);

  const load = useCallback(() => {
    // Trocando de mês rápido, só a resposta do último pedido vale.
    const request = ++lastRequest.current;
    const now = new Date();
    const previous = carriedMonth(month, now);
    Promise.all([api.finance.month(month), previous ? api.finance.month(previous) : null])
      .then(([current, before]) => {
        if (request !== lastRequest.current) return;
        const carried = before?.oneOffs.filter((o) => isTransport(o) && inCycle(o, now)) ?? [];
        setData({ ...current, carried });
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

  async function toggle(action: Promise<unknown>) {
    try {
      await action;
      load();
    } catch (err) {
      setError((err as Error).message);
    }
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
            {COLUMNS.map(({ kind, title }) => (
              <Column
                key={kind}
                kind={kind}
                title={title}
                data={loaded}
                filter={kind === 'expense' ? filter : 'all'}
                onFilter={setFilter}
                onOpen={setDraft}
                onValue={setValueItem}
                onToggle={toggle}
              />
            ))}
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
  kind: FinanceKind;
  title: string;
  data: PageData;
  filter: CategoryFilter;
  onFilter: (f: CategoryFilter) => void;
  onOpen: (d: FinanceDraft) => void;
  onValue: (r: RecurringItem) => void;
  onToggle: (action: Promise<unknown>) => void;
}

function Column({ kind, title, data, filter, onFilter, onOpen, onValue, onToggle }: ColumnProps) {
  const matches = (item: RecurringItem | OneOffItem) =>
    item.kind === kind && (filter === 'all' || (item.category ?? 'none') === filter);
  const recurring = data.recurring.filter(matches);
  const ofMonth = data.oneOffs.filter(matches);

  // O filtro só oferece o que existe no mês (e a opção escolhida, para não sumir ao trocar de mês).
  const used = new Set<CategoryFilter>(
    [...data.recurring, ...data.oneOffs, ...data.carried].filter((i) => i.kind === kind).map((i) => i.category ?? 'none'),
  );
  const filterOptions = [...EXPENSE_CATEGORIES, { id: 'none' as const, label: 'Sem categoria' }].filter(
    (c) => used.has(c.id) || c.id === filter,
  );

  // No mês atual, os avulsos de transporte seguem o ciclo que começou no último dia 4 (ver cycle.ts).
  const now = new Date();
  const cycle = data.month === toMonth(now);
  const cycleLabel = cycleStart(now).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
  const hidden = cycle ? ofMonth.filter((o) => isTransport(o) && !inCycle(o, now)) : [];
  const carried = cycle ? data.carried.filter(matches) : [];
  const oneOffs = [...carried, ...ofMonth.filter((o) => !hidden.includes(o))];
  const listed = { ...data, recurring, oneOffs };
  const total = totalOf(listed, kind);
  const average = averageOf(listed, kind);
  const filterLabel = filterOptions.find((c) => c.id === filter)?.label;
  const [showHidden, setShowHidden] = useState(false);

  // Pré-selecionada ao adicionar; com filtro, o item novo já aparece na lista.
  const category = filter === 'all' || filter === 'none' ? undefined : filter;
  const emptyText = filter === 'all' ? 'Nada cadastrado.' : 'Nada nesta categoria.';

  const savedAt = (item: RecurringItem | OneOffItem) =>
    isTransport(item) ? `Salvo em ${formatDateTime(item.createdAt)}` : undefined;

  // Só gastos podem ser inativados.
  const toggleButton = (item: { title: string; active: boolean }, save: (active: boolean) => Promise<unknown>) =>
    kind === 'expense' && (
      <button
        className="link small"
        aria-label={`${item.active ? 'Inativar' : 'Ativar'}: ${item.title}`}
        onClick={() => onToggle(save(!item.active))}
      >
        {item.active ? 'Inativar' : 'Ativar'}
      </button>
    );

  const oneOffRow = (o: OneOffItem) => (
    <Row
      key={o.id}
      title={o.title}
      active={o.active}
      notes={o.notes}
      category={o.category}
      savedAt={savedAt(o)}
      meta={o.month !== data.month ? `conta em ${monthLabel(o.month)}` : ''}
      amount={formatMoney(o.amount)}
      onOpen={() => onOpen({ recurring: false, kind, item: o })}
      action={toggleButton(o, (active) => api.finance.setOneOffActive(o.id, active))}
    />
  );

  return (
    <div>
      <div className="finance-column-title">
        <h2>{title}</h2>
        <strong>{formatMoney(total)}</strong>
      </div>

      {kind === 'expense' && filterOptions.length > 0 && (
        <select
          className="finance-filter"
          aria-label="Filtrar gastos por categoria"
          value={filter}
          onChange={(e) => onFilter(e.target.value as CategoryFilter)}
        >
          <option value="all">Todas as categorias</option>
          {filterOptions.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
      )}

      <Group
        title="Todo mês"
        empty={recurring.length === 0}
        emptyText={emptyText}
        onAdd={() => onOpen({ recurring: true, kind, category, item: null })}
      >
        {recurring.map((r) => {
          const pending = isVariable(r) && r.monthAmount === null;
          return (
            <Row
              key={r.id}
              title={r.title}
              active={r.active}
              notes={r.notes}
              category={r.category}
              savedAt={savedAt(r)}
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
                <>
                  {toggleButton(r, (active) => api.finance.setRecurringActive(r.id, data.month, active))}
                  {r.active && (
                    <button
                      className="link small"
                      aria-label={`${pending ? 'Informar valor' : 'Ajustar mês'}: ${r.title}`}
                      onClick={() => onValue(r)}
                    >
                      {pending ? 'Informar valor' : 'Ajustar mês'}
                    </button>
                  )}
                </>
              }
            />
          );
        })}
      </Group>

      <Group
        title={cycle && filter === 'transport' ? `Desde ${cycleLabel}` : 'Só neste mês'}
        empty={oneOffs.length === 0}
        emptyText={emptyText}
        onAdd={() => onOpen({ recurring: false, kind, category, item: null })}
      >
        {oneOffs.map(oneOffRow)}
      </Group>

      {kind === 'expense' && (
        <div className="finance-total">
          <div className="finance-average">
            <span>{filterLabel ? `Média por gasto · ${filterLabel}` : 'Média por gasto'}</span>
            <span>{average === null ? '—' : formatMoney(average)}</span>
          </div>
          <div>
            <span>{filterLabel ? `Total · ${filterLabel}` : 'Total de gastos'}</span>
            <strong>{formatMoney(total)}</strong>
          </div>
        </div>
      )}

      {hidden.length > 0 && (
        <div className="reminder-group">
          <button className="group-title as-button" onClick={() => setShowHidden((v) => !v)} aria-expanded={showHidden}>
            {showHidden ? '▾' : '▸'} Transporte antes de {cycleLabel} <span className="muted">{hidden.length}</span>
          </button>
          <p className="muted small finance-empty">{formatMoney(sumOneOffs(hidden))} já somados em “Vou gastar”.</p>
          {showHidden && <ul className="reminder-list finance-hidden">{hidden.map(oneOffRow)}</ul>}
        </div>
      )}
    </div>
  );
}

interface GroupProps {
  title: string;
  empty: boolean;
  emptyText: string;
  onAdd: () => void;
  children: ReactNode;
}

function Group({ title, empty, emptyText, onAdd, children }: GroupProps) {
  return (
    <div className="reminder-group">
      <div className="finance-group-title">
        <h3 className="group-title">{title}</h3>
        <button className="link small" onClick={onAdd}>
          + Adicionar
        </button>
      </div>
      {empty ? <p className="muted small finance-empty">{emptyText}</p> : <ul className="reminder-list">{children}</ul>}
    </div>
  );
}

interface RowProps {
  title: string;
  active: boolean;
  notes: string;
  category: ExpenseCategory | null;
  meta?: string;
  savedAt?: string;
  amount: string;
  onOpen: () => void;
  action?: ReactNode;
}

function Row({ title, active, notes, category, meta, savedAt, amount, onOpen, action }: RowProps) {
  return (
    <li className={`reminder-row ${active ? '' : 'inactive'}`}>
      <button className="reminder-body" onClick={onOpen}>
        <span className="reminder-title">
          {title}
          {!active && <span className="status-pill">Inativo</span>}
        </span>
        {(category || meta || savedAt || notes) && (
          <span className="reminder-meta">
            {category && <span className="finance-category">{categoryLabel(category)}</span>}
            {meta && <span>{meta}</span>}
            {savedAt && <span>{savedAt}</span>}
            {notes && <span className="reminder-notes">{notes}</span>}
          </span>
        )}
      </button>
      <div className="finance-amount">
        <strong>{amount}</strong>
        {action && <span className="finance-actions">{action}</span>}
      </div>
    </li>
  );
}
