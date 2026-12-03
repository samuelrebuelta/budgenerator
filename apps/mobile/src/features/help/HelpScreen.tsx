import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { helpTopics as HELP_TOPICS, type HelpQuestion } from '@bg/domain/help/helpContent';
import { normalizeCatalogText } from '@bg/domain/catalog/search';
import { colors, radii, spacing } from '@bg/ui-tokens';
import { menuOnGlass } from '../../navigation/options';
import {
  Button,
  Icon,
  Notice,
  Screen,
  Text,
  TextField,
  controlHeight,
  shapes,
  systemColors,
} from '../../ui';
import { SetupEntryButton } from '../setup/SetupEntryButton';

const nativeRoutes: Partial<Record<string, Href>> = {
  '/budgets': '/budgets',
  '/projects': '/projects',
  '/profile': '/menu/profile',
  '/catalog': '/menu/catalog',
  '/templates': '/menu/templates',
  '/account': '/menu/account',
};

const nativeSteps: Record<string, string> = {
  'Abre Mi cuenta desde el lateral o el menú superior en móvil.':
    'Abre el menú y entra en Mi cuenta.',
  'Abre el catálogo para añadir o editar capítulos y partidas, con sus unidades, costes y PVP.':
    'Añade o edita capítulos y partidas, con sus unidades, costes y PVP.',
  'Comprueba los cambios antes de cerrar sesión o actualizar la aplicación. La PWA guarda recursos de la app, pero necesita red para cargar y guardar documentos nuevos.':
    'Sin conexión puedes consultar los datos que ya están en el dispositivo y trabajar en un borrador de presupuesto. Conéctate para guardar los cambios.',
};

function Question({ item }: { item: HelpQuestion }) {
  const router = useRouter();
  const [expanded, setExpanded] = useState(false);
  const href = nativeRoutes[item.link.to];
  return (
    <View style={styles.question}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={item.question}
        accessibilityState={{ expanded }}
        android_ripple={{ color: systemColors.ripple }}
        onPress={() => setExpanded(!expanded)}
        style={({ pressed }) => [styles.trigger, pressed && styles.pressed]}
      >
        <Text weight="semibold" style={styles.grow}>
          {item.question}
        </Text>
        <Icon name={expanded ? 'chevron-up' : 'chevron-down'} size={18} color={colors.primary} />
      </Pressable>
      {expanded ? (
        <View style={styles.steps}>
          {item.steps.map((step, index) => (
            <View
              key={step}
              style={styles.step}
              accessible
              accessibilityLabel={`Paso ${index + 1}: ${nativeSteps[step] ?? step}`}
            >
              <View style={styles.number}>
                <Text variant="caption" weight="semibold">
                  {index + 1}
                </Text>
              </View>
              <Text style={styles.grow}>{nativeSteps[step] ?? step}</Text>
            </View>
          ))}
          {href ? (
            <Button
              label={item.link.label}
              variant="link"
              icon="chevron-right"
              onPress={() => router.navigate(href)}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

export function HelpScreen() {
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const words = normalizeCatalogText(query).split(/\s+/).filter(Boolean);
  const topics = HELP_TOPICS.map((topic) => ({
    ...topic,
    questions: topic.questions.filter((question) => {
      const searchable = normalizeCatalogText(
        [
          topic.title,
          topic.description,
          question.question,
          ...question.steps.map((step) => nativeSteps[step] ?? step),
        ].join(' '),
      );
      return words.every((word) => searchable.includes(word));
    }),
  })).filter((topic) => topic.questions.length > 0);

  return (
    <Screen edges={['bottom']} transparent={menuOnGlass}>
      <Text tone="muted">Encuentra respuestas y sigue los pasos sin salir de la app.</Text>
      <SetupEntryButton />
      <TextField
        label="Buscar en ayuda"
        placeholder="Ej. logo, contraseña, PDF"
        value={query}
        onChangeText={(text) => {
          setCollapsed(new Set());
          setQuery(text);
        }}
        clearButtonMode="while-editing"
        returnKeyType="search"
      />
      {topics.length ? (
        topics.map((topic) => {
          const expanded = !collapsed.has(topic.id);
          return (
            <View key={topic.id} style={styles.section}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={topic.title}
                accessibilityState={{ expanded }}
                android_ripple={{ color: systemColors.ripple }}
                onPress={() =>
                  setCollapsed((previous) => {
                    const next = new Set(previous);
                    if (next.has(topic.id)) next.delete(topic.id);
                    else next.add(topic.id);
                    return next;
                  })
                }
                style={styles.topic}
              >
                <View style={styles.grow}>
                  <Text variant="title" tone="strong">
                    {topic.title}
                  </Text>
                  <Text variant="label" weight="regular" tone="muted">
                    {topic.description}
                  </Text>
                </View>
                <Icon
                  name={expanded ? 'chevron-up' : 'chevron-down'}
                  size={18}
                  color={colors.primary}
                />
              </Pressable>
              {expanded ? (
                <View style={styles.group}>
                  {topic.questions.map((question) => (
                    <Question key={question.question} item={question} />
                  ))}
                </View>
              ) : null}
            </View>
          );
        })
      ) : (
        <Notice title="Sin resultados">Prueba con una palabra más corta o con otro término.</Notice>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  section: { gap: spacing[2] },
  topic: {
    minHeight: controlHeight,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    borderRadius: shapes.field,
    overflow: 'hidden',
  },
  group: {
    backgroundColor: colors.surface,
    borderRadius: shapes.group,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  question: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  trigger: {
    minHeight: controlHeight,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    padding: spacing[3],
  },
  pressed: { backgroundColor: colors['surface-muted'] },
  grow: { flex: 1 },
  steps: { gap: spacing[3], paddingHorizontal: spacing[3], paddingBottom: spacing[2] },
  step: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing[2] },
  number: {
    minWidth: 24,
    minHeight: 24,
    borderRadius: radii.pill,
    backgroundColor: systemColors.secondaryContainer,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing[1],
  },
});
