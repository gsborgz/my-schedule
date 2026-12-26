import type { FinanceKind, FinanceMonth, OneOffItem, RecurringItem } from '../../types';

/**
 * Quanto um recorrente pesa no mês: o valor real, se já informado; senão, o máximo da
 * faixa, para a sobra prevista nunca ser otimista demais.
 */
export function expectedAmount(r: RecurringItem): number {
  return r.monthAmount ?? r.maxAmount;
}

export function isVariable(r: RecurringItem): boolean {
  return r.minAmount !== r.maxAmount;
}

export interface Summary {
  income: number;
  expense: number;
  left: number;
  /** quanto a mais sobra se as contas variáveis ainda em aberto vierem no mínimo */
  slack: number;
  /** gasto / disponível; Infinity se há gasto sem nada disponível; null se não há nada no mês */
  ratio: number | null;
}

/** Soma de avulsos; inativos não contam. */
export function sumOneOffs(items: OneOffItem[]): number {
  return items.filter((o) => o.active).reduce((sum, o) => sum + o.amount, 0);
}

/** Soma dos gastos ou dos ganhos; itens inativos não contam. */
export function totalOf(data: FinanceMonth, kind: FinanceKind): number {
  const recurring = data.recurring.filter((r) => r.active && r.kind === kind).reduce((sum, r) => sum + expectedAmount(r), 0);
  return recurring + sumOneOffs(data.oneOffs.filter((o) => o.kind === kind));
}

/** Valor médio por item, em centavos. Inativos e zerados (não houve no mês) não contam; null se não sobra nenhum. */
export function averageOf(data: FinanceMonth, kind: FinanceKind): number | null {
  const count =
    data.recurring.filter((r) => r.active && r.kind === kind && expectedAmount(r) > 0).length +
    data.oneOffs.filter((o) => o.active && o.kind === kind && o.amount > 0).length;
  return count > 0 ? Math.round(totalOf(data, kind) / count) : null;
}

export function summarize(data: FinanceMonth): Summary {
  const income = totalOf(data, 'income');
  const expense = totalOf(data, 'expense');
  const slack = data.recurring
    .filter((r) => r.active && r.kind === 'expense' && r.monthAmount === null)
    .reduce((sum, r) => sum + r.maxAmount - r.minAmount, 0);
  const ratio = income > 0 ? expense / income : expense > 0 ? Infinity : null;
  return { income, expense, left: income - expense, slack, ratio };
}

// Pontos da escala de cor: verde até 50% do disponível, laranja em 80%, vermelho em 100%.
const GREEN_UNTIL = 0.5;
const ORANGE_AT = 0.8;

/** Cor contínua verde → laranja → vermelho conforme o gasto se aproxima do disponível. */
export function levelColor(ratio: number | null): string {
  if (ratio === null) return 'var(--text)';
  if (ratio <= GREEN_UNTIL) return 'var(--level-ok)';
  if (ratio >= 1) return 'var(--level-bad)';
  const [from, to, t] =
    ratio < ORANGE_AT
      ? ['ok', 'warn', (ratio - GREEN_UNTIL) / (ORANGE_AT - GREEN_UNTIL)]
      : ['warn', 'bad', (ratio - ORANGE_AT) / (1 - ORANGE_AT)];
  return `color-mix(in oklch, var(--level-${from}), var(--level-${to}) ${Math.round(Number(t) * 100)}%)`;
}

/** O mesmo nível em texto, para não depender só da cor. */
export function levelLabel(ratio: number | null): string {
  if (ratio === null) return 'Nenhum valor neste mês';
  if (ratio > 1) return 'Acima do disponível';
  if (ratio >= 0.9) return 'No limite';
  if (ratio >= 0.7) return 'Atenção';
  return 'Folga tranquila';
}
