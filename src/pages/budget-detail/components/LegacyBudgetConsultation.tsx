import { useEffect, useState } from 'react';
import {
  budgetConsultationFailure,
  budgetConsultationNotice,
  formatLegacyBudgetDate,
  legacyBudgetAmounts,
  LEGACY_BUDGET_LABEL,
  type BudgetConsultationState,
} from '@bg/app-core/budgetConsultation';
import { formatEuros, formatNumber } from '@bg/domain/lib/format';
import { useBudgetStore } from '@/entities/budget';
import { useNetworkStore } from '@/shared/model/network';
import { Alert, Button, Card, OfflineUnavailable, PageHeader } from '@/shared/ui';
import { BudgetSkeleton } from './BudgetSkeleton';

export function LegacyBudgetConsultation({ uid, id }: { uid: string; id: string }) {
  const online = useNetworkStore((state) => state.online);
  if (online) return <OnlineConsultation uid={uid} id={id} />;
  return (
    <div className="page-container">
      <PageHeader
        title="Presupuesto"
        description=""
        backTo="/budgets"
        backLabel="Volver a presupuestos"
      />
      <OfflineUnavailable />
    </div>
  );
}

function OnlineConsultation({ uid, id }: { uid: string; id: string }) {
  const read = useBudgetStore((state) => state.readBudgetConsultation);
  const [result, setResult] = useState<BudgetConsultationState | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    void read(uid, id).then(
      (data) => {
        if (active && data) setResult(data);
      },
      (error: unknown) => {
        if (active) setResult(budgetConsultationFailure(error));
      },
    );
    return () => {
      active = false;
    };
  }, [read, uid, id, attempt]);

  if (!result) return <BudgetSkeleton />;

  const budget = result?.status === 'legacy-readable' ? result.budget : null;
  return (
    <div className="page-container">
      <PageHeader
        title={
          budget || result?.status === 'legacy-unreadable' ? LEGACY_BUDGET_LABEL : 'Presupuesto'
        }
        description={
          budget
            ? `${budget.info.clientName || 'Sin cliente'} · ${budget.info.budgetNumber || 'Sin número'} · ${formatLegacyBudgetDate(budget.info.date)}`
            : ''
        }
        backTo="/budgets"
        backLabel="Volver a presupuestos"
      />
      {result.status !== 'legacy-readable' ? (
        <Alert
          tone={result.status === 'failed' ? 'danger' : 'warning'}
          action={
            result.status === 'failed' ? (
              <Button
                variant="secondary"
                onClick={() => {
                  setResult(null);
                  setAttempt((value) => value + 1);
                }}
              >
                Reintentar
              </Button>
            ) : undefined
          }
        >
          {budgetConsultationNotice(result)}
        </Alert>
      ) : (
        <div className="space-y-4">
          <Alert>Solo lectura. Se muestran los importes del formato anterior.</Alert>
          {result.budget.info.address ? <p>{result.budget.info.address}</p> : null}
          {result.budget.chapters.map((chapter, index) => (
            <Card key={`${index}:${chapter.id}`} variant="plain" padding="md">
              <h2 className="font-display text-xl">{chapter.name || 'Capítulo sin nombre'}</h2>
              <ul className="divide-y divide-line">
                {chapter.lines.map((line, lineIndex) => (
                  <li key={`${lineIndex}:${line.id}`} className="py-3">
                    <p className="font-semibold">{line.description || 'Partida sin descripción'}</p>
                    <p>
                      {formatNumber(line.quantity, { maximumFractionDigits: 20 })} {line.unit} ·
                      Precio unitario: {formatEuros(line.unitPrice)} · Importe:{' '}
                      {formatEuros(line.amount)}
                    </p>
                    {line.price !== line.unitPrice ? (
                      <p>Precio original: {formatEuros(line.price)}</p>
                    ) : null}
                  </li>
                ))}
              </ul>
              <p className="font-semibold">Importe del capítulo: {formatEuros(chapter.amount)}</p>
            </Card>
          ))}
          <Card variant="plain" padding="md">
            <h2 className="font-display text-xl">Importes históricos</h2>
            <dl className="mt-2 space-y-2">
              {legacyBudgetAmounts(result.budget).map(({ label, amount }) => (
                <div key={label} className="flex justify-between gap-4">
                  <dt>{label}</dt>
                  <dd className="shrink-0 font-semibold">{formatEuros(amount)}</dd>
                </div>
              ))}
            </dl>
          </Card>
        </div>
      )}
    </div>
  );
}
