import { useCallback, useRef, useState } from 'react';
import { Modal, Platform } from 'react-native';
import { useFocusEffect, useNavigation, useRouter } from 'expo-router';
import { getAuth } from '@react-native-firebase/auth';
import { CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto';
import { isSessionCurrent, sessionRevision } from '@bg/app-core/session';
import { hasBc3Items } from '@bg/domain/bc3/importPreview';
import {
  contentOf,
  documentTotals,
  encodeContent,
  validateConstructionContent,
  type ConstructionDocument,
} from '@bg/domain/construction-document';
import { toUserMessage, UserFacingError } from '@bg/domain/lib/errors';
import { useTemplateStore } from '../../state/stores';
import { Button, Notice, Screen, Text } from '../../ui';
import { Bc3Import, type Bc3ImportDestination } from '../bc3-import/Bc3Import';
import { isAppOffline } from '../budgets/offline';
import { countLabel } from '../catalog/model';

interface Review {
  document: ConstructionDocument;
  chapters: number;
  items: number;
  isCurrent(): boolean;
  resolve(message: string): void;
  reject(error: Error): void;
}

export function TemplateBc3Import({ uid }: { uid: string }) {
  const router = useRouter();
  const navigation = useNavigation();
  const active = useRef<Review | null>(null);
  const submitting = useRef<Review | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const clear = useCallback(() => {
    active.current = null;
    submitting.current = null;
    setReview(null);
    setSaving(false);
    setError('');
  }, []);
  const cancel = useCallback(() => {
    const request = active.current;
    clear();
    request?.reject(new UserFacingError('No se confirmó la importación de la plantilla.'));
  }, [clear]);
  useFocusEffect(
    useCallback(() => {
      clear();
      return cancel;
    }, [cancel, clear]),
  );

  const captureDestination = (account: string): Bc3ImportDestination => {
    const revision = sessionRevision();
    const isCurrent = () =>
      navigation.isFocused() &&
      isSessionCurrent(account, revision) &&
      getAuth().currentUser?.uid === account;
    return {
      isCurrent,
      async confirm({ document, summary }) {
        if (!isCurrent() || document?.kind !== 'template' || !hasBc3Items(document))
          throw new UserFacingError('El archivo no contiene una plantilla con partidas vigente.');
        const issue = validateConstructionContent(document)[0];
        if (issue || !documentTotals(document).valid)
          throw new UserFacingError(issue?.message ?? 'Revisa los importes de la plantilla.');
        encodeContent(contentOf(document));
        const name = (
          document.business.name.trim() ||
          document.header.title.trim() ||
          'Plantilla importada'
        ).slice(0, 200);
        return new Promise<string>((resolve, reject) => {
          // A separate modal owns the final action and can revoke it on dismissal, even while saving.
          const request: Review = {
            document: { ...document, business: { ...document.business, name, date: '' } },
            chapters: summary.chapters,
            items: summary.items,
            isCurrent,
            resolve,
            reject,
          };
          active.current = request;
          setReview(request);
        });
      },
    };
  };

  const create = async () => {
    if (!review || active.current !== review || submitting.current || !review.isCurrent()) return;
    const isCurrent = () => active.current === review && review.isCurrent();
    const assertCurrent = () => {
      if (!isCurrent()) throw new UserFacingError('El destino de la plantilla ya no está activo.');
    };
    if (isAppOffline()) {
      setError('Conéctate para crear la plantilla.');
      return;
    }
    submitting.current = review;
    setSaving(true);
    setError('');
    try {
      // Deterministic for the same normalized source, including after closing or restarting the app.
      const digest = await digestStringAsync(
        CryptoDigestAlgorithm.SHA256,
        JSON.stringify(review.document),
      );
      assertCurrent();
      if (isAppOffline()) throw new UserFacingError('Conéctate para crear la plantilla.');
      const id = await useTemplateStore
        .getState()
        .createTemplateFrom(
          review.document,
          review.document.business.name,
          `bc3-${digest}`,
          assertCurrent,
        );
      assertCurrent();
      clear();
      review.resolve('Se ha guardado la plantilla.');
      router.push({ pathname: '/menu/template/[templateId]', params: { templateId: id } });
    } catch (cause) {
      if (isCurrent())
        setError(toUserMessage(cause, 'No se pudo confirmar la creación de la plantilla.'));
    } finally {
      if (submitting.current === review) {
        submitting.current = null;
        setSaving(false);
      }
    }
  };

  return (
    <>
      <Bc3Import
        uid={uid}
        target="template"
        confirmLabel="Revisar nombre y crear"
        captureDestination={captureDestination}
      />
      {review ? (
        <Modal
          presentationStyle={Platform.OS === 'ios' ? 'formSheet' : 'fullScreen'}
          onRequestClose={cancel}
        >
          <Screen edges={['top', 'bottom']}>
            <Text variant="title" accessibilityRole="header">
              Confirmar plantilla BC3
            </Text>
            <Text weight="semibold">{review.document.business.name}</Text>
            <Text tone="muted">{`${countLabel(review.chapters, 'capítulo', 'capítulos')} · ${countLabel(review.items, 'partida', 'partidas')}`}</Text>
            {error ? <Notice tone="danger">{error}</Notice> : null}
            <Button
              label={error ? 'Reintentar creación' : 'Crear plantilla BC3'}
              loading={saving}
              onPress={() => void create()}
            />
            <Button label="Cerrar confirmación de plantilla" variant="secondary" onPress={cancel} />
          </Screen>
        </Modal>
      ) : null}
    </>
  );
}
