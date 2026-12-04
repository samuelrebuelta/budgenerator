import { useEffect, useRef, useState } from 'react';
import {
  confirmPriceReview,
  type ConstructionDocument,
  type PriceReviewPlan,
  type PriceReviewReceipt,
} from '@/entities/construction-document';
import { toUserMessage } from '@/shared/lib';
import { Alert, Button, Modal, ModalBody, ModalFooter, ModalHeader } from '@/shared/ui';

const BLOCK_SIZE = 10;

export function PriceReviewDialog({
  document,
  plan,
  destination,
  onClose,
  onConfirm,
}: {
  document: ConstructionDocument;
  plan: PriceReviewPlan;
  destination: 'bc3' | 'public-link';
  onClose: () => void;
  onConfirm: (receipt: PriceReviewReceipt) => void;
}) {
  const [start, setStart] = useState(0);
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState('');
  const heading = useRef<HTMLParagraphElement>(null);
  const blocked = plan.blocked.length > 0;
  const end = Math.min(start + BLOCK_SIZE, plan.required.length);
  const last = end === plan.required.length;
  const action = destination === 'bc3' ? 'Confirmar y preparar BC3' : 'Confirmar y crear enlace';
  useEffect(() => {
    if (start > 0) heading.current?.focus();
  }, [start]);

  const advance = () => {
    if (!checked || blocked || end <= start) return;
    if (!last) {
      setChecked(false);
      setStart(end);
      return;
    }
    try {
      // Reaching this block required explicit confirmation of each preceding rendered block.
      onConfirm(confirmPriceReview(plan, plan.required.slice(0, end)));
    } catch (cause) {
      setError(toUserMessage(cause, 'No se ha podido confirmar la revisión.'));
    }
  };

  return (
    <Modal open onClose={onClose} size="sheet">
      <ModalHeader
        title="Revisar precios de venta"
        onClose={onClose}
        description={
          blocked
            ? 'No se puede preparar esta salida con los precios guardados.'
            : `Contrasta estos importes con el original antes de ${destination === 'bc3' ? 'preparar el archivo BC3' : 'crear el enlace público'}. La revisión no modifica el documento.`
        }
      />
      <ModalBody>
        {blocked ? (
          <>
            <Alert tone="warning" title="Hay partidas que no se pueden confirmar">
              Edita el PVP o reimporta el archivo original. No se mostrarán ni se incluirán los
              importes de estas partidas.
            </Alert>
            <ul
              className="mt-3 max-h-[34dvh] divide-y divide-line overflow-y-auto"
              aria-label="Partidas bloqueadas"
            >
              {plan.blocked.map(({ conceptId }) => {
                const concept = document.concepts[conceptId];
                return (
                  <li key={conceptId} className="py-2 text-sm text-ink">
                    {concept?.summary || concept?.code || conceptId}
                    {concept?.summary && (
                      <span className="ml-2 text-xs text-ink-muted">{concept.code}</span>
                    )}
                  </li>
                );
              })}
            </ul>
          </>
        ) : (
          <>
            <p
              ref={heading}
              tabIndex={-1}
              aria-live="polite"
              className="text-sm font-semibold text-ink-strong"
            >
              Partidas {start + 1}–{end} de {plan.required.length}
            </p>
            <ol
              start={start + 1}
              className="mt-2 divide-y divide-line border-y border-line"
              aria-label="Precios de este bloque"
            >
              {plan.required.slice(start, end).map(({ conceptId, price, currency }) => {
                const concept = document.concepts[conceptId];
                return (
                  <li
                    key={conceptId}
                    className="grid gap-1 py-2 text-sm sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-4"
                  >
                    <span className="min-w-0 wrap-anywhere">
                      <strong className="block font-semibold text-ink-strong">
                        {concept?.summary || 'Partida sin descripción'}
                      </strong>
                      <span className="text-xs text-ink-muted">{concept?.code || conceptId}</span>
                    </span>
                    <span className="wrap-anywhere font-semibold text-ink tabular-nums">
                      {price} {currency} / {concept?.unit || 'sin unidad'}
                    </span>
                  </li>
                );
              })}
            </ol>
            <label className="mt-4 flex min-h-11 cursor-pointer items-start gap-3 rounded-control bg-surface-muted p-3 text-sm text-ink">
              <input
                type="checkbox"
                className="mt-0.5 size-5 shrink-0 accent-primary"
                checked={checked}
                onChange={(event) => setChecked(event.target.checked)}
              />
              He comprobado que todos los importes de este bloque son precios de venta, no costes
              internos.
            </label>
            {error && (
              <p className="field-error mt-3" role="alert">
                {error}
              </p>
            )}
          </>
        )}
      </ModalBody>
      <ModalFooter>
        <Button type="button" variant={blocked ? 'primary' : 'secondary'} onClick={onClose}>
          {blocked ? 'Volver al documento' : 'Cancelar'}
        </Button>
        {!blocked && (
          <Button type="button" disabled={!checked} onClick={advance}>
            {last ? action : 'Continuar revisión'}
          </Button>
        )}
      </ModalFooter>
    </Modal>
  );
}
