// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setSessionUid } from '@bg/app-core/session';
import { calculateProjectPayments, type ProjectPaymentsInput } from '@bg/domain/project/payments';
import type { PaymentMovement, PaymentSaved, PaymentsPage } from '@bg/firebase-api/projectPayments';
import ProjectPaymentsSection from '@/pages/project-detail/ProjectPaymentsSection';
import { useNetworkStore } from '@/shared/model/network';

const call = vi.hoisted(() => vi.fn<(name: string, input: unknown) => unknown>());
vi.mock('@/shared/firebase/auth', () => ({ auth: { currentUser: { uid: 'owner' } } }));
vi.mock('@/shared/firebase/functions', () => ({
  webFunctions: {
    httpsCallable: (name: string) => async (input: unknown) => ({ data: call(name, input) }),
  },
}));
vi.mock('@/entities/project', () => import('@/entities/project/ui/ProjectProgressBar'));

const projectId = 'project';
const headQuery = ['getProjectPayments', { projectId }];
const recordedAt = '2026-01-02T10:00:00.000Z';
const effectiveDate = '2026-01-01';
const id = (revision: number) => String(revision).padStart(20, '0');
const receipts = Array.from({ length: 22 }, (_, index) => {
  const revision = index + 1;
  return {
    id: id(revision),
    revision,
    kind: 'receipt',
    recordedAt,
    effectiveDate,
    timeZone: 'Europe/Madrid',
    method: index === 0 ? 'bizum' : 'cash',
    baseCents: 100,
    vatCents: 0,
  } as const satisfies PaymentMovement;
});
const cursor = id(2);
const cursorQuery = ['getProjectPayments', { projectId, cursor }];

function verified({
  supplement = 'none',
  ledgerRevision = 21,
  paymentVoids = [],
}: {
  supplement?: 'none' | 'active' | 'voided';
  ledgerRevision?: number;
  paymentVoids?: ProjectPaymentsInput['paymentVoids'];
} = {}) {
  const accepted = { baseCents: 10000, vatCents: 0, totalCents: 10000 };
  const summary = calculateProjectPayments({
    snapshot: accepted,
    canonicalAccepted: accepted,
    supplements:
      supplement === 'none'
        ? []
        : [{ id: 'supplement', baseCents: 5000, vatCents: 0, totalCents: 5000 }],
    supplementVoids: supplement === 'voided' ? [{ supplementId: 'supplement' }] : [],
    payments: receipts.slice(0, ledgerRevision).map((receipt) => ({
      ...receipt,
      receivedOn: receipt.effectiveDate,
    })),
    paymentVoids,
    today: '2026-01-02',
  });
  if (summary.status !== 'verified') throw new Error('Invalid verified fixture');
  return summary;
}

function head(summary = verified(), ledgerRevision = 21): PaymentsPage {
  return {
    ledgerRevision,
    summary,
    movements: receipts.slice(ledgerRevision - 20, ledgerRevision).reverse(),
    nextCursor: id(ledgerRevision - 19),
  };
}

function tail(summary: PaymentsPage['summary'], ledgerRevision = 21): PaymentsPage {
  return { ledgerRevision, summary, movements: receipts.slice(0, 1), nextCursor: null };
}

let container: HTMLDivElement;
let root: Root;
const text = () => (container.textContent ?? '').replace(/\s+/g, ' ');
function button(name: string) {
  const match = [...container.querySelectorAll('button')].find((item) => item.textContent === name);
  if (!match) throw new Error(`Missing button: ${name}`);
  return match;
}

async function click(name: string) {
  await act(async () => button(name).click());
}

async function open(response: PaymentsPage) {
  call.mockReturnValueOnce(response);
  await act(async () =>
    root.render(
      createElement(ProjectPaymentsSection, {
        uid: 'owner',
        projectId,
        agreementKey: 'same-local-agreement',
      }),
    ),
  );
}

