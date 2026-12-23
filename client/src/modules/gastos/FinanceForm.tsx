import { useState, type FormEvent } from 'react';
import { EXPENSE_CATEGORIES, type ExpenseCategory } from '../../../../shared/finance';
import { Modal } from '../../components/Modal';
import { api } from '../../lib/api';
import { formatMoney, monthLabel } from '../../lib/money';
import type { FinanceKind, OneOffItem, RecurringItem } from '../../types';
import { MoneyInput } from './MoneyInput';
import { isVariable } from './summary';

/** O que o formulário edita; `item: null` = novo (aí tipo e frequência podem ser trocados). */
export type FinanceDraft = {
  kind: FinanceKind;
  /** categoria inicial de um item novo */
  category?: ExpenseCategory;
} & ({ recurring: true; item: RecurringItem | null } | { recurring: false; item: OneOffItem | null });

interface Props {
  draft: FinanceDraft;
  month: string;
  onClose: () => void;
  onChanged: () => void;
}

export function FinanceForm({ draft, month: viewedMonth, onClose, onChanged }: Props) {
  const { item } = draft;
  // Um avulso fica no próprio mês, mesmo se editado a partir de outro (ver cycle.ts).
  const month = !draft.recurring && draft.item ? draft.item.month : viewedMonth;
  const [kind, setKind] = useState(draft.kind);
  const [recurring, setRecurring] = useState(draft.recurring);
  const [title, setTitle] = useState(item?.title ?? '');
  const [notes, setNotes] = useState(item?.notes ?? '');
  const [category, setCategory] = useState<ExpenseCategory | null>(item ? item.category : (draft.category ?? null));
  const [ranged, setRanged] = useState(draft.recurring && draft.item !== null && isVariable(draft.item));
  const [min, setMin] = useState<number | null>(draft.recurring ? (draft.item?.minAmount ?? null) : null);
  /** valor único ou, na faixa, o máximo */
  const [amount, setAmount] = useState<number | null>(
    draft.recurring ? (draft.item?.maxAmount ?? null) : (draft.item?.amount ?? null),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const variable = ranged && recurring && kind === 'expense';
  const label = monthLabel(month);

  async function run(action: () => Promise<unknown>) {
    setSaving(true);
    setError('');
    try {
      await action();
      onChanged();
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!amount) return setError('Informe um valor maior que zero');
    if (variable && (min === null || min >= amount)) return setError('O valor mínimo precisa ser menor que o máximo');
    const common = { kind, title, notes, category: kind === 'expense' ? category : null, month };
    run(() => {
      if (recurring) {
        const input = { ...common, minAmount: variable ? min! : amount, maxAmount: amount };
        return item ? api.finance.updateRecurring(item.id, input) : api.finance.createRecurring(input);
      }
      const input = { ...common, amount };
      return item ? api.finance.updateOneOff(item.id, input) : api.finance.createOneOff(input);
    });
  }

  function end() {
    if (!item || !confirm(`Encerrar "${item.title}" a partir de ${label}? Os meses anteriores são mantidos.`)) return;
    run(() => api.finance.endRecurring(item.id, month));
  }

  function remove() {
    if (!item) return;
    const question = recurring
      ? `Excluir "${item.title}" de TODOS os meses, inclusive os anteriores?`
      : `Excluir "${item.title}"?`;
    if (!confirm(question)) return;
    run(() => (recurring ? api.finance.removeRecurring(item.id) : api.finance.removeOneOff(item.id)));
  }

  let hint = `Conta só em ${label}.`;
  if (recurring && !item) hint = `Aparece todo mês, a partir de ${label}.`;
  else if (recurring) hint = `Um novo valor vale de ${label} em diante; os meses anteriores não mudam.`;

  const noun = kind === 'expense' ? 'gasto' : 'ganho';
  const canEnd = draft.recurring && draft.item !== null && draft.item.startMonth < month;

  return (
    <Modal title={`${item ? 'Editar' : 'Novo'} ${noun}`} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        {!item && (
          <>
            <Segmented
              label="Tipo"
              value={kind}
              onChange={setKind}
              options={[
                ['expense', 'Gasto'],
                ['income', 'Ganho'],
              ]}
            />
            <Segmented
              label="Frequência"
              value={recurring}
              onChange={setRecurring}
              options={[
                [true, 'Todo mês'],
                [false, 'Só neste mês'],
              ]}
            />
          </>
        )}

        <label>
          Nome
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={kind === 'income' ? 'Ex.: Salário líquido' : category === 'transport' ? 'Ex.: Uber' : 'Ex.: Conta de luz'}
            maxLength={120}
            autoFocus
            required
          />
        </label>

        {kind === 'expense' && (
          <label>
            Categoria
            <select value={category ?? ''} onChange={(e) => setCategory((e.target.value || null) as ExpenseCategory | null)}>
              <option value="">Sem categoria</option>
              {EXPENSE_CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
        )}

        {recurring && kind === 'expense' && (
          <Segmented
            label="Tipo de valor"
            value={ranged}
            onChange={setRanged}
            options={[
              [false, 'Valor fixo'],
              [true, 'Valor variável'],
            ]}
          />
        )}

        {variable ? (
          <div className="row gap">
            <label className="grow">
              Mínimo
              <MoneyInput value={min} onChange={setMin} required />
            </label>
            <label className="grow">
              Máximo
              <MoneyInput value={amount} onChange={setAmount} required />
            </label>
          </div>
        ) : (
          <label>
            Valor
            <MoneyInput value={amount} onChange={setAmount} required />
          </label>
        )}
        <p className="muted small hint">
          {hint}
          {variable &&
            ` Até você informar o valor real do mês, o total considera o máximo${amount ? ` (${formatMoney(amount)})` : ''}.`}
        </p>

        <label>
          Observações
          <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Opcional" />
        </label>

        {error && <p className="error">{error}</p>}

        {canEnd && (
          <button type="button" className="btn" onClick={end} disabled={saving}>
            Encerrar a partir de {label}
          </button>
        )}
        <div className="form-actions">
          {item && (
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

interface SegmentedProps<T> {
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: [T, string][];
}

function Segmented<T extends string | boolean>({ label, value, onChange, options }: SegmentedProps<T>) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={text} type="button" className={v === value ? 'on' : ''} aria-pressed={v === value} onClick={() => onChange(v)}>
          {text}
        </button>
      ))}
    </div>
  );
}
