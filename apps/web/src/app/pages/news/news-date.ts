/** "22 de diciembre de 2026", in Bolivia's time zone whatever the server's is. */
export const newsDate = (instant: string): string =>
  new Intl.DateTimeFormat('es-BO', {
    timeZone: 'America/La_Paz',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(instant));
