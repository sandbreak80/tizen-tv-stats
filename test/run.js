// Runs service.js the way TizenBrew 2.0.5 does (utils/serviceLauncher.js): copy Node's globals into
// a sandbox, add require/tizen/module, and vm.runInContext. Then checks the HTTP output, the
// autolaunch repair, and self-update. Usage: node test/run.js
'use strict';
const vm = require('vm');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const assert = require('assert');
const acorn = require('acorn');

const ROOT = path.join(__dirname, '..');
const SOURCE = fs.readFileSync(path.join(ROOT, 'service.js'), 'utf8');
const PORT = 18099;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-stats-'));
const CONFIG = path.join(tmp, 'tizenbrewConfig.json');

function log(msg) { console.log('ok - ' + msg); }

// 1. ES5 only: Tizen 3.0 TVs run Node 4.4.3, and the TV page runs on Chromium 47.
acorn.parse(SOURCE, { ecmaVersion: 5 });
const page = fs.readFileSync(path.join(ROOT, 'app/index.html'), 'utf8');
acorn.parse(page.split('<script>')[1].split('</script>')[0], { ecmaVersion: 5 });
log('service.js and the TV page parse as ES5');

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
assert.ok(SOURCE.indexOf("var VERSION = '" + pkg.version + "'") >= 0, 'VERSION in service.js must match package.json');
assert.strictEqual(pkg.packageType, 'app');
assert.ok(fs.existsSync(path.join(ROOT, pkg.appPath)), 'appPath exists');
assert.ok(fs.existsSync(path.join(ROOT, pkg.serviceFile)), 'serviceFile exists');
log('package.json matches TizenBrew module format and service version ' + pkg.version);

// 2. A config as TizenBrew 2.0.5 leaves it after Settings > service autolaunch (a string).
fs.writeFileSync(CONFIG, JSON.stringify({
  modules: ['npm/@foxreis/tizentube', 'gh/sandbreak80/tizen-tv-stats'],
  autoLaunchServiceList: 'npm/@foxreis/tizentube',
  autoLaunchModule: ''
}));

// 3. Fake tizen API with the shapes Samsung documents.
const tizen = {
  systeminfo: {
    getPropertyValue(name, ok, err) {
      const v = {
        CPU: { load: 0.25 },
        WIFI_NETWORK: { status: 'ON', ssid: 'TestNet', ipAddress: '10.0.0.5', signalStrength: 0.8 },
        NETWORK: { networkType: 'WIFI' },
        BUILD: { model: 'UN58MU6100', buildVersion: 'TEST-BUILD' },
        STORAGE: { units: [{ type: 'INTERNAL', capacity: 4e9, availableCapacity: 1e9 }] },
        DISPLAY: { resolutionWidth: 1920, resolutionHeight: 1080, brightness: 0.8, physicalWidth: 1439, physicalHeight: 809 },
        VIDEOSOURCE: { connected: [{ type: 'HDMI', number: 1 }] }
      }[name];
      setTimeout(() => (v ? ok(v) : err({ name: 'NotSupportedError', message: name + ' not supported' })), 1);
    },
    getAvailableMemory() { return 300 * 1048576; },
    getTotalMemory() { return 1295 * 1048576; },
    getCapability() { return '3.0'; }
  },
  application: { getAppsContext(ok) { setTimeout(() => ok([{ appId: 'a.one' }, { appId: 'b.two' }]), 1); } }
};

// 4. A local stand-in for jsDelivr that offers a newer release.
const NEXT = '9.9.9';
const nextSource = SOURCE.replace(/var VERSION = '[^']+'/, "var VERSION = '" + NEXT + "'");
const cdn = http.createServer((req, res) => {
  if (req.url === '/repo@latest/package.json') return res.end(JSON.stringify({ version: NEXT }));
  if (req.url === '/repo@' + NEXT + '/service.js') return res.end(nextSource);
  res.statusCode = 404; res.end();
});

process.env.TV_STATS_PORT = String(PORT);
process.env.TV_STATS_CONFIG = CONFIG;
process.env.TV_STATS_JELLYFIN_SAVED = path.join(tmp, 'tv-stats-jellyfin.json');
process.env.TV_STATS_HISTORY = path.join(tmp, 'tv-stats-history.json');

