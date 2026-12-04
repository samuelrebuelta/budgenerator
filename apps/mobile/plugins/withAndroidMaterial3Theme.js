const { withAndroidStyles } = require('expo/config-plugins');

module.exports = function withAndroidMaterial3Theme(config) {
  return withAndroidStyles(config, (config) => {
    const styles = config.modResults?.resources?.style;
    const appTheme = Array.isArray(styles) && styles.find((style) => style?.$?.name === 'AppTheme');

    if (!appTheme || typeof appTheme.$.parent !== 'string') {
      throw new Error(
        'withAndroidMaterial3Theme: no se encontró AppTheme con un padre en el styles.xml generado por Expo.',
      );
    }

    // The native Material date picker resolves its dialog theme from the app theme.
    appTheme.$.parent = 'Theme.Material3.DayNight.NoActionBar';
    return config;
  });
};
