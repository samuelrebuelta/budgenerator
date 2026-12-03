import { describe, expect, it, vi } from 'vitest';
import {
  evaluateLegacyBudgetEligibility,
  type LegacyBudgetEligibilityPorts,
  type VersionedBudgetScope,
} from '../functions/src/budget/legacyEligibility';
import fixture from '../packages/domain/tests/fixtures/legacyBudget.json';

const scope = { uid: 'synthetic-owner', budgetId: fixture.id };
const binding: VersionedBudgetScope = { ...scope, version: 'opaque-version' };
const now = 100;
const privateValue = 'SYNTHETIC-PRIVATE-VALUE';
const positive = {
  ...fixture,
  workItems: [
    {
      id: 'one',
      name: 'Prueba',
      tasks: [{ id: 'two', description: 'Prueba', unit: 'unit', price: 2, quantity: 3 }],
    },
  ],
};

function ports(patch: Partial<LegacyBudgetEligibilityPorts> = {}): LegacyBudgetEligibilityPorts {
  return {
    readSource: async () => ({ status: 'found', binding, source: positive }),
    readInverseLink: async () => ({ found: false, coverage: 'complete' }),
    now: () => now,
    ...patch,
  };
}

function evidence(patch: Partial<VersionedBudgetScope> = {}, expiresAt = now + 1) {
  // This is the only positive source in the tests. No production attestation adapter exists.
  return {
    status: 'attested-unlinked-draft',
    binding: { ...binding, ...patch },
    expiresAt,
  } as const;
}

