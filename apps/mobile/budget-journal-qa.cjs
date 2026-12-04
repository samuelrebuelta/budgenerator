function isBudgetJournalQaBuild(env) {
  if (env.BG018_SQLITE_JOURNAL_QA === undefined) return false;
  if (
    env.BG018_SQLITE_JOURNAL_QA !== '1' ||
    env.APP_VARIANT !== 'development' ||
    env.EAS_BUILD ||
    env.EAS_BUILD_PROFILE ||
    (env.BG_STARTER_MODE !== undefined && env.BG_STARTER_MODE !== 'off') ||
    (env.EXPO_PUBLIC_EMULATOR_HOST !== undefined &&
      !['127.0.0.1', '10.0.2.2'].includes(env.EXPO_PUBLIC_EMULATOR_HOST))
  )
    throw new Error('BG018_SQLITE_JOURNAL_QA=1 requiere un binario development local y separado.');
  return true;
}

module.exports = { isBudgetJournalQaBuild };
