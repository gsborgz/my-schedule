// Categorias dos gastos. Fonte única, usada pelo servidor (validação) e pelo frontend
// (formulário e lista). O `id` fica gravado no banco: pode mudar o `label` à vontade,
// mas não troque nem remova um `id` que já esteja em uso.

export const EXPENSE_CATEGORIES = [
  { id: 'home', label: 'Casa' },
  { id: 'bills', label: 'Contas' },
  { id: 'food', label: 'Alimentação' },
  { id: 'transport', label: 'Transporte' },
  { id: 'health', label: 'Saúde' },
  { id: 'courses', label: 'Cursos' },
  { id: 'entertainment', label: 'Entretenimento' },
  { id: 'shopping', label: 'Compras' },
  { id: 'other', label: 'Outros' },
] as const;

export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number]['id'];

export function isExpenseCategory(v: unknown): v is ExpenseCategory {
  return EXPENSE_CATEGORIES.some((c) => c.id === v);
}

export function categoryLabel(id: ExpenseCategory): string {
  return EXPENSE_CATEGORIES.find((c) => c.id === id)?.label ?? id;
}
