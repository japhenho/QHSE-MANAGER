import { ERROR_CODE_TEXTS } from '@qhse/shared';
import { fireEvent, screen } from '@testing-library/react-native';
import { ApiFailure } from '../api/http';
import { en, fr } from '../i18n/messages';
import { renderIn } from '../test/render';
import { LoginScreen } from './LoginScreen';

async function fill() {
  await fireEvent.changeText(screen.getByLabelText(fr.login.server), 'https://qhse.example.test');
  await fireEvent.changeText(screen.getByLabelText(fr.login.organization), 'demo');
  await fireEvent.changeText(screen.getByLabelText(fr.login.email), 'demo.terrain@example.test');
  await fireEvent.changeText(screen.getByLabelText(fr.login.password), 'mot de passe');
}

describe('login screen', () => {
  it('sends what was typed, and refuses an incomplete form without calling the server', async () => {
    const onSubmit = jest.fn(async () => undefined);
    await renderIn(<LoginScreen onSubmit={onSubmit} onLocale={jest.fn()} />);
    await fireEvent.press(screen.getByRole('button', { name: fr.login.submit }));
    expect(screen.getByRole('alert')).toHaveTextContent(fr.login.missing);
    expect(onSubmit).not.toHaveBeenCalled();
    await fill();
    await fireEvent.press(screen.getByRole('button', { name: fr.login.submit }));
    expect(onSubmit).toHaveBeenCalledWith({
      serverAddress: 'https://qhse.example.test',
      organization: 'demo',
      email: 'demo.terrain@example.test',
      password: 'mot de passe',
    });
  });

  it('translates the failure: wrong credentials, no network, a code of the API', async () => {
    const failures = [
      new ApiFailure({ kind: 'http', status: 401, code: 'UNAUTHENTICATED', reason: null }),
      new ApiFailure({ kind: 'network' }),
      new ApiFailure({ kind: 'http', status: 429, code: 'RATE_LIMITED', reason: null }),
      new ApiFailure({
        kind: 'http',
        status: 401,
        code: 'UNAUTHENTICATED',
        reason: 'device_revoked',
      }),
    ];
    const onSubmit = jest.fn(async () => {
      throw failures.shift();
    });
    await renderIn(<LoginScreen onSubmit={onSubmit} onLocale={jest.fn()} />);
    await fill();
    const submit = () => fireEvent.press(screen.getByRole('button', { name: fr.login.submit }));
    await submit();
    expect(screen.getByRole('alert')).toHaveTextContent(fr.login.invalidCredentials);
    await submit();
    expect(screen.getByRole('alert')).toHaveTextContent(fr.failures.network);
    await submit();
    expect(screen.getByRole('alert')).toHaveTextContent(ERROR_CODE_TEXTS.fr.RATE_LIMITED);
    await submit();
    expect(screen.getByRole('alert')).toHaveTextContent(fr.login.invalidCredentials);
  });

  it('speaks English when chosen', async () => {
    const onLocale = jest.fn();
    await renderIn(<LoginScreen onSubmit={jest.fn()} onLocale={onLocale} />, 'en');
    expect(screen.getByRole('header')).toHaveTextContent(en.login.title);
    await fireEvent.press(screen.getByRole('button', { name: en.language.fr }));
    expect(onLocale).toHaveBeenCalledWith('fr');
  });
});
