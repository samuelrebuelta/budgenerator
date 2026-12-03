import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { generateId } from '@bg/domain';
import type { CrewColor } from '@bg/domain/types';
import { validateCrewInput } from '@bg/domain/workforce/validation';
import { colors, radii, spacing } from '@bg/ui-tokens';
import { allowSavedMutation } from '../../../../src/features/budgets/offline';
import { haptic } from '../../../../src/features/projects/mutations';
import { CREW_COLOR_OPTIONS, teamErrorMessage } from '../../../../src/features/team/copy';
import { useWorkforceStore } from '../../../../src/state/stores';
import { Button, Card, Checkbox, Notice, Text, TextField, touchTarget } from '../../../../src/ui';

function hasSameMemberIds(left: string[], right: string[]) {
  const a = [...new Set(left)].sort();
  const b = [...new Set(right)].sort();
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

/** Create or edit a work crew: label, color (7 tokens) and member checkboxes. */
export default function CrewEditorSheet() {
  const router = useRouter();
  const { crewId = '' } = useLocalSearchParams<{ crewId?: string }>();
  const existing = useWorkforceStore((state) =>
    crewId ? state.crews.find((crew) => crew.id === crewId) : undefined,
  );
  const members = useWorkforceStore((state) => state.members);

  const [label, setLabel] = useState(existing?.label ?? '');
  const [color, setColor] = useState<CrewColor>(existing?.color ?? 'blue');
  const [memberIds, setMemberIds] = useState<string[]>(existing?.memberIds ?? []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const title = existing ? 'Editar cuadrilla' : 'Crear cuadrilla';

  const toggleMember = (memberId: string) => {
    setMemberIds((current) =>
      current.includes(memberId) ? current.filter((id) => id !== memberId) : [...current, memberId],
    );
  };

  const handleSave = async () => {
    if (saving) return;
    setError('');
    if (!allowSavedMutation()) {
      haptic('warning');
      return;
    }

    const sameSavedMembers = existing ? hasSameMemberIds(existing.memberIds, memberIds) : false;
    let validated: ReturnType<typeof validateCrewInput>;
    try {
      validated = validateCrewInput({ label, color, memberIds }, members, {
        requireActive: !sameSavedMembers,
      });
    } catch (validationError) {
      setError(teamErrorMessage(validationError));
      haptic('warning');
      return;
    }

    const now = new Date().toISOString();
    setSaving(true);
    try {
      await useWorkforceStore.getState().saveCrew({
        id: existing?.id ?? generateId(),
        ...validated,
        status: existing?.status ?? 'active',
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      });
      haptic('success');
      router.back();
    } catch (saveError) {
      setError(teamErrorMessage(saveError));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Stack.Screen options={{ title }} />
      <KeyboardAwareScrollView
        style={styles.screen}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        bottomOffset={24}
        testID="crew-editor-sheet"
      >
        <Text tone="muted">Elige un nombre, un color y las personas que la forman.</Text>

        <Card style={styles.card}>
          <TextField
            label="Etiqueta"
            value={label}
            onChangeText={setLabel}
            maxLength={60}
            placeholder="Por ejemplo, Alba"
            editable={!saving}
            testID="crew-label-input"
          />

          <View style={styles.fieldGroup}>
            <Text variant="label" weight="medium" tone="strong">
              Color
            </Text>
            <View style={styles.colorsGrid}>
              {CREW_COLOR_OPTIONS.map((option) => {
                const selected = color === option.value;
                return (
                  <Pressable
                    key={option.value}
                    accessibilityRole="button"
                    accessibilityLabel={`Color ${option.label}`}
                    accessibilityState={{ selected }}
                    disabled={saving}
                    onPress={() => setColor(option.value)}
                    style={[
                      styles.colorOption,
                      {
                        backgroundColor: option.fill,
                        borderColor: selected ? colors['ink-strong'] : colors['line-strong'],
                        borderWidth: selected ? 2 : 1,
                      },
                    ]}
                    testID={`crew-color-${option.value}`}
                  >
                    <View style={[styles.dot, { backgroundColor: option.dot }]} />
                    <Text variant="caption" weight="semibold" style={{ color: option.ink }}>
                      {option.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        </Card>

        <Card style={styles.card}>
          <Text variant="label" weight="semibold" tone="strong">
            {`Personas (${memberIds.length})`}
          </Text>
          {members.length === 0 ? (
            <Text variant="label" tone="muted" weight="regular">
              Añade una persona antes de crear una cuadrilla.
            </Text>
          ) : (
            <View style={styles.membersList}>
              {members.map((member) => {
                const checked = memberIds.includes(member.id);
                return (
                  <View key={member.id} testID={`crew-member-option-${member.id}`}>
                    <Checkbox
                      checked={checked}
                      accessibilityLabel={`Incluir a ${member.name}`}
                      onChange={() => {
                        if (!saving) toggleMember(member.id);
                      }}
                    >
                      <View style={styles.memberRow}>
                        <Text variant="label" weight="medium" style={styles.flex}>
                          {member.name}
                        </Text>
                        {member.status === 'inactive' ? (
                          <Text variant="caption" tone="muted">
                            Inactiva
                          </Text>
                        ) : null}
                      </View>
                    </Checkbox>
                  </View>
                );
              })}
            </View>
          )}
        </Card>

        {error ? (
          <Notice tone="danger" plain testID="crew-editor-error">
            {error}
          </Notice>
        ) : null}

        <Button
          label="Guardar cuadrilla"
          fullWidth
          disabled={saving}
          loading={saving}
          onPress={() => void handleSave()}
          testID="crew-save-button"
        />
      </KeyboardAwareScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: spacing[4], gap: spacing[4], paddingBottom: spacing[12] },
  card: { gap: spacing[3] },
  fieldGroup: { gap: spacing[2] },
  colorsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  colorOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[1.5],
    minHeight: touchTarget,
    minWidth: touchTarget,
    paddingHorizontal: spacing[3],
    borderRadius: radii.control,
  },
  dot: { width: 9, height: 9, borderRadius: 4.5 },
  membersList: { gap: spacing[2] },
  memberRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], paddingTop: 2 },
  flex: { flex: 1 },
});
