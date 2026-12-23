import type { OneOffItem } from '../../types';
import { addMonths, toMonth } from '../../lib/money';

// Ciclo da coluna Transporte: todo dia 4 a lista de avulsos recomeça vazia e passa a mostrar
// só o que for salvo dali em diante. É só exibição: os totais do mês não mudam.

export const CYCLE_START_DAY = 4;

/** Início do ciclo atual: o dia 4 mais recente, à 0h no fuso local. */
export function cycleStart(now: Date): Date {
  const monthsBack = now.getDate() >= CYCLE_START_DAY ? 0 : 1;
  return new Date(now.getFullYear(), now.getMonth() - monthsBack, CYCLE_START_DAY);
}

export function inCycle(item: OneOffItem, now: Date): boolean {
  return new Date(item.createdAt) >= cycleStart(now);
}

/**
 * Do dia 1 ao 3, o ciclo ainda inclui gastos lançados no mês anterior. Devolve esse mês
 * quando `month` é o atual e estamos nesses dias; senão, null.
 */
export function carriedMonth(month: string, now: Date): string | null {
  return month === toMonth(now) && now.getDate() < CYCLE_START_DAY ? addMonths(month, -1) : null;
}
