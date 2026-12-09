import { config } from './config.js';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export interface LocalTime {
  /** "YYYY-MM-DD" */
  date: string;
  /** "HH:MM" */
  time: string;
  /** 0 = domingo */
  weekday: number;
  /** minutos desde 00:00 */
  minutes: number;
  /** "YYYY-MM-DDTHH:MM": ordenável como texto */
  stamp: string;
}

/** Data/hora de um instante no fuso do app (APP_TIMEZONE), independente do fuso do servidor. */
export function localTime(instant: number | Date = Date.now(), timeZone = config.timeZone): LocalTime {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant);
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  const date = `${get('year')}-${get('month')}-${get('day')}`;
  const time = `${get('hour')}:${get('minute')}`;
  return {
    date,
    time,
    weekday: WEEKDAYS.indexOf(get('weekday')),
    minutes: Number(get('hour')) * 60 + Number(get('minute')),
    stamp: `${date}T${time}`,
  };
}
