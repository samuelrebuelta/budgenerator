import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { generateId } from '@bg/domain';
import { validateMemberName } from '@bg/domain/workforce/validation';
import { colors, spacing } from '@bg/ui-tokens';
import { allowSavedMutation } from '../../../../src/features/budgets/offline';
import { haptic } from '../../../../src/features/projects/mutations';
import { teamErrorMessage } from '../../../../src/features/team/copy';
import { useWorkforceStore } from '../../../../src/state/stores';
import { Button, Card, Notice, Text, TextField } from '../../../../src/ui';

/** Create or edit a team member (native sheet). */
export default function MemberEditorSheet() {
  const router = useRouter();
  const { memberId = '' } = useLocalSearchParams<{ memberId?: string }>();
  const existing = useWorkforceStore((state) =>
    memberId ? state.members.find((member) => member.id === memberId) : undefined,
  );
  const [name, setName] = useState(existing?.name ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const title = existing ? 'Editar persona' : 'Añadir persona';

  const handleSave = async () => {
    if (saving) return;
    setError('');
    if (!allowSavedMutation()) {
      haptic('warning');
      return;
    }

    let validName: string;
    try {
      validName = validateMemberName(name);
    } catch (validationError) {
      setError(teamErrorMessage(validationError));
      haptic('warning');
      return;
    }

    const now = new Date().toISOString();
    setSaving(true);
    try {
      await useWorkforceStore.getState().saveMember({
        id: existing?.id ?? generateId(),
        name: validName,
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
        testID="member-editor-sheet"
      >
        <Text tone="muted">Solo guardamos el nombre y si está activa en el equipo.</Text>
        <Card style={styles.card}>
          <TextField
            label="Nombre"
            value={name}
            onChangeText={setName}
            maxLength={100}
            autoCapitalize="words"
            editable={!saving}
            returnKeyType="done"
            onSubmitEditing={() => void handleSave()}
            testID="member-name-input"
          />
        </Card>
        {error ? (
          <Notice tone="danger" plain testID="member-editor-error">
            {error}
          </Notice>
        ) : null}
        <Button
          label="Guardar persona"
          fullWidth
          disabled={saving}
          loading={saving}
          onPress={() => void handleSave()}
          testID="member-save-button"
        />
      </KeyboardAwareScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: spacing[4], gap: spacing[4], paddingBottom: spacing[12] },
  card: { gap: spacing[3] },
});
