import { Linking, Platform, Share } from 'react-native';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { setNetworkOnline } from '@bg/app-core/network';
import { coordinator, repositories } from '../src/state/stores';
import { setMockUser } from './helpers';

beforeEach(() => {
  coordinator.resetSession(null);
  setNetworkOnline(true);
  setMockUser({ uid: 'estimator-test' });
  jest.clearAllMocks();
});
afterEach(() => {
  setNetworkOnline(true);
  jest.restoreAllMocks();
});

it('explica los requisitos pendientes y permite configurar en la web', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  await renderRouter('./app', { initialUrl: '/menu/estimator' });
  expect(await screen.findByText('Sin configurar')).toBeOnTheScreen();
  expect(screen.getByText(/Añade el nombre de tu empresa/)).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: 'Configurar en la web' }));
  expect(open).toHaveBeenCalledWith('https://budgenerator.web.app/estimator');
});

it('comparte el enlace corto, bloquea la pausa offline y puede pausar y reanudar', async () => {
  (repositories.quoteEstimator.fetchEstimatorLinkStatus as jest.Mock)
    .mockResolvedValueOnce({ published: true, slug: 'reformas-sur' })
    .mockResolvedValueOnce({ published: true, slug: 'reformas-sur' });
  const share = jest
    .spyOn(Share, 'share')
    .mockResolvedValue({ action: Share.sharedAction, activityType: undefined });
  await renderRouter('./app', { initialUrl: '/menu/estimator' });
  expect(await screen.findByText('Activo')).toBeOnTheScreen();
  const url = 'https://budgenerator.web.app/p/reformas-sur';
  expect(screen.getByText(url)).toHaveProp('selectable', true);
  await fireEvent.press(screen.getByRole('button', { name: 'Compartir enlace' }));
  expect(share).toHaveBeenCalledWith(
    expect.objectContaining(Platform.OS === 'ios' ? { url } : { message: url }),
    expect.anything(),
  );
  const pause = screen.getByRole('button', { name: 'Pausar formulario' });
  await act(async () => setNetworkOnline(false));
  await fireEvent.press(pause);
  expect(repositories.quoteEstimator.setEstimatorPaused).not.toHaveBeenCalled();
  await act(async () => setNetworkOnline(true));
  await fireEvent.press(pause);
  expect(await screen.findByText('Pausado')).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: 'Reanudar formulario' }));
  expect(repositories.quoteEstimator.setEstimatorPaused).toHaveBeenNthCalledWith(2, false);
});

it('conserva el enlace largo en un formulario pausado y lo abre en WhatsApp', async () => {
  (repositories.quoteEstimator.fetchEstimatorLinkStatus as jest.Mock).mockResolvedValueOnce({
    published: true,
    token: 'legacy-token',
    paused: true,
  });
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  await renderRouter('./app', { initialUrl: '/menu/estimator' });
  expect(await screen.findByText('Pausado')).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: 'Compartir por WhatsApp' }));
  expect(open).toHaveBeenCalledWith(
    'https://wa.me/?text=https%3A%2F%2Fbudgenerator.web.app%2Fsolicitar-presupuesto%2Flegacy-token',
  );
});
