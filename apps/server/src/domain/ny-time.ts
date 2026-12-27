import type { ISODate } from '@st/core';
import { utcStampDate } from '../db/utc-stamp';

const ET_FMT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function todayEt(date: Date = new Date()): string {
  return ET_FMT.format(date);
}

/** The New York day of a stored UTC stamp (`YYYY-MM-DD HH:MM:SS`, a run's or a row's `createdAt`); null when it is missing or unreadable. */
export function createdOnNy(createdAt: string | undefined): ISODate | null {
  if (createdAt === undefined) return null;
  const at = utcStampDate(createdAt);
  return Number.isNaN(at.getTime()) ? null : todayEt(at);
}

const ET_TIME_FMT = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/New_York',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** 'HH:MM' (24 h) in New York. */
export function etTime(date: Date = new Date()): string {
  return ET_TIME_FMT.format(date);
}

const ET_CLOCK_FMT = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/New_York',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/** 'HH:MM:SS' (24 h) in New York. */
export function etClock(date: Date = new Date()): string {
  return ET_CLOCK_FMT.format(date);
}
