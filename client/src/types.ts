import type { ExpenseCategory } from '../../shared/finance';
import type { RepeatType } from '../../shared/recurrence';

export type { RepeatType };

export interface Activity {
  id: number;
  title: string;
  notes: string;
  /** weekly: dias da semana escolhidos · interval: a cada N dias a partir de startDate */
  repeatType: RepeatType;
  /** weekly: 0 = domingo ... 6 = sábado */
  days: number[];
  /** interval: primeira ocorrência, "YYYY-MM-DD" */
  startDate: string | null;
  /** interval: repete a cada N dias */
  intervalDays: number | null;
  startTime: string;
  endTime: string | null;
  /** minutos antes do início; null = sem lembrete */
  remindBefore: number | null;
  color: string;
  enabled: boolean;
}

export type ActivityInput = Omit<Activity, 'id'>;

export interface Reminder {
  id: number;
  title: string;
  notes: string;
  /** "YYYY-MM-DD" ou null */
  dueDate: string | null;
  /** "HH:MM" ou null (exige dueDate). Push só é enviado com data e hora. */
  dueTime: string | null;
  /** ISO de quando foi concluído, ou null */
  doneAt: string | null;
}

export type ReminderInput = Pick<Reminder, 'title' | 'notes' | 'dueDate' | 'dueTime'>;

// Módulo Gastos. Valores em centavos; meses "YYYY-MM".
export type FinanceKind = 'expense' | 'income';

/** Gasto ou ganho que se repete todo mês. Valor fixo: minAmount === maxAmount. */
export interface RecurringItem {
  id: number;
  kind: FinanceKind;
  title: string;
  notes: string;
  /** só em gastos; null = sem categoria */
  category: ExpenseCategory | null;
  startMonth: string;
  endMonth: string | null;
  minAmount: number;
  maxAmount: number;
  /** false = aparece na lista, mas não entra nos totais */
  active: boolean;
  /** valor real informado para o mês consultado, ou null */
  monthAmount: number | null;
  /** ISO de quando foi salvo pela primeira vez */
  createdAt: string;
}

export interface OneOffItem {
  id: number;
  kind: FinanceKind;
  title: string;
  notes: string;
  /** só em gastos; null = sem categoria */
  category: ExpenseCategory | null;
  month: string;
  amount: number;
  active: boolean;
  /** ISO de quando foi salvo pela primeira vez */
  createdAt: string;
}

export interface FinanceMonth {
  month: string;
  recurring: RecurringItem[];
  oneOffs: OneOffItem[];
}

/** `month`: mês a partir do qual o item (ou o novo valor) vale. */
export type RecurringInput = Pick<
  RecurringItem,
  'kind' | 'title' | 'notes' | 'category' | 'minAmount' | 'maxAmount'
> & { month: string };
export type OneOffInput = Omit<OneOffItem, 'id' | 'active' | 'createdAt'>;
