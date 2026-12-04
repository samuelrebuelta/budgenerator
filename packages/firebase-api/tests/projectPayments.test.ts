import { describe, expect, it, vi } from 'vitest';
import type { FunctionsPort } from '../src/functionsPort';
import { appendPaymentsPage, createProjectPaymentsRepository } from '../src/projectPayments';
import type { PaymentMovement, PaymentsPage } from '../src/projectPayments';

const unavailable = { status: 'unavailable', reason: 'unverifiable_amount' };
const page = { ledgerRevision: 0, summary: unavailable, movements: [], nextCursor: null };
const input = {
  projectId: 'p1',
  operationId: 'op',
  method: 'cash' as const,
  baseCents: 2,
  vatCents: 0,
  effectiveDate: '2026-01-01',
  timeZone: 'Europe/Madrid',
};

function port() {
  const invoke = vi
    .fn<(data: unknown) => Promise<{ data: unknown }>>()
    .mockResolvedValue({ data: page });
  const functions = { httpsCallable: vi.fn(() => invoke) };
  let current = true;
  let online = true;
  const repo = createProjectPaymentsRepository({
    functions: functions as unknown as FunctionsPort,
    isCurrent: () => current,
    isOnline: () => online,
  });
  return {
    repo,
    invoke,
    functions,
    changeSession: () => {
      current = false;
    },
    goOffline: () => {
      online = false;
    },
  };
}

describe('project payments callable repository', () => {
  it('only invokes on demand and sends no UID', async () => {
    const { repo, functions, invoke } = port();
    expect(functions.httpsCallable).not.toHaveBeenCalled();
    expect(await repo.get('p1')).toEqual(page);
    expect(functions.httpsCallable).toHaveBeenCalledWith('getProjectPayments');
    expect(invoke).toHaveBeenCalledWith({ projectId: 'p1' });
  });

  it('rejects a malformed summary or page instead of treating it as empty', async () => {
    const { repo, invoke } = port();
    invoke.mockResolvedValueOnce({
      data: { ...page, summary: { status: 'verified', project: {} } },
    });
    await expect(repo.get('p1')).rejects.toMatchObject({ code: 'payments/invalid-response' });
    invoke.mockResolvedValueOnce({
      data: { ...page, movements: Array.from({ length: 21 }, () => ({})) },
    });
    await expect(repo.get('p1')).rejects.toMatchObject({ code: 'payments/invalid-response' });
  });

  it.each([undefined, -1, 1.5, '2', Number.MAX_SAFE_INTEGER + 1])(
    'rejects a missing or invalid ledger revision (%s)',
    async (ledgerRevision) => {
      const { repo, invoke } = port();
      invoke.mockResolvedValueOnce({ data: { ...page, ledgerRevision } });
      await expect(repo.get('p1')).rejects.toMatchObject({ code: 'payments/invalid-response' });
    },
  );

  it('rejects rows newer than the ledger revision', async () => {
    const { repo, invoke } = port();
    invoke.mockResolvedValueOnce({
      data: {
        ...page,
        movements: [
          {
            id: 'AbCdEfGhIjKlMnOpQrSt',
            revision: 1,
            recordedAt: '2026-03-01T10:00:00.000Z',
            kind: 'receipt',
            method: input.method,
            effectiveDate: input.effectiveDate,
            timeZone: input.timeZone,
            baseCents: input.baseCents,
            vatCents: input.vatCents,
          },
        ],
      },
    });
    await expect(repo.get('p1')).rejects.toMatchObject({ code: 'payments/invalid-response' });
  });

  it('only extends the cursor of the same ledger revision, even if the summary is unchanged', () => {
    const movement = (id: string, revision: number): PaymentMovement => ({
      id,
      revision,
      recordedAt: '2026-03-01T10:00:00.000Z',
      kind: 'receipt',
      method: input.method,
      effectiveDate: input.effectiveDate,
      timeZone: input.timeZone,
      baseCents: input.baseCents,
      vatCents: input.vatCents,
    });
    const head: PaymentsPage = {
      ledgerRevision: 7,
      summary: { status: 'unavailable', reason: 'unverifiable_amount' },
      movements: [movement('A'.repeat(20), 7)],
      nextCursor: 'A'.repeat(20),
    };
    const tail = { ...head, movements: [movement('B'.repeat(20), 6)], nextCursor: null };
    expect(appendPaymentsPage(head, { ...tail, ledgerRevision: 9 })).toBeNull();
    expect(appendPaymentsPage(head, tail)).toEqual({
      ...tail,
      movements: [...head.movements, ...tail.movements],
    });
  });

  it('discards a late reply from another session', async () => {
    const { repo, invoke, changeSession } = port();
    invoke.mockImplementationOnce(async () => {
      changeSession();
      return { data: page };
    });
    await expect(repo.get('p1')).rejects.toMatchObject({ code: 'payments/session-changed' });
  });

  it('does not send reads or writes while offline', async () => {
    const { repo, invoke, goOffline } = port();
    goOffline();
    await expect(repo.get('p1')).rejects.toMatchObject({ code: 'payments/offline' });
    await expect(repo.record(input)).rejects.toMatchObject({ code: 'payments/offline' });
    expect(invoke).not.toHaveBeenCalled();
  });

  it('returns a typed excess challenge without an optimistic movement', async () => {
    const { repo, invoke } = port();
    const money = { baseCents: 2, vatCents: 0, totalCents: 2 };
    const confirmationToken = 'a'.repeat(64);
    invoke.mockRejectedValueOnce({
      code: 'functions/failed-precondition',
      details: {
        reason: 'excess_confirmation_required',
        confirmationToken,
        pending: money,
        excess: money,
      },
    });
    expect(await repo.record(input)).toEqual({
      status: 'confirmation-required',
      confirmationToken,
      pending: money,
      excess: money,
    });
    expect(invoke).toHaveBeenCalledWith(input);
  });
});