function failRead() {
  call.mockImplementationOnce(() => {
    throw new Error('Fixture: failed head read');
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  call.mockReset().mockImplementation((name, input) => {
    throw new Error(`Unexpected callable: ${name} ${JSON.stringify(input)}`);
  });
  setSessionUid('owner');
  useNetworkStore.setState(useNetworkStore.getInitialState());
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  setSessionUid(null);
  vi.unstubAllGlobals();
});

describe('Pagos web: paginación y relectura de la cabecera', () => {
  it.each([
    ['se añade', 'none', 'active', '100,00 €', '150,00 €'],
    ['se anula', 'active', 'voided', '150,00 €', '100,00 €'],
  ] as const)(
    'actualiza el saldo con la misma revisión cuando %s una ampliación',
    async (_label, before, after, initial, updated) => {
      await open(head(verified({ supplement: before })));
      expect(text()).toContain(`de ${initial} acordados`);

      call.mockReturnValueOnce(tail(verified({ supplement: after })));
      await click('Cargar más movimientos');
      const movements = [...container.querySelectorAll('li')].map((row) => row.textContent ?? '');
      expect(movements).toHaveLength(21);
      expect(movements.filter((row) => row.includes('Bizum'))).toHaveLength(1);
      expect(text()).toContain(`de ${updated} acordados`);

      await act(async () => useNetworkStore.setState({ online: false }));
      expect(text()).toContain('Último saldo verificado · Sin conexión');
      expect(text()).toContain(`de ${updated} acordados`);
      expect(container.querySelectorAll('li')).toHaveLength(0);
      expect(call.mock.calls).toEqual([headQuery, cursorQuery]);
    },
  );

  it('retira el saldo online y offline si la siguiente página no lo puede verificar', async () => {
    await open(head());
    call.mockReturnValueOnce(tail({ status: 'unavailable', reason: 'unverifiable_amount' }));
    await click('Cargar más movimientos');
    expect(text()).toContain('No se puede verificar el importe vigente');
    expect(container.querySelector('table')).toBeNull();
    expect(container.querySelectorAll('li')).toHaveLength(21);
    expect(button('Registrar cobro').disabled).toBe(true);

    await act(async () => useNetworkStore.setState({ online: false }));
    expect(text()).toContain('El saldo no está disponible sin conexión');
    expect(container.querySelector('table')).toBeNull();
    expect(call.mock.calls).toEqual([headQuery, cursorQuery]);
  });

  it('reintenta solo la consulta si cambia la revisión y falla la lectura, sin confirmar un guardado', async () => {
    await open(head());
    const updatedSummary = verified({ ledgerRevision: 22 });
    call.mockReturnValueOnce(tail(updatedSummary, 22));
    failRead();
    await click('Cargar más movimientos');
    expect(text()).toContain('Historial desactualizado');
    expect(text()).not.toContain('El cambio está confirmado');
    expect(button('Registrar cobro').disabled).toBe(true);
    expect(container.querySelectorAll('li')).toHaveLength(0);

    call.mockReturnValueOnce(head(updatedSummary, 22));
    await click('Volver a consultar');
    expect(text()).not.toContain('Historial desactualizado');
    expect(container.querySelectorAll('li')).toHaveLength(20);
    expect(call.mock.calls).toEqual([headQuery, cursorQuery, headQuery, headQuery]);
  });

  it('conserva la confirmación de una anulación guardada si falla la lectura posterior', async () => {
    // jsdom no implementa la API modal nativa de <dialog>.
    const prototype = HTMLDialogElement.prototype;
    Object.defineProperties(prototype, {
      showModal: {
        configurable: true,
        value(this: HTMLDialogElement) {
          this.open = true;
        },
      },
      close: {
        configurable: true,
        value(this: HTMLDialogElement) {
          this.open = false;
        },
      },
    });
    try {
      await open(head());
      await click('Anular anotación');
      const dialog = container.querySelector('dialog');
      const reason = dialog?.querySelector('select');
      if (!reason) throw new Error('Missing void reason');
      await act(async () => {
        reason.value = 'duplicate';
        reason.dispatchEvent(new Event('change', { bubbles: true }));
      });
      const movement = {
        id: id(22),
        revision: 22,
        kind: 'void',
        paymentId: id(21),
        reason: 'duplicate',
        baseCents: 100,
        vatCents: 0,
        recordedAt,
      } as const;
      const summary = verified({ paymentVoids: [movement] });
      call.mockReturnValueOnce({ status: 'saved', movement, summary } satisfies PaymentSaved);
      failRead();
      await click('Confirmar anulación');
      expect(text()).toContain('El cambio está confirmado');
      expect(text()).toContain('Anulación guardada.');
      expect(button('Registrar cobro').disabled).toBe(true);

      const original = head(summary);
      call.mockReturnValueOnce({
        ...original,
        ledgerRevision: 22,
        movements: [movement, ...original.movements.slice(0, 19)],
        nextCursor: id(3),
      } satisfies PaymentsPage);
      await click('Volver a consultar');
      expect(text()).toContain('Anotación anulada');
      expect(text()).not.toContain('Historial desactualizado');
      expect(call.mock.calls).toEqual([
        headQuery,
        [
          'voidProjectPayment',
          { projectId, paymentId: id(21), reason: 'duplicate', operationId: expect.any(String) },
        ],
        headQuery,
        headQuery,
      ]);
    } finally {
      Reflect.deleteProperty(prototype, 'showModal');
      Reflect.deleteProperty(prototype, 'close');
    }
  });
});
