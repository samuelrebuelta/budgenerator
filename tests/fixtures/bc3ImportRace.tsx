import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { create } from 'zustand';
import { ImportBc3Dialog } from '@/features/bc3-exchange/ui/ImportBc3Dialog';
import { setSessionUid } from '@/shared/model/session';

const read = File.prototype.arrayBuffer;
File.prototype.arrayBuffer = function () {
  if (this.name === 'b-error.bc3') return Promise.reject(new Error('Lectura B fallida'));
  if (this.name !== 'a.bc3') return read.call(this);
  return new Promise((resolve, reject) => {
    window.addEventListener(
      'bc3:finish',
      (event) => {
        if ((event as CustomEvent<boolean>).detail) reject(new Error('Lectura A fallida'));
        else void read.call(this).then(resolve, reject);
      },
      { once: true },
    );
  });
};

const useFixtureCatalog = create(() => ({
  record: { id: 'catalog-1', document: 'original', revision: 7 },
}));

export function Fixture() {
  const scope = useFixtureCatalog((state) => state.record);
  const [instance, setInstance] = useState(0);
  useEffect(() => {
    const changeSession = () => setSessionUid('another-test-user');
    const changeScope = () =>
      useFixtureCatalog.setState(({ record }) => ({ record: { ...record, document: 'updated' } }));
    const changeDestination = () =>
      useFixtureCatalog.setState(({ record }) => ({ record: { ...record, id: 'catalog-2' } }));
    const remount = () => setInstance((value) => value + 1);
    window.addEventListener('bc3:session', changeSession);
    window.addEventListener('bc3:scope', changeScope);
    window.addEventListener('bc3:destination', changeDestination);
    window.addEventListener('bc3:remount', remount);
    return () => {
      window.removeEventListener('bc3:session', changeSession);
      window.removeEventListener('bc3:scope', changeScope);
      window.removeEventListener('bc3:destination', changeDestination);
      window.removeEventListener('bc3:remount', remount);
    };
  }, []);
  return (
    <div
      data-document={scope.document}
      data-revision={scope.revision}
      data-destination={scope.id}
      data-instance={instance}
    >
      <ImportBc3Dialog
        key={instance}
        target="catalog"
        scope={scope}
        destinationId={scope.id}
        onConfirm={async () => {
          useFixtureCatalog.setState(({ record }) => ({
            record: { ...record, revision: record.revision + 1 },
          }));
          await new Promise<void>((resolve, reject) => {
            window.addEventListener(
              'bc3:stored',
              (event) => {
                if ((event as CustomEvent<boolean>).detail)
                  reject(new Error('Guardado no confirmado'));
                else resolve();
              },
              { once: true },
            );
          });
        }}
      />
    </div>
  );
}

setSessionUid('test-user');
createRoot(document.getElementById('root')!).render(<Fixture />);
