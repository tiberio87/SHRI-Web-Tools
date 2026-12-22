// Carica sessione e impostazioni prima dell'interfaccia, che le legge in modo sincrono.
import { initApi } from './web-api.js';

try {
  await initApi();
  await import('./renderer.js');
} catch (error) {
  if (error.status !== 401) {
    const message = document.createElement('p');
    message.className = 'boot-error';
    message.textContent = `Caricamento non riuscito: ${error.message}`;
    document.body.replaceChildren(message);
    console.error(error);
  }
}
