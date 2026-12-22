'use strict';

const { createApp } = require('./app');
const { loadConfig } = require('./config');

let config;
try {
  config = loadConfig();
} catch (error) {
  console.error(`Avvio non riuscito: ${error.message}`);
  process.exit(1);
}

const app = createApp(config);
const server = app.listen(config.port, config.host, (error) => {
  if (error) {
    console.error(`Avvio non riuscito: ${error.message}`);
    process.exit(1);
  }
  console.log(`SHRI-Web-Tools in ascolto sulla porta ${server.address().port}`);
  console.log(`Cartelle disponibili: ${config.roots.join(', ')}`);
});

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, async () => {
    server.close();
    await app.locals.shutdown();
    process.exit(0);
  });
}
