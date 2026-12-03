/** Synthetic values in the exact shape emitted by the pre-BC3 serializer at 3ce0260. */
export function legacyBudget(id: string, field: 'workItems' | 'sections' = 'workItems') {
  return {
    id,
    info: { clientName: 'Cliente anterior', address: '', date: '2025-03-04', budgetNumber: '1' },
    [field]: [
      {
        id: 'legacy-chapter',
        name: 'Pintura',
        [field === 'sections' ? 'rows' : 'tasks']: [
          { id: 'legacy-task', description: 'Pared', quantity: 2, unit: 'm2', price: 5 },
        ],
      },
    ],
    createdAt: '2025-03-04T10:00:00.000Z',
  };
}
