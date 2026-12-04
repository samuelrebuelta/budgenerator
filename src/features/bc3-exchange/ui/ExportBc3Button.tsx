import { useState } from 'react';
import { Download, X } from 'lucide-react';
import type { ConstructionDocument, PriceReviewReceipt } from '@/entities/construction-document';
import { Button, Modal } from '@/shared/ui';
import { downloadPreparedBc3, prepareBc3Export, type PreparedExport } from '../model/download';
import { usePriceReview, type PriceReviewTarget } from '../model/usePriceReview';
import { PriceReviewDialog } from './PriceReviewDialog';

/**
 * Exports the canonical document to FIEBDC-3. When the export has warnings (data without
 * FIEBDC equivalent, replaced characters) they are shown before downloading.
 */
export function ExportBc3Button({
  document,
  documentId,
  documentRevision,
  name,
  label = 'Exportar BC3',
  disabled,
}: {
  document: ConstructionDocument | null | undefined;
  documentId: string | undefined;
  documentRevision: number | undefined;
  name: string;
  label?: string;
  disabled?: boolean;
}) {
  const [pending, setPrepared] = useState<{
    result: PreparedExport;
    target: PriceReviewTarget;
  } | null>(null);
  const [error, setError] = useState('');
  const review = usePriceReview(document, documentId, documentRevision, 'bc3');
  const prepared = pending && review.matches(pending.target) ? pending.result : null;
  if (pending && !prepared) setPrepared(null);

  const prepare = (target: PriceReviewTarget, receipt?: PriceReviewReceipt) => {
    if (!review.matches(target))
      throw new Error('El documento o la sesión ha cambiado. Vuelve a preparar la exportación.');
    const result = prepareBc3Export(target.document, name, {
      scope: target.scope,
      review: receipt,
    });
    if (result.warnings.length) setPrepared({ result, target });
    else downloadPreparedBc3(result, document);
  };

  const start = () => {
    if (!document) return;
    setError('');
    try {
      const target = review.start();
      if (target) prepare(target);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se ha podido exportar el archivo.');
    }
  };

  return (
    <div className="no-print">
      <Button type="button" variant="secondary" disabled={disabled || !document} onClick={start}>
        <Download size={16} />
        {label}
      </Button>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      {review.request && (
        <PriceReviewDialog
          document={review.request.document}
          plan={review.request.plan}
          destination="bc3"
          onClose={review.close}
          onConfirm={(receipt) => {
            if (!review.request) return;
            prepare(review.request, receipt);
            review.close();
          }}
        />
      )}
      <Modal
        open={!!prepared}
        onClose={() => setPrepared(null)}
        title="Antes de exportar"
        panelClassName="max-w-lg"
      >
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-lg font-semibold text-gray-900">Antes de exportar</h2>
          <Button variant="ghost" aria-label="Cerrar" onClick={() => setPrepared(null)}>
            <X size={18} />
          </Button>
        </div>
        <p className="mt-2 text-sm text-gray-600">
          El archivo <strong>{prepared?.fileName}</strong> se genera en este dispositivo con formato
          FIEBDC-3 (ANSI). Revisa lo que no se incluye tal cual:
        </p>
        <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-amber-800">
          {prepared?.warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={() => setPrepared(null)}>
            Cancelar
          </Button>
          <Button
            onClick={() => {
              try {
                if (prepared) downloadPreparedBc3(prepared, document);
              } catch (cause) {
                setError(
                  cause instanceof Error ? cause.message : 'No se ha podido exportar el archivo.',
                );
              }
              setPrepared(null);
            }}
          >
            <Download size={16} />
            Descargar
          </Button>
        </div>
      </Modal>
    </div>
  );
}
