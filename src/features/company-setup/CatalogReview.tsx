import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type {
  StarterReviewChapter,
  StarterSelection,
} from '@bg/domain/catalog/starter/buildStarterCatalog';
import { formatEuros } from '@/shared/lib/format';
import {
  Button,
  CollapsibleSection,
  Modal,
  ModalBody,
  ModalHeader,
  Select,
  Switch,
} from '@/shared/ui';
import { setupCount } from './copy';

const adjustmentOptions = Array.from({ length: 11 }, (_, i) => {
  const value = -20 + i * 5;
  return {
    value: String(value),
    label: value === 0 ? 'Sin ajuste (0 %)' : `${value > 0 ? '+' : '−'}${Math.abs(value)} %`,
  };
});

type ReviewProps = {
  chapters: readonly StarterReviewChapter[];
  selection: StarterSelection;
  existingPrices?: ReadonlyMap<string, number>;
  disabled: boolean;
  onChapterExcluded: (id: string, excluded: boolean) => void;
  onItemExcluded: (code: string, excluded: boolean) => void;
  onAdjustment: (value: number) => void;
};

function PartRows({
  chapter,
  selection,
  disabled,
  onItemExcluded,
  existingPrices,
}: Pick<ReviewProps, 'selection' | 'disabled' | 'onItemExcluded' | 'existingPrices'> & {
  chapter: StarterReviewChapter;
}) {
  const newItems = chapter.items.filter(({ code }) => !existingPrices?.has(code));
  const existingItems = chapter.items.flatMap((item) => {
    const price = existingPrices?.get(item.code);
    return price === undefined ? [] : [{ ...item, price }];
  });
  return (
    <>
      {newItems.length > 0 && (
        <fieldset
          className="min-w-0 divide-y divide-line border-t border-line"
          disabled={disabled || selection.excludedChapterIds.includes(chapter.id)}
        >
          <legend className="sr-only">Partidas de {chapter.name}</legend>
          {newItems.map((item) => (
            <label
              key={item.code}
              className="flex min-h-11 cursor-pointer items-start gap-3 py-3 text-sm has-disabled:cursor-not-allowed has-disabled:opacity-70"
            >
              <input
                type="checkbox"
                className="mt-0.5 size-5 shrink-0 accent-primary"
                checked={!selection.excludedItemCodes.includes(item.code)}
                onChange={(event) => onItemExcluded(item.code, !event.currentTarget.checked)}
              />
              <span className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <span className="min-w-0 flex-1 basis-36">{item.summary}</span>
                <span className="shrink-0 font-semibold tabular-nums">
                  {formatEuros(item.price)} / {item.unit}
                </span>
              </span>
            </label>
          ))}
        </fieldset>
      )}
      {existingItems.length > 0 && (
        <div className="border-t border-line pt-3 pb-2">
          <p className="text-xs font-semibold text-ink-muted">Ya en Mi catálogo</p>
          <ul className="divide-y divide-line">
            {existingItems.map((item) => (
              <li
                key={item.code}
                className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-2 text-sm"
              >
                <span>
                  {item.summary}
                  <span className="sr-only"> · Ya en Mi catálogo</span>
                </span>
                <span className="shrink-0 font-semibold tabular-nums">
                  {formatEuros(item.price)} / {item.unit}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

export function CatalogReview({
  chapters,
  selection,
  existingPrices,
  disabled,
  onChapterExcluded,
  onItemExcluded,
  onAdjustment,
}: ReviewProps) {
  const [detailId, setDetailId] = useState<string | null>(null);
  const detail = chapters.find(({ id }) => id === detailId);
  return (
    <div className="space-y-5">
      <CollapsibleSection
        title="Ajustar precios (opcional)"
        className="rounded-card border border-line bg-surface px-3"
        defaultOpen={selection.priceAdjustment !== 0}
        headerClassName="min-h-11"
      >
        <div className="px-1 pt-1 pb-4">
          <Select
            label="Nivel de precios de tu zona"
            value={selection.priceAdjustment}
            disabled={disabled}
            options={adjustmentOptions}
            hint="Por ejemplo, con +10 %, 100 € pasan a 110 €. Solo se ajustan las partidas que vas a añadir."
            onChange={(event) => onAdjustment(Number(event.currentTarget.value))}
          />
        </div>
      </CollapsibleSection>
      <div className="divide-y divide-line rounded-card border border-line bg-surface px-3 sm:px-5">
        {chapters.map((chapter) => {
          const { id, name, items } = chapter;
          const enabled = !selection.excludedChapterIds.includes(id);
          const prices = enabled
            ? items
                .filter(
                  ({ code }) =>
                    !existingPrices?.has(code) && !selection.excludedItemCodes.includes(code),
                )
                .map(({ price }) => price)
            : [];
          const count = prices.length;
          const priceRange = count ? ([Math.min(...prices), Math.max(...prices)] as const) : null;
          const caption = (
            <span className="block text-xs font-medium leading-relaxed text-ink-muted">
              {setupCount(count, 'partida para añadir', 'partidas para añadir')}
              {priceRange && (
                <span className="block tabular-nums">
                  {formatEuros(priceRange[0])}
                  {priceRange[1] !== priceRange[0] && ` a ${formatEuros(priceRange[1])}`} por unidad
                </span>
              )}
            </span>
          );
          const title = (
            <>
              <span className="block break-words">{name}</span>
              {caption}
            </>
          );
          const control = (
            <Switch
              label={`Incluir ${name}`}
              className="w-auto"
              disabled={disabled}
              checked={enabled}
              onCheckedChange={(checked) => onChapterExcluded(id, !checked)}
            />
          );
          return (
            <div key={id}>
              <CollapsibleSection
                title={title}
                headingLevel={2}
                className="max-shell:hidden"
                aside={control}
                headerClassName="min-h-16 py-2"
              >
                <div className="pb-2">
                  <PartRows
                    chapter={chapter}
                    selection={selection}
                    existingPrices={existingPrices}
                    disabled={disabled}
                    onItemExcluded={onItemExcluded}
                  />
                </div>
              </CollapsibleSection>
              <div className="flex gap-2 py-2 shell:hidden">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setDetailId(id)}
                  className="h-auto min-w-0 flex-1 justify-between px-1 py-2 text-left whitespace-normal"
                >
                  <span className="min-w-0">{title}</span>
                  <ChevronRight size={16} aria-hidden="true" className="shrink-0" />
                </Button>
                <div className="self-center [&_label>span:first-child]:sr-only">{control}</div>
              </div>
            </div>
          );
        })}
      </div>
      <Modal open={Boolean(detail)} onClose={() => setDetailId(null)} size="sheet">
        {detail && (
          <>
            <ModalHeader title={detail.name} onClose={() => setDetailId(null)} />
            <ModalBody>
              <p className="mb-3 text-sm text-ink-muted">
                Desmarca las partidas que no quieras añadir.
              </p>
              <PartRows
                chapter={detail}
                selection={selection}
                existingPrices={existingPrices}
                disabled={disabled}
                onItemExcluded={onItemExcluded}
              />
            </ModalBody>
          </>
        )}
      </Modal>
    </div>
  );
}
