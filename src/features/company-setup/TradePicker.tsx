import { useState } from 'react';
import { Wrench } from 'lucide-react';
import type { StarterTrade } from '@bg/domain/catalog/starter/trades';
import { normalizeCatalogText } from '@/shared/lib/text';
import { cn } from '@/shared/lib/utils';
import { Input } from '@/shared/ui';

const illustrations = import.meta.glob<string>('/src/shared/assets/trades/*.svg', {
  eager: true,
  import: 'default',
  query: '?url',
});

export function TradePicker({
  trades,
  selected,
  onToggle,
  onTradeFocus,
  disabled,
}: {
  trades: readonly StarterTrade[];
  selected: readonly string[];
  onToggle: (id: string) => void;
  onTradeFocus: (input: HTMLInputElement) => void;
  disabled: boolean;
}) {
  const [query, setQuery] = useState('');
  const searchable = trades.length > 4;
  const search = normalizeCatalogText(query);
  const visibleTrades = trades.filter((trade) => normalizeCatalogText(trade.name).includes(search));

  return (
    <fieldset disabled={disabled} className="min-w-0 space-y-3">
      <legend className="sr-only">Elige tus oficios</legend>
      {searchable && (
        <Input
          label="Buscar oficio"
          type="search"
          value={query}
          placeholder="Ej. Energía solar"
          onChange={(event) => setQuery(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.preventDefault();
          }}
        />
      )}
      {visibleTrades.length === 0 && (
        <p role="status" className="text-sm text-ink-muted">
          No hay oficios que coincidan.
        </p>
      )}
      <div className="grid grid-cols-2 gap-3 shell:grid-cols-4">
        {visibleTrades.map((trade) => {
          const checked = selected.includes(trade.id);
          const image = illustrations[`/src/shared/assets/trades/${trade.illustration}`];
          return (
            <label
              key={trade.id}
              className={cn(
                'relative flex min-w-0 cursor-pointer flex-col gap-2 rounded-card border p-3',
                'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus',
                checked
                  ? 'border-primary bg-tint'
                  : 'border-line bg-surface hover:border-line-strong hover:bg-surface-muted',
              )}
            >
              <span className="flex items-start justify-between gap-1">
                {image ? (
                  <img src={image} alt="" width={44} height={44} className="size-11" />
                ) : (
                  <span
                    aria-hidden="true"
                    className="grid size-11 shrink-0 place-items-center rounded-control bg-tint text-primary"
                  >
                    <Wrench size={22} />
                  </span>
                )}
                <input
                  aria-labelledby={`setup-trade-${trade.id}`}
                  type="checkbox"
                  checked={checked}
                  className="ml-auto size-5 shrink-0 accent-primary"
                  onFocus={searchable ? (event) => onTradeFocus(event.currentTarget) : undefined}
                  onChange={() => onToggle(trade.id)}
                />
              </span>
              <span
                id={`setup-trade-${trade.id}`}
                className="text-sm font-extrabold leading-snug text-ink"
              >
                {trade.name}
              </span>
              <span className="text-xs leading-relaxed text-ink-muted">{trade.description}</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