// 5. A stand-in Jellyfin server (its public info page is all TV Stats reads).
const jfServer = http.createServer((req, res) => {
  if (req.url === '/System/Info/Public') return res.end(JSON.stringify({ Id: 'abc', ServerName: 'test-jf', ProductName: 'Jellyfin Server' }));
  res.statusCode = 404; res.end();
});

function get(p, method) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, path: p, method: method || 'GET' }, (res) => {
      let b = ''; res.on('data', (c) => (b += c)); res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(b) }));
    });
    req.on('error', reject); req.end();
  });
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function raw(p) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: PORT, path: p }, (res) => { res.resume(); resolve({ status: res.statusCode, location: res.headers.location }); }).on('error', reject);
  });
}

cdn.listen(0, '127.0.0.1', async () => {
  process.env.TV_STATS_UPDATE_BASE = 'http://127.0.0.1:' + cdn.address().port + '/repo';
  try {
    // Same sandbox recipe as TizenBrew's serviceLauncher.js.
    const sandbox = {};
    Object.getOwnPropertyNames(global).forEach((p) => {
      if (['services', 'module', 'global', 'inDebug', 'currentClient', 'currentModule'].indexOf(p) >= 0) return;
      sandbox[p] = global[p];
    });
    sandbox.require = require;
    sandbox.tizen = tizen;
    sandbox.module = { exports: {} };
    vm.runInContext(SOURCE, vm.createContext(sandbox));

    await wait(1000);
    let r = await get('/power?watts=87.5', 'POST');
    assert.strictEqual(r.status, 200);
    assert.strictEqual((await get('/power?watts=abc', 'POST')).status, 400);
    assert.strictEqual((await get('/power?watts=-3', 'POST')).status, 400);
    await wait(9500);   // one full fast-sample interval, so rates are computed
    r = await get('/stats');
    const s = r.body;
    assert.strictEqual(r.status, 200);
    assert.strictEqual(s.version, pkg.version);
    for (const k of ['cpu_percent', 'cpu_cores', 'load_1m', 'uptime_s', 'service_rss_mb',
                     'tizen_cpu_load_percent', 'tizen_mem_available_mb', 'wifi_signal_percent']) {
      assert.strictEqual(typeof s[k], 'number', k + ' is a number');
    }
    assert.strictEqual(s.wifi_ssid, 'TestNet');
    assert.strictEqual(s.storage_free_mb, 954);
    assert.deepStrictEqual(s.video_sources_connected, ['HDMI1']);
    assert.strictEqual(s.running_app_count, 2);
    assert.strictEqual(s.display_resolution, '1920x1080');
    assert.strictEqual(s.display_brightness_percent, 80);
    assert.strictEqual(s.display_size_in, 65);
    for (const k of ['cpu_avg_1h_percent', 'cpu_avg_24h_percent', 'load_avg_1h', 'load_avg_24h', 'net_rx_24h_mb', 'net_tx_24h_mb',
                     'net_rx_1h_mb', 'awake_1h_min', 'awake_24h_h', 'history_minutes']) {
      assert.strictEqual(typeof s[k], 'number', k + ' is a number');
    }
    assert.ok(s.awake_24h_h >= 0 && s.awake_24h_h < 0.01, 'awake time counts only sample gaps');
    assert.strictEqual(s.power_w, 87.5);
    assert.strictEqual(s.power_avg_1h_w, 87.5);
    assert.strictEqual(s.power_avg_24h_w, 87.5);
    assert.strictEqual(typeof s.energy_24h_wh, 'number');
    log('1 h and 24 h averages, totals, pushed power and display details are reported');
    if (process.platform === 'linux') {
      for (const k of ['mem_available_mb', 'net_rx_mbps', 'process_count']) assert.strictEqual(typeof s[k], 'number', k + ' is a number on Linux');
    }
    log('GET /stats returns ' + Object.keys(s).length + ' fields; errors: ' + JSON.stringify(Object.keys(s.errors)));

    const cfg = JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
    assert.deepStrictEqual(cfg.autoLaunchServiceList, ['@foxreis/tizentube', 'sandbreak80/tizen-tv-stats']);
    assert.deepStrictEqual(s.tizenbrew_modules, ['npm/@foxreis/tizentube', 'gh/sandbreak80/tizen-tv-stats', 'gh/sandbreak80/tizen-jellyfin-lan']);
    assert.deepStrictEqual(cfg.modules, s.tizenbrew_modules);
    log('service autolaunch setting repaired into a list, keeping the existing entry');

    // Saved Jellyfin address (for a TV with no server on its own network).
    await new Promise((ok) => jfServer.listen(0, '127.0.0.1', ok));
    const jfUrl = 'http://127.0.0.1:' + jfServer.address().port;
    r = await get('/jellyfin/server?url=' + encodeURIComponent(jfUrl + '/'), 'POST');
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual(r.body.saved, jfUrl);
    assert.strictEqual(r.body.name, 'test-jf');
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(process.env.TV_STATS_JELLYFIN_SAVED, 'utf8')), { url: jfUrl });
    r = await raw('/jellyfin');
    assert.strictEqual(r.status, 302);
    assert.strictEqual(r.location, jfUrl + '/web/index.html');
    r = await get('/stats');
    assert.strictEqual(r.body.jellyfin_server_source, 'saved');
    r = await get('/jellyfin/server?url=' + encodeURIComponent('ftp://x'), 'POST');
    assert.strictEqual(r.status, 400);
    r = await get('/jellyfin/server?url=' + encodeURIComponent('http://127.0.0.1:1'), 'POST');
    assert.strictEqual(r.status, 422);
    log('POST /jellyfin/server saves a checked address, and /jellyfin redirects to it');

    // Module list edits, limited to this author's modules and stock TizenTube.
    r = await get('/tizenbrew/modules?add=gh/sandbreak80/tizentube-exit&remove=npm/@foxreis/tizentube', 'POST');
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    const cfg2 = JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
    assert.deepStrictEqual(cfg2.modules, ['gh/sandbreak80/tizen-tv-stats', 'gh/sandbreak80/tizen-jellyfin-lan', 'gh/sandbreak80/tizentube-exit']);
    assert.deepStrictEqual(cfg2.autoLaunchServiceList, ['sandbreak80/tizen-tv-stats']);
    r = await get('/tizenbrew/modules?add=gh/someone/else', 'POST');
    assert.strictEqual(r.status, 400);
    r = await get('/tizenbrew/modules?remove=gh/sandbreak80/tizen-tv-stats', 'POST');
    assert.strictEqual(r.status, 400);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(CONFIG, 'utf8')).modules, cfg2.modules);
    log('POST /tizenbrew/modules swaps TizenTube for tizentube-exit and refuses other modules');

    r = await get('/nope');
    assert.strictEqual(r.status, 404);
    log('unknown paths return 404');

    r = await get('/update', 'POST');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.updating, true);
    await wait(1500);
    r = await get('/stats');
    assert.strictEqual(r.body.version, NEXT);
    const saved = JSON.parse(fs.readFileSync(process.env.TV_STATS_HISTORY, 'utf8'));
    assert.strictEqual(saved.v, 1);
    assert.ok(saved.b.length >= 1 && saved.b[0].length === 9, 'history saved before the update');
    assert.ok(r.body.history_minutes >= 1, 'the new version loaded the saved history');
    log('POST /update replaced ' + pkg.version + ' with ' + NEXT + ' on the same port');

    r = await get('/update', 'POST');
    assert.strictEqual(r.body.updating, false);
    log('no update when already on the newest release');

    let exits = 0;
    const realExit = process.exit;
    tizen.application.getCurrentApplication = () => ({ exit() { exits += 1; } });
    process.exit = () => { exits += 10; };
    r = await get('/tizenbrew/restart', 'POST');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.restarting, true);
    await wait(2500);
    process.exit = realExit;
    assert.strictEqual(exits, 11, 'asked Tizen to end the service, then process.exit as a fallback');
    let closed = false;
    try { await get('/stats'); } catch (e) { closed = true; }
    assert.ok(closed, 'port 8099 closed');
    log('POST /tizenbrew/restart saves history, frees the port and ends the service');

    console.log('all tests passed');
    process.exit(0);
  } catch (e) {
    console.error('FAILED:', e && e.stack || e);
    process.exit(1);
  }
});
