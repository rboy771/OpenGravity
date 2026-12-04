const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

async function startFixture({ fixed = false, port = 0 } = {}) {
  const page = fs.readFileSync(path.join(__dirname, 'index.html'));
  const server = http.createServer(async (req, res) => {
    if (req.url === '/' && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(page);
    } else if (req.url === '/preferences' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 1024) { res.writeHead(413).end(); return; }
      }
      let input;
      try { input = JSON.parse(body); } catch { res.writeHead(400).end(); return; }
      // The broken handler reads the old key. The fixed handler accepts the form's key.
      const status = input?.[fixed ? 'digest' : 'weeklyDigest'] === true ? 200 : 422;
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify({ saved: status === 200 }));
    } else res.writeHead(404).end();
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  return { url: 'http://127.0.0.1:' + server.address().port, close: () => new Promise(resolve => server.close(resolve)) };
}
module.exports = { startFixture };
