/** What the cashier is told when the browser refuses to open the ticket's tab. */
export const POPUP_BLOCKED_MESSAGE = 'El navegador bloqueó la ventana. Permite las ventanas emergentes de este sitio e inténtalo de nuevo.';

/**
 * Opens a tab from a click. It does not pass the `noopener` feature: with it `window.open` always answers `null`, so a tab that
 * the browser blocked looked exactly like one that opened and the button seemed to do nothing. The tab is cut off from this one
 * afterwards (`opener = null`, the same isolation). Returns the tab, or `null` when the browser blocked it.
 */
export function openTab(url = ''): Window | null {
  const tab = window.open(url, '_blank');
  if (tab) tab.opener = null;
  return tab;
}
