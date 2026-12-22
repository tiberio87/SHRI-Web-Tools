'use strict';

// Sostituisce `fetch` con risposte finte: nessun test può uscire dal computer.
// `routes` associa un frammento di URL a una funzione (url, options) → dati JSON.
function fakeNet(t, routes = {}) {
  const real = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, options = {}) => {
    const url = String(input);
    if (url.startsWith('http://127.0.0.1:')) {
      return real(input, options);
    }
    calls.push({ url, options });
    const match = Object.keys(routes).find((fragment) => url.includes(fragment));
    if (!match) {
      return new Response('{}', { status: 404 });
    }
    const result = await routes[match](url, options);
    if (result instanceof Response) {
      return result;
    }
    return new Response(typeof result === 'string' ? result : JSON.stringify(result), { status: 200 });
  };
  t.after(() => {
    globalThis.fetch = real;
  });
  return calls;
}

module.exports = { fakeNet };
