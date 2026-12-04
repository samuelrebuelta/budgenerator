import { renderRouter } from 'expo-router/testing-library';
import LegacyProjectPaymentsRoute, { LegacyProjectDetail } from './LegacyProjectPaymentsRoute';

/** Preserve historical DEMO component coverage without wiring it into the application router. */
export function renderLegacyProjectPayments(
  appDir: string,
  options: Parameters<typeof renderRouter>[1],
) {
  return renderRouter(
    {
      appDir,
      overrides: {
        '(app)/(tabs)/projects/[projectId]/payments': LegacyProjectPaymentsRoute,
        '(app)/(tabs)/projects/[projectId]/index': LegacyProjectDetail,
      },
    },
    options,
  );
}
