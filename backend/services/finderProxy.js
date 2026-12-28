const http = require('node:http');

const routes = new Map([
  ['GET /', true],
  ['GET /status', true],
  ['GET /contacts.csv', true],
  ['POST /auto', true],
  ['POST /run', true]
]);

module.exports = function finderProxy(req, res) {
  const route = req.path || '/';
  if (!routes.has(req.method + ' ' + route)) return res.sendStatus(404);
  const upstream = new URL(process.env.FINDER_URL || 'http://127.0.0.1:15061');
  const publicHost = '127.0.0.1:' + (process.env.FINDER_PUBLIC_PORT || '15061');
  const headers = { host: publicHost };
  if (req.method === 'POST') {
    headers.origin = 'http://' + publicHost;
    if (req.get('X-Auto')) headers['x-auto'] = req.get('X-Auto');
    if (req.get('X-Finder-Query')) headers['x-finder-query'] = req.get('X-Finder-Query');
  }
  const request = http.request({
    hostname: upstream.hostname,
    port: upstream.port,
    path: route,
    method: req.method,
    headers,
    timeout: 15000
  }, response => {
    res.set('X-Frame-Options', 'SAMEORIGIN');
    res.status(response.statusCode);
    for (const name of ['content-type', 'content-disposition', 'cache-control']) {
      if (response.headers[name]) res.set(name, response.headers[name]);
    }
    response.pipe(res);
  });
  request.on('timeout', () => request.destroy());
  request.on('error', () => {
    if (!res.headersSent) res.status(503).send('HR Finder is offline. Check the Finder service.');
    else res.destroy();
  });
  request.end();
};
