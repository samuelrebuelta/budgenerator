import { money, taskAmount } from '../lib/budgetMath.js';
import { toDateKey } from '../lib/dateKey.js';
import { projectProgressPercent } from './progress.js';
import type { ProjectProgressHistoryPoint, ProjectProgressMode, ProjectWorkItem } from './types';

const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function isValidDateKey(value: string) {
  if (!DATE_ONLY_PATTERN.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const candidate = new Date(0);
  candidate.setFullYear(year!, month! - 1, day!);
  candidate.setHours(0, 0, 0, 0);
  return (
    candidate.getFullYear() === year &&
    candidate.getMonth() === month! - 1 &&
    candidate.getDate() === day
  );
}

export function getProjectLocalDateKey(value: string): string {
  if (DATE_ONLY_PATTERN.test(value)) {
    if (!isValidDateKey(value)) throw new Error('La fecha de finalización no es válida.');
    return value;
  }

  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) throw new Error('La fecha de finalización no es válida.');
  return toDateKey(parsed);
}

export function normalizeProjectCompletionDate(value: string, today = toDateKey(new Date())) {
  const normalized = getProjectLocalDateKey(value);
  if (!isValidDateKey(today) || normalized > today)
    throw new Error('La fecha de finalización no puede ser futura.');
  return normalized;
}

export function latestActiveCompletionDate(workItems: readonly ProjectWorkItem[]) {
  let latest: string | undefined;
  for (const item of workItems) {
    if (item.voidedAt) continue;
    for (const task of item.tasks) {
      if (!task.completedAt) continue;
      try {
        const key = getProjectLocalDateKey(task.completedAt);
        if (!latest || key > latest) latest = key;
      } catch {
        // Like progress history, ignore malformed legacy dates in the local projection.
      }
    }
  }
  return latest;
}

export function calculateProjectProgressHistory(
  workItems: ProjectWorkItem[],
  mode: ProjectProgressMode,
  options?: { totalAmount: number },
): ProjectProgressHistoryPoint[] {
  const tasks = workItems
    .filter((workItem) => !workItem.voidedAt)
    .flatMap((workItem) => workItem.tasks);
  if (!tasks.length) return [];

  const completedByDate = new Map<string, { concepts: number; amount: number }>();
  for (const task of tasks) {
    if (!task.completedAt) continue;
    try {
      const date = getProjectLocalDateKey(task.completedAt);
      const total = completedByDate.get(date) ?? { concepts: 0, amount: 0 };
      total.concepts += 1;
      total.amount = money(total.amount + Math.max(0, taskAmount(task)));
      completedByDate.set(date, total);
    } catch {
      // Malformed historical timestamps should not prevent the project detail from rendering.
    }
  }
  if (!completedByDate.size) return [];

  const totalConcepts = tasks.length;
  // Without an explicit project total, keep the web's work-item weighting.
  const totalAmount =
    options?.totalAmount ??
    money(tasks.reduce((total, task) => total + Math.max(0, taskAmount(task)), 0));
  const useAmount = mode === 'amount' && totalAmount > 0;
  let completedConcepts = 0;
  let completedAmount = 0;
  const result: ProjectProgressHistoryPoint[] = [];

  for (const [date, completion] of [...completedByDate.entries()].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    completedConcepts += completion.concepts;
    completedAmount = money(completedAmount + completion.amount);
    let percent: number;
    if (options) {
      percent = projectProgressPercent(
        mode,
        totalConcepts,
        completedConcepts,
        totalAmount,
        completedAmount,
      );
    } else {
      const roundedPercent = Math.round(
        useAmount
          ? (completedAmount / totalAmount) * 100
          : (completedConcepts / totalConcepts) * 100,
      );
      percent = completedConcepts === totalConcepts ? 100 : Math.min(99, roundedPercent);
    }
    result.push({ date, percent, completedConcepts });
  }

  return result;
}
