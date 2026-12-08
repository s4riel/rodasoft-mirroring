import { messageFor } from '../../../core/api-error';
import { mailErrorText } from './integrations-format';

describe('mail error texts (HU-CFG-05)', () => {
  it('translates our own codes to Spanish and keeps the provider message as detail', () => {
    expect(mailErrorText('MAIL_HOST_NOT_ALLOWED')).toContain('dirección privada o local');
    expect(mailErrorText('NO_RESPONSE')).toContain('no respondió');
    expect(mailErrorText('connect ECONNREFUSED 1.2.3.4:25')).toBe('Detalle del servidor: connect ECONNREFUSED 1.2.3.4:25');
    expect(mailErrorText(null)).toBe('');
  });

  it('shows the Spanish message when saving a private host is refused', () => {
    expect(messageFor('MAIL_HOST_NOT_ALLOWED')).toContain('dirección privada o local');
  });
});
