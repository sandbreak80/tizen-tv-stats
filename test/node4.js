// Smoke test on the TV's own Node version (Tizen 3.0 TVs run Node 4.4.3):
//   curl -sSfL https://nodejs.org/dist/v4.4.3/node-v4.4.3-linux-x64.tar.xz | tar xJ
//   ./node-v4.4.3-linux-x64/bin/node test/node4.js
// Runs service.js in a TizenBrew-style sandbox (no tizen API), checks /stats, then self-update.
var vm = require('vm'), fs = require('fs'), http = require('http');
var SOURCE = fs.readFileSync(__dirname + '/../service.js', 'utf8');
var NEXT = '9.9.9';
var cdn = http.createServer(function (req, res) {
  if (req.url === '/repo@latest/package.json') return res.end(JSON.stringify({ version: NEXT }));
  if (req.url === '/repo@' + NEXT + '/service.js') return res.end(SOURCE.replace(/var VERSION = '[^']+'/, "var VERSION = '" + NEXT + "'"));
  res.statusCode = 404; res.end();
});
function req(method, path, cb) {
  var r = http.request({ host: '127.0.0.1', port: 18098, path: path, method: method }, function (res) {
    var b = ''; res.on('data', function (c) { b += c; }); res.on('end', function () { cb(JSON.parse(b)); });
  });
  r.end();
}
function fail(msg) { console.log('node ' + process.version + ': FAILED ' + msg); process.exit(1); }
cdn.listen(0, '127.0.0.1', function () {
  process.env.TV_STATS_PORT = '18098';
  process.env.TV_STATS_CONFIG = '/tmp/none.json';
  process.env.TV_STATS_UPDATE_BASE = 'http://127.0.0.1:' + cdn.address().port + '/repo';
  var sandbox = {};
  Object.getOwnPropertyNames(global).forEach(function (p) { if (p !== 'global' && p !== 'module') sandbox[p] = global[p]; });
  sandbox.require = require; sandbox.module = { exports: {} };
  vm.runInContext(SOURCE, vm.createContext(sandbox));
  setTimeout(function () {
    req('GET', '/stats', function (s) {
      var missing = ['cpu_percent', 'mem_available_mb', 'net_rx_mbps', 'process_count'].filter(function (k) { return typeof s[k] !== 'number'; });
      if (missing.length) fail('missing ' + missing.join(', '));
      console.log('stats ok: ' + Object.keys(s).length + ' fields, cpu ' + s.cpu_percent + ' %, rx ' + s.net_rx_mbps + ' Mbit/s');
      req('POST', '/update', function (u) {
        if (!u.updating) fail('update not started: ' + JSON.stringify(u));
        setTimeout(function () {
          req('GET', '/stats', function (s2) {
            if (s2.version !== NEXT) fail('still on ' + s2.version + ' ' + JSON.stringify(s2.errors));
            console.log('node ' + process.version + ': ok (stats and self-update)');
            process.exit(0);
          });
        }, 1500);
      });
    });
  }, 10500);
});
