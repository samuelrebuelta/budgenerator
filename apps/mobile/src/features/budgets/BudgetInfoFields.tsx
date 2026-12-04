import { StyleSheet, View } from 'react-native';
import { t } from '@bg/domain/i18n';
import type { BudgetInfo } from '@bg/domain/types';
import { colors, spacing } from '@bg/ui-tokens';
import { openAddressInMaps } from '../../platform/maps';
import { useBudgetStore } from '../../state/stores';
import { Button, Card, DateField, Text, TextField } from '../../ui';
import { runEdit } from './editing';

/** «Información del cliente» of the web's `BudgetHeader`, with the same labels and placeholders. */
export function BudgetInfoFields({
  info,
  isDraft,
  readOnly,
  onEdit,
}: {
  info: BudgetInfo;
  isDraft: boolean;
  readOnly: boolean;
  onEdit?: (patch: Partial<BudgetInfo>) => void;
}) {
  const updateInfo = useBudgetStore((state) => state.updateInfo);
  const edit = (patch: Partial<BudgetInfo>) => {
    if (readOnly) return;
    if (onEdit) onEdit(patch);
    else runEdit(isDraft, () => updateInfo(patch));
  };
  const editable = !readOnly;
  const hasAddress = Boolean(info.address.trim());
  return (
    <Card style={styles.card}>
      <Text variant="label" weight="semibold" tone="muted" style={styles.heading}>
        {t('header.clientInfo').toLocaleUpperCase('es')}
      </Text>
      <TextField
        label={t('header.clientName')}
        value={info.clientName}
        placeholder={t('header.clientNamePlaceholder')}
        autoCapitalize="words"
        editable={editable}
        onChangeText={(clientName) => edit({ clientName })}
        testID="budget-client-name"
      />
      <View style={styles.addressBlock}>
        <TextField
          label={t('header.address')}
          value={info.address}
          placeholder={t('header.addressPlaceholder')}
          autoCapitalize="sentences"
          editable={editable}
          onChangeText={(address) => edit({ address })}
        />
        {hasAddress ? (
          <View style={styles.mapAction}>
            <Button
              label="Abrir en Mapas"
              icon="map-pin"
              variant="ghost"
              onPress={() => void openAddressInMaps(info.address)}
              testID="budget-open-maps"
            />
          </View>
        ) : null}
      </View>
      <View style={styles.row}>
        <View style={[styles.half, styles.dateField]}>
          <Text variant="label" weight="medium" style={styles.fieldLabel}>
            {t('header.date')}
          </Text>
          <DateField
            label={t('header.date')}
            value={info.date}
            disabled={!editable}
            clearable={editable}
            onChange={(date) => edit({ date })}
            testID="budget-date"
          />
        </View>
        <View style={styles.half}>
          <TextField
            label={t('header.budgetNumber')}
            value={info.budgetNumber}
            placeholder={t('header.budgetNumberPlaceholder')}
            editable={editable}
            onChangeText={(budgetNumber) => edit({ budgetNumber })}
          />
        </View>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing[3] },
  heading: { letterSpacing: 0.5 },
  addressBlock: { gap: spacing[1] },
  mapAction: { alignItems: 'flex-start' },
  row: { flexDirection: 'row', gap: spacing[3] },
  half: { flex: 1 },
  dateField: { gap: spacing[1] },
  fieldLabel: { color: colors['ink-soft'] },
});
