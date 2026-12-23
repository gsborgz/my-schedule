import { formatMoney } from '../../lib/money';

interface Props {
  /** centavos; null = vazio */
  value: number | null;
  onChange: (cents: number | null) => void;
  autoFocus?: boolean;
  required?: boolean;
}

/** Campo de dinheiro no estilo dos apps de banco: os dígitos entram pelos centavos. */
export function MoneyInput({ value, onChange, autoFocus, required }: Props) {
  const text = value === null ? '' : formatMoney(value);

  function change(next: string) {
    const digits = next.replace(/\D/g, '').slice(0, 10);
    // Apagar até restarem só zeros esvazia o campo; digitar 0 é um valor válido.
    const erased = next.length < text.length && Number(digits) === 0;
    onChange(!digits || erased ? null : Number(digits));
  }

  return (
    <input
      value={text}
      onChange={(e) => change(e.target.value)}
      placeholder="R$ 0,00"
      inputMode="numeric"
      autoComplete="off"
      autoFocus={autoFocus}
      required={required}
    />
  );
}