describe('evaluación interna de elegibilidad BG-020', () => {
  it.each(['sourceLeadId', 'projectId'] as const)(
    'bloquea un vínculo directo %s aunque el inverso no exista',
    async (key) => {
      const readInverseLink = vi
        .fn<LegacyBudgetEligibilityPorts['readInverseLink']>()
        .mockResolvedValue({ found: false, coverage: 'complete' });
      expect(
        await evaluateLegacyBudgetEligibility(
          scope,
          ports({
            readSource: async () => ({
              status: 'found',
              binding,
              source: { ...positive, [key]: privateValue },
            }),
            readInverseLink,
          }),
        ),
      ).toStrictEqual({ status: 'blocked', reason: 'direct-link' });
      expect(readInverseLink).not.toHaveBeenCalled();
    },
  );

  it('un vínculo directo reconocible no deja de bloquear si el resto del esquema es desconocido', async () => {
    expect(
      await evaluateLegacyBudgetEligibility(
        scope,
        ports({
          readSource: async () => ({
            status: 'found',
            binding,
            source: { sourceLeadId: privateValue },
          }),
        }),
      ),
    ).toStrictEqual({ status: 'blocked', reason: 'direct-link' });
  });

  it('bloquea un presupuesto aceptado sin confundirlo con retirada histórica', async () => {
    expect(
      await evaluateLegacyBudgetEligibility(
        scope,
        ports({
          readSource: async () => ({
            status: 'found',
            binding,
            source: { ...positive, acceptedAt: '2026-11-07T10:00:00Z' },
          }),
        }),
      ),
    ).toStrictEqual({ status: 'blocked', reason: 'incompatible-state' });
  });

  it.each(['project', 'lead', 'publication'] as const)(
    'bloquea un vínculo solo inverso de %s, incluso con cobertura incompleta',
    async (found) => {
      const readInverseLink = vi.fn<LegacyBudgetEligibilityPorts['readInverseLink']>(
        async (_, kind) =>
          kind === found
            ? { found: true, coverage: 'truncated' }
            : { found: false, coverage: 'complete' },
      );
      const result = await evaluateLegacyBudgetEligibility(scope, ports({ readInverseLink }));
      expect(result).toStrictEqual({ status: 'blocked', reason: 'inverse-link', kind: found });
      expect(readInverseLink.mock.calls).toStrictEqual([
        [binding, 'project'],
        [binding, 'lead'],
        [binding, 'publication'],
      ]);
    },
  );

  it('un vínculo inverso confirmado prevalece sobre un error en otro índice', async () => {
    expect(
      await evaluateLegacyBudgetEligibility(
        scope,
        ports({
          readInverseLink: async (_, kind) => {
            if (kind === 'lead') throw new Error(privateValue);
            return { found: kind === 'publication', coverage: 'complete' };
          },
        }),
      ),
    ).toStrictEqual({ status: 'blocked', reason: 'inverse-link', kind: 'publication' });
  });

  it('tres resultados vacíos y acceptedAt nulo no acreditan retirada ni purga anteriores', async () => {
    const source = { ...positive, acceptedAt: null, projectId: null };
    expect(
      await evaluateLegacyBudgetEligibility(
        scope,
        ports({ readSource: async () => ({ status: 'found', binding, source }) }),
      ),
    ).toStrictEqual({ status: 'unknown', reason: 'history-unaccredited' });
  });

  it('una copia del origen o una supuesta acreditación en sus datos no se acepta como evidencia', async () => {
    const source = { ...positive, backup: positive, eligibility: evidence() };
    expect(
      await evaluateLegacyBudgetEligibility(
        scope,
        ports({ readSource: async () => ({ status: 'found', binding, source }) }),
      ),
    ).toStrictEqual({ status: 'unknown', reason: 'source-incomplete' });
  });

  it.each(['truncated', 'unsupported-schema'] as const)(
    'no consulta historia si el puerto declara cobertura %s',
    async (coverage) => {
      const readHistory = vi
        .fn<NonNullable<LegacyBudgetEligibilityPorts['readHistory']>>()
        .mockResolvedValue(evidence());
      expect(
        await evaluateLegacyBudgetEligibility(
          scope,
          ports({
            readInverseLink: async (_, kind) => ({
              found: false,
              coverage: kind === 'publication' ? coverage : 'complete',
            }),
            readHistory,
          }),
        ),
      ).toStrictEqual({ status: 'unknown', reason: 'coverage-incomplete' });
      expect(readHistory).not.toHaveBeenCalled();
    },
  );

  it.each(['readSource', 'readInverseLink', 'readHistory'] as const)(
    'sanitiza un error de %s sin interpretarlo como ausencia',
    async (operation) => {
      expect(
        await evaluateLegacyBudgetEligibility(
          scope,
          ports({
            [operation]: async () => {
              throw new Error(privateValue);
            },
          }),
        ),
      ).toStrictEqual({ status: 'unknown', reason: 'read-failed' });
    },
  );

  it('bloquea cuando el evaluador histórico y BC3 no coinciden', async () => {
    expect(
      await evaluateLegacyBudgetEligibility(
        scope,
        ports({
          readSource: async () => ({ status: 'found', binding, source: fixture }),
          readHistory: async () => evidence(),
        }),
      ),
    ).toStrictEqual({ status: 'blocked', reason: 'not-representable' });
  });

  it('clasifica una raíz ya canónica o mixta como estado incompatible', async () => {
    expect(
      await evaluateLegacyBudgetEligibility(
        scope,
        ports({
          readSource: async () => ({
            status: 'found',
            binding,
            source: { ...positive, revision: 1 },
          }),
        }),
      ),
    ).toStrictEqual({ status: 'blocked', reason: 'incompatible-state' });
  });

  it.each(['missing', 'unsupported-schema'] as const)(
    'no afirma elegibilidad si el origen está %s',
    async (status) => {
      expect(
        await evaluateLegacyBudgetEligibility(
          scope,
          ports({ readSource: async () => ({ status }) }),
        ),
      ).toStrictEqual({ status: 'unknown', reason: 'source-incomplete' });
    },
  );

  it('no entrega referencias o caminos construidos por una entrada fuera de ámbito', async () => {
    const readSource = vi.fn<LegacyBudgetEligibilityPorts['readSource']>();
    expect(
      await evaluateLegacyBudgetEligibility(
        { ...scope, budgetId: 'other/foreign' },
        ports({ readSource }),
      ),
    ).toStrictEqual({ status: 'unknown', reason: 'scope-mismatch' });
    expect(readSource).not.toHaveBeenCalled();
    expect(
      await evaluateLegacyBudgetEligibility(
        scope,
        ports({
          readSource: async () => ({
            status: 'found',
            binding: { ...binding, uid: privateValue },
            source: positive,
          }),
        }),
      ),
    ).toStrictEqual({ status: 'unknown', reason: 'scope-mismatch' });
  });

  it.each([{ uid: 'other' }, { budgetId: 'other' }, { version: 'different' }])(
    'no reutiliza evidencia privilegiada para otro ámbito o versión (%#)',
    async (patch) => {
      expect(
        await evaluateLegacyBudgetEligibility(
          scope,
          ports({ readHistory: async () => evidence(patch) }),
        ),
      ).toStrictEqual({ status: 'unknown', reason: 'scope-mismatch' });
    },
  );

  it('no acepta evidencia caducada, incluida la frontera exacta', async () => {
    expect(
      await evaluateLegacyBudgetEligibility(
        scope,
        ports({ readHistory: async () => evidence({}, now) }),
      ),
    ).toStrictEqual({ status: 'unknown', reason: 'history-expired' });
  });

  it('solo el fixture de evidencia privilegiada vigente demuestra la rama positiva y no devuelve una confirmación', async () => {
    const readHistory = vi
      .fn<NonNullable<LegacyBudgetEligibilityPorts['readHistory']>>()
      .mockResolvedValue(evidence());
    expect(await evaluateLegacyBudgetEligibility(scope, ports({ readHistory }))).toStrictEqual({
      status: 'eligible',
    });
    expect(readHistory).toHaveBeenCalledExactlyOnceWith(binding);
  });
});
