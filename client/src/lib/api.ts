import type {
  Activity,
  ActivityInput,
  FinanceMonth,
  OneOffInput,
  OneOffItem,
  RecurringInput,
  RecurringItem,
  Reminder,
  ReminderInput,
} from '../types';

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  if (!res.ok) {
    if (res.status === 401 && url !== '/api/login') window.dispatchEvent(new Event('auth:expired'));
    const data = await res.json().catch(() => ({}));
    throw new ApiError(res.status, data.error ?? `Erro ${res.status}`);
  }
  if (res.status === 204) return undefined as T;
  return res.json();
}

export const api = {
  session: () => request<{ authenticated: boolean }>('GET', '/api/session'),
  login: (password: string) => request<void>('POST', '/api/login', { password }),
  logout: () => request<void>('POST', '/api/logout'),

  activities: {
    list: () => request<Activity[]>('GET', '/api/activities'),
    create: (input: ActivityInput) => request<Activity>('POST', '/api/activities', input),
    update: (id: number, input: ActivityInput) => request<Activity>('PUT', `/api/activities/${id}`, input),
    remove: (id: number) => request<void>('DELETE', `/api/activities/${id}`),
  },

  reminders: {
    list: () => request<Reminder[]>('GET', '/api/reminders'),
    create: (input: ReminderInput) => request<Reminder>('POST', '/api/reminders', input),
    update: (id: number, input: ReminderInput) => request<Reminder>('PUT', `/api/reminders/${id}`, input),
    setDone: (id: number, done: boolean) => request<Reminder>('PATCH', `/api/reminders/${id}/done`, { done }),
    remove: (id: number) => request<void>('DELETE', `/api/reminders/${id}`),
  },

  finance: {
    month: (month: string) => request<FinanceMonth>('GET', `/api/finance/${month}`),
    createRecurring: (input: RecurringInput) => request<RecurringItem>('POST', '/api/finance/recurring', input),
    updateRecurring: (id: number, input: RecurringInput) =>
      request<RecurringItem>('PUT', `/api/finance/recurring/${id}`, input),
    /** Valor real só daquele mês; null volta para o valor cadastrado. */
    setMonthAmount: (id: number, month: string, amount: number | null) =>
      request<RecurringItem>('PUT', `/api/finance/recurring/${id}/months/${month}`, { amount }),
    /** Vale de `month` em diante. */
    setRecurringActive: (id: number, month: string, active: boolean) =>
      request<RecurringItem>('PATCH', `/api/finance/recurring/${id}/active`, { month, active }),
    endRecurring: (id: number, month: string) => request<void>('POST', `/api/finance/recurring/${id}/end`, { month }),
    removeRecurring: (id: number) => request<void>('DELETE', `/api/finance/recurring/${id}`),
    createOneOff: (input: OneOffInput) => request<OneOffItem>('POST', '/api/finance/one-offs', input),
    updateOneOff: (id: number, input: OneOffInput) => request<OneOffItem>('PUT', `/api/finance/one-offs/${id}`, input),
    setOneOffActive: (id: number, active: boolean) =>
      request<OneOffItem>('PATCH', `/api/finance/one-offs/${id}/active`, { active }),
    removeOneOff: (id: number) => request<void>('DELETE', `/api/finance/one-offs/${id}`),
  },

  push: {
    publicKey: () => request<{ publicKey: string }>('GET', '/api/push/public-key'),
    subscribe: (sub: PushSubscriptionJSON) => request<void>('POST', '/api/push/subscribe', sub),
    unsubscribe: (endpoint: string) => request<void>('POST', '/api/push/unsubscribe', { endpoint }),
    test: () =>
      request<{ delivered: number; failures: { service: string; status: number | null; message: string }[] }>(
        'POST',
        '/api/push/test',
      ),
    status: () =>
      request<{ subscriptions: number; lastCronRun: string | null; cronConfigured: boolean }>(
        'GET',
        '/api/push/status',
      ),
  },
};
