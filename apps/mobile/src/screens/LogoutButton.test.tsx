import { fireEvent, screen } from '@testing-library/react-native';
import { fr } from '../i18n/messages';
import { renderIn } from '../test/render';
import { LogoutButton } from './LogoutButton';

describe('signing out', () => {
  it('with entries still on the device, warns with their count and leaves only when confirmed', async () => {
    const onLogout = jest.fn(async () => undefined);
    await renderIn(<LogoutButton pendingCount={async () => 3} onLogout={onLogout} />);
    await fireEvent.press(screen.getByRole('button', { name: fr.home.logout }));
    expect(screen.getByRole('alert')).toHaveTextContent(
      /^3 saisie\(s\) ne sont pas encore envoyées/,
    );
    expect(onLogout).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: fr.logout.cancel }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(onLogout).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByRole('button', { name: fr.home.logout }));
    await fireEvent.press(screen.getByRole('button', { name: fr.logout.confirm }));
    expect(onLogout).toHaveBeenCalledTimes(1);
  });

  it('with nothing pending, leaves at once', async () => {
    const onLogout = jest.fn(async () => undefined);
    await renderIn(<LogoutButton pendingCount={async () => 0} onLogout={onLogout} />);
    await fireEvent.press(screen.getByRole('button', { name: fr.home.logout }));
    expect(onLogout).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
