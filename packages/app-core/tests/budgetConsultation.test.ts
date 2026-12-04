import { expect, it, vi } from 'vitest';
import { formatLegacyBudgetDate, isEmptyBudgetHistory } from '../src/budgetConsultation';

it('presenta un día civil sin adelantarlo ni atrasarlo y no normaliza fechas imposibles', () => {
  vi.stubEnv('TZ', 'America/Los_Angeles');
  try {
    expect(formatLegacyBudgetDate('2024-02-29')).toContain('29 feb');
    expect(formatLegacyBudgetDate('2025-02-29')).toBe('Fecha no disponible');
    expect(formatLegacyBudgetDate('2026-03-01T00:00:00Z')).toBe('Fecha no disponible');
    expect(formatLegacyBudgetDate('')).toBe('Sin fecha');
  } finally {
    vi.unstubAllEnvs();
  }
});

it('la ausencia de registros solo acredita historial vacío después de una lectura completa', () => {
  const empty = { records: [], listIssues: [], legacyCount: 0, historyConfirmed: true };
  expect(isEmptyBudgetHistory(empty)).toBe(true);
  expect(isEmptyBudgetHistory({ ...empty, historyConfirmed: false })).toBe(false);
  expect(isEmptyBudgetHistory({ ...empty, legacyCount: 1 })).toBe(false);
  expect(isEmptyBudgetHistory({ ...empty, records: [{ id: 'existing' }] })).toBe(false);
  expect(isEmptyBudgetHistory({ ...empty, listIssues: [{ stage: 'root.shape' }] })).toBe(false);
});
