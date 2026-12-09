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
