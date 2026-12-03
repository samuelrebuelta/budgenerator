import type { Project, ProjectProgress, ProjectTask, ProjectWorkItem } from './types';
import { money, taskAmount } from '../lib/budgetMath.js';

export function projectProgressPercent(
  mode: ProjectProgress['mode'],
  totalConcepts: number,
  completedConcepts: number,
  totalAmount: number,
  completedAmount: number,
) {
  if (totalConcepts === 0) return 0;
  if (completedConcepts === totalConcepts) return 100;
  const ratio =
    mode === 'amount' && totalAmount > 0
      ? completedAmount / totalAmount
      : completedConcepts / totalConcepts;
  return Math.min(99, Math.max(0, Math.round(ratio * 100)));
}

export function calculateProjectProgress(workItems: ProjectWorkItem[]): ProjectProgress {
  const tasks = workItems
    .filter((workItem) => !workItem.voidedAt)
    .flatMap((workItem) => workItem.tasks);
  const totalConcepts = tasks.length;
  const completedConcepts = tasks.filter((task) => !!task.completedAt).length;
  const lineAmounts = tasks.map((task) => {
    const amount = taskAmount(task);
    return Number.isFinite(amount) && amount >= 0 ? amount : 0;
  });
  const totalAmount = money(lineAmounts.reduce((total, amount) => total + amount, 0));
  const completedAmount = tasks.reduce((total, task) => {
    if (!task.completedAt) return total;
    const amount = taskAmount(task);
    return total + (Number.isFinite(amount) && amount >= 0 ? amount : 0);
  }, 0);
  const roundedCompletedAmount = money(completedAmount);
  const mode =
    totalConcepts > 0 &&
    tasks.every(
      (task) =>
        Number.isFinite(task.quantity) &&
        task.quantity > 0 &&
        Number.isFinite(task.price) &&
        task.price > 0 &&
        taskAmount(task) > 0,
    )
      ? 'amount'
      : 'concepts';
  const status =
    completedConcepts === 0 || totalConcepts === 0
      ? 'pending'
      : completedConcepts === totalConcepts
        ? 'completed'
        : 'in_progress';
  const percent = projectProgressPercent(
    mode,
    totalConcepts,
    completedConcepts,
    totalAmount,
    roundedCompletedAmount,
  );

  return {
    mode,
    totalConcepts,
    completedConcepts,
    totalAmount,
    completedAmount: roundedCompletedAmount,
    percent,
    status,
  };
}

/** Progress of one work item (chapter) in the project detail; voided items count like any other. */
export function workItemProgress(item: ProjectWorkItem, mode: ProjectProgress['mode']) {
  const totalConcepts = item.tasks.length;
  const completed = item.tasks.filter((task) => task.completedAt);
  const completedConcepts = completed.length;
  const totalAmount = money(item.tasks.reduce((total, task) => total + taskAmount(task), 0));
  const completedAmount = money(completed.reduce((total, task) => total + taskAmount(task), 0));
  const percent =
    totalConcepts === 0
      ? 0
      : Math.round(
          mode === 'amount' && totalAmount > 0
            ? (completedAmount / totalAmount) * 100
            : (completedConcepts / totalConcepts) * 100,
        );
  return {
    totalConcepts,
    completedConcepts,
    totalAmount,
    completedAmount,
    percent: Math.max(0, Math.min(100, percent)),
  };
}

function amountForCompletedTasks(tasks: ProjectTask[]) {
  return money(tasks.reduce((total, task) => total + (task.completedAt ? taskAmount(task) : 0), 0));
}

export function progressAfterWorkItemChange(
  project: Project,
  before: ProjectWorkItem,
  after: ProjectWorkItem,
  completedAt: string,
): ProjectProgress & { completedAt?: string } {
  const completedConcepts = Math.max(
    0,
    Math.min(
      project.totalConcepts,
      project.completedConcepts +
        after.tasks.filter((task) => task.completedAt).length -
        before.tasks.filter((task) => task.completedAt).length,
    ),
  );
  const completedAmount = money(
    project.completedAmount +
      amountForCompletedTasks(after.tasks) -
      amountForCompletedTasks(before.tasks),
  );
  const status =
    completedConcepts === 0
      ? 'pending'
      : completedConcepts === project.totalConcepts
        ? 'completed'
        : 'in_progress';
  const percent = projectProgressPercent(
    project.mode,
    project.totalConcepts,
    completedConcepts,
    project.totalAmount,
    completedAmount,
  );
  return {
    mode: project.mode,
    totalConcepts: project.totalConcepts,
    completedConcepts,
    totalAmount: project.totalAmount,
    completedAmount,
    percent,
    status,
    ...(status === 'completed' ? { completedAt: project.completedAt ?? completedAt } : {}),
  };
}
