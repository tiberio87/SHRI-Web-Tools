// Pulsanti "Invia prova" della pagina Notifiche: usano i valori scritti, anche non salvati.
export function initNotificationTools({ getSettings, setHint }) {
  for (const button of document.querySelectorAll('[data-notify-test]')) {
    button.addEventListener('click', async () => {
      const hint = button.parentElement.querySelector('.hint');
      const values = Object.fromEntries(
        [...button.closest('.settings-card').querySelectorAll('[data-setting]')].map(({ dataset }) => [dataset.setting, getSettings()[dataset.setting]])
      );
      button.disabled = true;
      setHint(hint, 'Invio in corso…');
      const result = await window.api.testNotification({ service: button.dataset.notifyTest, values });
      setHint(hint, result?.ok ? 'Inviata: controlla che sia arrivata.' : result?.error || 'Invio non riuscito.');
      button.disabled = false;
    });
  }
}
