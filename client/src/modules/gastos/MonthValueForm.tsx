import { useState, type FormEvent } from 'react';
import { Modal } from '../../components/Modal';
import { api } from '../../lib/api';
import { formatMoney, monthLabel } from '../../lib/money';
import type { RecurringItem } from '../../types';
import { MoneyInput } from './MoneyInput';
import { isVariable } from './summary';

interface Props {
  item: RecurringItem;
  month: string;
  onClose: () => void;
  onChanged: () => void;
}

/** Valor real de um item mensal em um mês específico (ex.: a conta de luz chegou). */
export function MonthValueForm({ item, month, onClose, onChanged }: Props) {
  const [amount, setAmount] = useState<number | null>(item.monthAmount);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function save(value: number | null) {
    setSaving(true);
    setError('');
    try {
      await api.finance.setMonthAmount(item.id, month, value);
      onChanged();
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (amount !== null) save(amount);
  }

  const registered = isVariable(item)
    ? `entre ${formatMoney(item.minAmount)} e ${formatMoney(item.maxAmount)}`
    : formatMoney(item.maxAmount);

  return (
    <Modal title={item.title} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <label>
          Valor em {monthLabel(month)}
          <MoneyInput value={amount} onChange={setAmount} autoFocus required />
        </label>
        <p className="muted small hint">
          Valor cadastrado: {registered}. O que você informar aqui vale só para este mês; use R$ 0,00 se não houver
          {item.kind === 'expense' ? ' esse gasto' : ' esse ganho'} nele.
        </p>

        {error && <p className="error">{error}</p>}

        <div className="form-actions">
          {item.monthAmount !== null && (
            <button type="button" className="btn" onClick={() => save(null)} disabled={saving}>
              Usar cadastrado
            </button>
          )}
          <span className="grow" />
          <button type="button" className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn primary" disabled={saving || amount === null}>
            {saving ? 'Salvando…' : 'Salvar'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
