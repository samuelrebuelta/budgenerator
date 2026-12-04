import { useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import type { WorkCrew, WorkforceMember } from '@bg/domain/workforce/types';
import { colors, radii, spacing } from '@bg/ui-tokens';
import { allowSavedMutation } from '../../../../src/features/budgets/offline';
import { haptic } from '../../../../src/features/projects/mutations';
import { crewColor } from '../../../../src/features/projects/team';
import { teamErrorMessage } from '../../../../src/features/team/copy';
import { HeaderIconButton } from '../../../../src/navigation/HeaderIconButton';
import { useWorkforceStore } from '../../../../src/state/stores';
import { Button, Card, Notice, Text, touchTarget } from '../../../../src/ui';

type ManageTab = 'members' | 'crews';

function StatusBadge({ status }: { status: 'active' | 'inactive' }) {
  const active = status === 'active';
  return (
    <View style={[styles.badge, active ? styles.badgeActive : styles.badgeInactive]}>
      <Text
        variant="caption"
        weight="semibold"
        style={active ? styles.badgeActiveText : styles.badgeInactiveText}
      >
        {active ? 'Activa' : 'Inactiva'}
      </Text>
    </View>
  );
}

/**
 * «Gestionar equipo» (web `TeamManagePage`): segmented control for People and Crews, active/inactive
 * status toggles with deactivation confirmation, no physical deletes, D4 offline guard.
 */
export default function TeamManageScreen() {
  const router = useRouter();
  const members = useWorkforceStore((state) => state.members);
  const crews = useWorkforceStore((state) => state.crews);
  const setMemberStatus = useWorkforceStore((state) => state.setMemberStatus);
  const setCrewStatus = useWorkforceStore((state) => state.setCrewStatus);

  const [tab, setTab] = useState<ManageTab>('members');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');

  const activeMembers = useMemo(
    () => members.filter((member) => member.status === 'active'),
    [members],
  );

  const runStatusChange = async (key: string, operation: () => Promise<void>) => {
    if (busy) return;
    if (!allowSavedMutation()) {
      haptic('warning');
      return;
    }
    setBusy(key);
    setError('');
    try {
      await operation();
      haptic('success');
    } catch (reason) {
      setError(teamErrorMessage(reason));
    } finally {
      setBusy(null);
    }
  };

  const toggleMemberStatus = (member: WorkforceMember) => {
    if (member.status === 'active') {
      if (!allowSavedMutation()) {
        haptic('warning');
        return;
      }
      Alert.alert(
        `Desactivar a ${member.name}`,
        'Dejará de aparecer para nuevas asignaciones, pero se conservará en el histórico.',
        [
          { text: 'Cancelar', style: 'cancel' },
          {
            text: 'Desactivar',
            style: 'destructive',
            onPress: () =>
              void runStatusChange(`member:${member.id}`, () =>
                setMemberStatus(member.id, 'inactive'),
              ),
          },
        ],
      );
      return;
    }
    void runStatusChange(`member:${member.id}`, () => setMemberStatus(member.id, 'active'));
  };

  const toggleCrewStatus = (crew: WorkCrew) => {
    if (crew.status === 'active') {
      if (!allowSavedMutation()) {
        haptic('warning');
        return;
      }
      Alert.alert(
        `Desactivar cuadrilla ${crew.label}`,
        'Dejará de aparecer para nuevas asignaciones, pero se conservará en el histórico.',
        [
          { text: 'Cancelar', style: 'cancel' },
          {
            text: 'Desactivar',
            style: 'destructive',
            onPress: () =>
              void runStatusChange(`crew:${crew.id}`, () => setCrewStatus(crew.id, 'inactive')),
          },
        ],
      );
      return;
    }
    void runStatusChange(`crew:${crew.id}`, () => setCrewStatus(crew.id, 'active'));
  };

  const openNew = () => {
    if (tab === 'members') router.push('/team/member');
    else router.push('/team/crew');
  };

  return (
    <>
      <Stack.Screen
        options={{
          headerRight: () => (
            <HeaderIconButton
              icon="plus"
              label={tab === 'members' ? 'Añadir persona' : 'Crear cuadrilla'}
              onPress={openNew}
              testID="manage-add-button"
            />
          ),
        }}
      />
      <ScrollView
        style={styles.screen}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        testID="team-manage-screen"
      >
        <View style={styles.segmented} accessibilityRole="tablist">
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === 'members' }}
            accessibilityLabel={`Personas (${members.length})`}
            onPress={() => setTab('members')}
            style={[styles.segment, tab === 'members' && styles.segmentSelected]}
            testID="manage-tab-members"
          >
            <Text
              variant="label"
              weight="semibold"
              style={tab === 'members' ? styles.segmentTextSelected : styles.segmentText}
            >
              {`Personas (${members.length})`}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === 'crews' }}
            accessibilityLabel={`Cuadrillas (${crews.length})`}
            onPress={() => setTab('crews')}
            style={[styles.segment, tab === 'crews' && styles.segmentSelected]}
            testID="manage-tab-crews"
          >
            <Text
              variant="label"
              weight="semibold"
              style={tab === 'crews' ? styles.segmentTextSelected : styles.segmentText}
            >
              {`Cuadrillas (${crews.length})`}
            </Text>
          </Pressable>
        </View>

        {error ? (
          <Notice tone="danger" plain testID="manage-error">
            {error}
          </Notice>
        ) : null}

        {tab === 'members' ? (
          <View style={styles.section} testID="manage-members-section">
            <View style={styles.sectionHeader}>
              <Text variant="caption" tone="muted">
                {`${activeMembers.length} activas de ${members.length}`}
              </Text>
              <Button
                label="Añadir persona"
                variant="secondary"
                icon="plus"
                onPress={() => router.push('/team/member')}
                testID="manage-add-member"
              />
            </View>

            {members.length === 0 ? (
              <Card style={styles.emptyCard} testID="manage-members-empty">
                <Text variant="body" weight="semibold" tone="strong">
                  Empieza por registrar a tu equipo
                </Text>
                <Text variant="label" tone="muted" weight="regular">
                  Añade a las personas que trabajan en tus obras. Después podrás agruparlas y
                  asignarlas a proyectos.
                </Text>
                <Button
                  label="Añadir primera persona"
                  icon="plus"
                  onPress={() => router.push('/team/member')}
                  testID="manage-add-first-member"
                />
              </Card>
            ) : (
              <View style={styles.list}>
                {members.map((member) => {
                  const crewCount = crews.filter((crew) =>
                    crew.memberIds.includes(member.id),
                  ).length;
                  const isBusy = busy === `member:${member.id}`;
                  return (
                    <Card
                      key={member.id}
                      style={styles.itemCard}
                      testID={`manage-member-${member.id}`}
                    >
                      <View style={styles.itemHeader}>
                        <View style={styles.itemTitleRow}>
                          <Text variant="body" weight="semibold" tone="strong" style={styles.flex}>
                            {member.name}
                          </Text>
                          <StatusBadge status={member.status} />
                        </View>
                        <Text variant="caption" tone="muted">
                          {`En ${crewCount} ${crewCount === 1 ? 'cuadrilla' : 'cuadrillas'}`}
                        </Text>
                      </View>
                      <View style={styles.itemActions}>
                        <Button
                          label="Editar"
                          variant="ghost"
                          icon="edit-3"
                          accessibilityLabel={`Editar a ${member.name}`}
                          disabled={!!busy}
                          onPress={() =>
                            router.push({
                              pathname: '/team/member',
                              params: { memberId: member.id },
                            })
                          }
                          testID={`manage-member-edit-${member.id}`}
                        />
                        <Button
                          label={member.status === 'active' ? 'Desactivar' : 'Reactivar'}
                          variant="secondary"
                          accessibilityLabel={`${member.status === 'active' ? 'Desactivar' : 'Reactivar'} a ${member.name}`}
                          disabled={!!busy}
                          loading={isBusy}
                          onPress={() => toggleMemberStatus(member)}
                          testID={`manage-member-status-${member.id}`}
                        />
                      </View>
                    </Card>
                  );
                })}
              </View>
            )}
          </View>
        ) : (
          <View style={styles.section} testID="manage-crews-section">
            <View style={styles.sectionHeader}>
              <Text variant="caption" tone="muted" style={styles.flex}>
                Cada cuadrilla puede compartir integrantes con otras.
              </Text>
              <Button
                label="Crear cuadrilla"
                variant="secondary"
                icon="plus"
                disabled={activeMembers.length === 0}
                onPress={() => router.push('/team/crew')}
                testID="manage-add-crew"
              />
            </View>

            {crews.length === 0 ? (
              <Card style={styles.emptyCard} testID="manage-crews-empty">
                <Text variant="body" weight="semibold" tone="strong">
                  Todavía no hay cuadrillas
                </Text>
                <Text variant="label" tone="muted" weight="regular">
                  Ponles una etiqueta y un color para reconocerlas rápido al asignarlas a un
                  proyecto.
                </Text>
                <Button
                  label="Crear cuadrilla"
                  variant="secondary"
                  icon="plus"
                  disabled={activeMembers.length === 0}
                  onPress={() => router.push('/team/crew')}
                  testID="manage-create-first-crew"
                />
                {activeMembers.length === 0 ? (
                  <Text variant="caption" tone="muted" testID="manage-crews-need-member">
                    Añade primero una persona activa.
                  </Text>
                ) : null}
              </Card>
            ) : (
              <View style={styles.list}>
                {crews.map((crew) => {
                  const palette = crewColor(crew.color);
                  const crewMembers = crew.memberIds
                    .map((id) => members.find((member) => member.id === id))
                    .filter((member): member is WorkforceMember => Boolean(member));
                  const activeCount = crewMembers.filter(
                    (member) => member.status === 'active',
                  ).length;
                  const isBusy = busy === `crew:${crew.id}`;

                  return (
                    <Card key={crew.id} style={styles.itemCard} testID={`manage-crew-${crew.id}`}>
                      <View style={styles.itemHeader}>
                        <View style={styles.itemTitleRow}>
                          <View style={[styles.crewChip, { backgroundColor: palette.fill }]}>
                            <View style={[styles.dot, { backgroundColor: palette.dot }]} />
                            <Text variant="label" weight="semibold" style={{ color: palette.ink }}>
                              {crew.label}
                            </Text>
                          </View>
                          <StatusBadge status={crew.status} />
                        </View>

                        <Text variant="label" tone="muted" weight="regular">
                          {crewMembers.map((member) => member.name).join(', ') || 'Sin integrantes'}
                        </Text>

                        {activeCount === 0 ? (
                          <Text
                            variant="caption"
                            weight="semibold"
                            style={styles.warningText}
                            testID={`manage-crew-no-active-${crew.id}`}
                          >
                            Sin integrantes activos
                          </Text>
                        ) : (
                          <Text variant="caption" tone="muted">
                            {`${activeCount} ${activeCount === 1 ? 'persona activa' : 'personas activas'}`}
                          </Text>
                        )}
                      </View>

                      <View style={styles.itemActions}>
                        <Button
                          label="Editar"
                          variant="ghost"
                          icon="edit-3"
                          accessibilityLabel={`Editar cuadrilla ${crew.label}`}
                          disabled={!!busy}
                          onPress={() =>
                            router.push({ pathname: '/team/crew', params: { crewId: crew.id } })
                          }
                          testID={`manage-crew-edit-${crew.id}`}
                        />
                        <Button
                          label={crew.status === 'active' ? 'Desactivar' : 'Reactivar'}
                          variant="secondary"
                          accessibilityLabel={`${crew.status === 'active' ? 'Desactivar' : 'Reactivar'} cuadrilla ${crew.label}`}
                          disabled={!!busy}
                          loading={isBusy}
                          onPress={() => toggleCrewStatus(crew)}
                          testID={`manage-crew-status-${crew.id}`}
                        />
                      </View>
                    </Card>
                  );
                })}
              </View>
            )}
          </View>
        )}
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: spacing[4], gap: spacing[4], paddingBottom: spacing[12] },
  segmented: {
    flexDirection: 'row',
    backgroundColor: colors['surface-muted'],
    borderRadius: radii.control,
    padding: 3,
    gap: 3,
  },
  segment: {
    flex: 1,
    minHeight: touchTarget,
    borderRadius: radii.control - 2,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing[3],
  },
  segmentSelected: { backgroundColor: colors.surface },
  segmentText: { color: colors['ink-muted'] },
  segmentTextSelected: { color: colors['ink-strong'] },
  section: { gap: spacing[3] },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[2],
  },
  emptyCard: { gap: spacing[3] },
  list: { gap: spacing[3] },
  itemCard: { gap: spacing[3] },
  itemHeader: { gap: spacing[1.5] },
  itemTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[2],
  },
  itemActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: spacing[2],
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
    paddingTop: spacing[2.5],
  },
  badge: {
    paddingHorizontal: spacing[2.5],
    paddingVertical: 3,
    borderRadius: radii.pill,
  },
  badgeActive: { backgroundColor: colors['success-surface'] },
  badgeInactive: { backgroundColor: colors['surface-muted'] },
  badgeActiveText: { color: colors['success-ink'] },
  badgeInactiveText: { color: colors['ink-muted'] },
  crewChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1.5],
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[1],
    borderRadius: radii.pill,
  },
  dot: { width: 9, height: 9, borderRadius: 4.5 },
  warningText: { color: colors['warning-ink'] },
  flex: { flex: 1 },
});
