'use strict';

// Eventi server -> browser (Server-Sent Events), al posto di webContents.send.
const HEARTBEAT_MS = 25000;

function createEvents() {
  const clients = new Set();
  const connections = new Set();

  function handler(getSnapshot) {
    return (req, res) => {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-store',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no'
      });
      res.flushHeaders();
      const write = (name, data) => res.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
      const close = () => res.end();
      connections.add(close);
      const heartbeat = setInterval(() => {
        if (req.session.expires <= Date.now()) {
          close();
        } else {
          res.write(': ping\n\n');
        }
      }, HEARTBEAT_MS);
      clients.add(write);
      req.session.onClose.add(close);
      res.on('close', () => {
        clearInterval(heartbeat);
        clients.delete(write);
        connections.delete(close);
        req.session.onClose.delete(close);
      });
      // Chi si ricollega ritrova subito il lavoro in corso.
      for (const [name, data] of Object.entries(getSnapshot())) {
        if (data) {
          write(name, data);
        }
      }
    };
  }

  function send(name, data) {
    for (const write of clients) {
      write(name, data);
    }
  }

  function closeAll() {
    connections.forEach((close) => close());
  }

  return { handler, send, closeAll };
}

module.exports = { createEvents };
