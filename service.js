/*
 * TV Stats: a TizenBrew service module for Samsung Tizen TVs.
 *
 * Serves the TV's CPU, memory, Wi-Fi, network and app stats as JSON on port 8099:
 *   GET http://<tv-ip>:8099/stats
 *
 * Runs inside TizenBrew's service (Node.js 4.4.3 on Tizen 3.0 TVs), so it is plain ES5.
 * Each source is read on its own; one that the TV blocks is left out and explained in `errors`.
 */
var __tvStatsGlobal = this;

(function (G) {
    'use strict';

    var http = require('http');
    var https = require('https');
    var os = require('os');
    var fs = require('fs');
    var vm = require('vm');

    var VERSION = '1.2.0';
    var REPO = 'sandbreak80/tizen-tv-stats';
    var ENV = (typeof process !== 'undefined' && process.env) || {};   // overrides are for tests only
    var PORT = parseInt(ENV.TV_STATS_PORT, 10) || 8099;
    var SAMPLE_MS = 10000;                  // fast sample: CPU, memory, network, processes
    var SLOW_MS = 60000;                    // slow sample: storage, apps, display, sources
    var UPDATE_CHECK_MS = 6 * 3600 * 1000;  // self-update check
    var CONFIG = ENV.TV_STATS_CONFIG || '/home/owner/share/tizenbrewConfig.json';
    var UPDATE_BASE = ENV.TV_STATS_UPDATE_BASE || ('https://cdn.jsdelivr.net/gh/' + REPO);
    var TOP_N = 5;
    var JELLYFIN_MODULE = 'gh/sandbreak80/tizen-jellyfin-lan';   // companion module, registered below
    var JELLYFIN_PORT = parseInt(ENV.TV_STATS_JELLYFIN_PORT, 10) || 8096;

    var stats = { version: VERSION, started: new Date().toISOString(), errors: {} };
    var timers = [];
    var server = null;
    var sockets = [];
    var updating = false;
    var prev = { cpu: null, net: null, procs: null };

    // ---------- helpers ----------
    function setErr(key, e) { stats.errors[key] = String((e && (e.message || e.name)) || e); }
    function clearErr(key) { delete stats.errors[key]; }
    function round(n, d) { var p = Math.pow(10, d || 0); return Math.round(n * p) / p; }
    function mb(bytes) { return round(bytes / 1048576, 0); }
    function readText(path) { return fs.readFileSync(path, 'utf8'); }
    function safe(key, fn) { try { fn(); clearErr(key); } catch (e) { setErr(key, e); } }

    function cmpVersion(a, b) {
        var x = String(a).replace(/^v/, '').split('.'), y = String(b).replace(/^v/, '').split('.');
        for (var i = 0; i < 3; i++) {
            var d = (parseInt(x[i], 10) || 0) - (parseInt(y[i], 10) || 0);
            if (d) return d > 0 ? 1 : -1;
        }
        return 0;
    }

    function getText(url, cb) {
        var done = false;
        function finish(err, body) { if (!done) { done = true; cb(err, body); } }
        var req = (url.indexOf('https:') === 0 ? https : http).get(url, function (res) {
            if (res.statusCode !== 200) { res.resume(); return finish(new Error('HTTP ' + res.statusCode + ' for ' + url)); }
            var body = '';
            res.setEncoding('utf8');
            res.on('data', function (c) { body += c; });
            res.on('end', function () { finish(null, body); });
        });
        req.on('error', finish);
        req.setTimeout(20000, function () { req.abort(); finish(new Error('timeout for ' + url)); });
    }

    // ---------- TizenBrew service autolaunch fix ----------
    // TizenBrew 2.0.5 saves Settings > service autolaunch as one string, but its service reads
    // a list of module names (the module id without "npm/" or "gh/"), so nothing ever autostarts.
    // Keep the setting a list that includes this module, so it starts whenever TizenBrew opens.
    function ensureAutostart() {
        safe('autostart', function () {
            if (!fs.existsSync(CONFIG)) return;
            var cfg = JSON.parse(readText(CONFIG));
            var list = cfg.autoLaunchServiceList;
            if (typeof list === 'string' && list) list = [list];
            if (!Array.isArray(list)) list = [];
            var out = [];
            for (var i = 0; i < list.length; i++) {
                var n = String(list[i]).replace(/^(npm|gh)\//, '');
                if (n && out.indexOf(n) < 0) out.push(n);
            }
            var mods = cfg.modules || [], changed = false;
            if (mods.indexOf(JELLYFIN_MODULE) < 0) { mods.push(JELLYFIN_MODULE); cfg.modules = mods; changed = true; }
            var self = null;
            for (var j = 0; j < mods.length; j++) {
                if (String(mods[j]).indexOf(REPO) >= 0) self = String(mods[j]).replace(/^(npm|gh)\//, '');
            }
            stats.tizenbrew_modules = mods;
            stats.tizenbrew_autolaunch_module = cfg.autoLaunchModule || null;
            if (self && out.indexOf(self) < 0) out.push(self);
            if (self && JSON.stringify(out) !== JSON.stringify(cfg.autoLaunchServiceList)) {
                cfg.autoLaunchServiceList = out;
                changed = true;
            }
            if (changed) fs.writeFileSync(CONFIG, JSON.stringify(cfg, null, 4));
            stats.autostart = out;
        });
    }

    // ---------- Jellyfin server finder ----------
    // Jellyfin's TV web clients can't send its UDP discovery broadcast, so look for a server the
    // other way: ask every address on the TV's own /24 for Jellyfin's public info page on :8096.
    // GET /jellyfin redirects to the server's web app (the companion TizenBrew module opens it).
    var jf = { url: null, name: null, scanning: false, waiters: [], scanned: null };

    function localSubnets() {
        var out = [], ifs = os.networkInterfaces();
        Object.keys(ifs).forEach(function (n) {
            (ifs[n] || []).forEach(function (a) {
                if (a.family === 'IPv4' && !a.internal && /^(10|172|192)\./.test(a.address)) {
                    var base = a.address.split('.').slice(0, 3).join('.');
                    if (out.indexOf(base) < 0) out.push(base);
                }
            });
        });
        if (!out.length) out = ['192.168.1', '192.168.0'];   // interface list unavailable: try the usual home subnets
        return out;
    }

    function probeJellyfin(host, cb) {
        var done = false;
        function finish(r) { if (!done) { done = true; cb(r); } }
        var req = http.get({ host: host, port: JELLYFIN_PORT, path: '/System/Info/Public' }, function (res) {
            var body = '';
            res.on('data', function (c) { if (body.length < 8192) body += c; });
            res.on('end', function () {
                try {
                    var j = JSON.parse(body);
                    if (j && j.Id && /jellyfin/i.test(j.ProductName || 'Jellyfin')) {
                        return finish({ url: 'http://' + host + ':' + JELLYFIN_PORT, name: j.ServerName || host });
                    }
                } catch (e) { /* not Jellyfin */ }
                finish(null);
            });
        });
        req.on('error', function () { finish(null); });
        req.setTimeout(1500, function () { req.abort(); finish(null); });
    }

    function findJellyfin(cb) {
        jf.waiters.push(cb);
        if (jf.scanning) return;
        jf.scanning = true;
        function reply() {
            jf.scanning = false; jf.scanned = new Date().toISOString();
            stats.jellyfin_server = jf.url; stats.jellyfin_server_name = jf.name;
            var w = jf.waiters; jf.waiters = [];
            for (var i = 0; i < w.length; i++) w[i](jf.url);
        }
        // A known server that still answers wins.
        if (jf.url) {
            return probeJellyfin(jf.url.replace(/^http:\/\//, '').split(':')[0], function (r) {
                if (r) return reply();
                jf.url = null; jf.scanning = false; var w = jf.waiters; jf.waiters = [];
                for (var i = 0; i < w.length; i++) findJellyfin(w[i]);
            });
        }
        var hosts = [];
        localSubnets().forEach(function (b) { for (var i = 1; i < 255; i++) hosts.push(b + '.' + i); });
        var next = 0, active = 0, found = false;
        function pump() {
            if (found) return;
            if (next >= hosts.length && active === 0) return reply();
            while (active < 48 && next < hosts.length) {
                active++;
                probeJellyfin(hosts[next++], function (r) {
                    active--;
                    if (r && !found) { found = true; jf.url = r.url; jf.name = r.name; return reply(); }
                    pump();
                });
            }
        }
        pump();
    }

    function sendJellyfinPage(res) {
        res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store', 'Connection': 'close' });
        res.end('<!DOCTYPE html><html><head><meta http-equiv="refresh" content="5"></head>' +
            '<body style="background:#101010;color:#ddd;font:32px sans-serif;text-align:center;padding-top:20%">' +
            'Looking for a Jellyfin server on this network&hellip;</body></html>');
    }

    // ---------- fast sample (every 10 s) ----------
    function cpuTimes() {
        var cpus = os.cpus() || [], idle = 0, total = 0, mhz = 0;
        for (var i = 0; i < cpus.length; i++) {
            var t = cpus[i].times;
            idle += t.idle;
            total += t.user + t.nice + t.sys + t.idle + t.irq;
            mhz = Math.max(mhz, cpus[i].speed || 0);
        }
        return { idle: idle, total: total, count: cpus.length, mhz: mhz };
    }

    function sampleCpuMem() {
        safe('cpu', function () {
            var now = cpuTimes();
            if (prev.cpu && now.total > prev.cpu.total) {
                stats.cpu_percent = round(100 * (1 - (now.idle - prev.cpu.idle) / (now.total - prev.cpu.total)), 1);
            }
            prev.cpu = now;
            stats.cpu_cores = now.count;
            if (now.mhz) stats.cpu_mhz = now.mhz;
            var la = os.loadavg();
            stats.load_1m = round(la[0], 2);
            stats.load_5m = round(la[1], 2);
            stats.load_15m = round(la[2], 2);
            stats.uptime_s = Math.round(os.uptime());
        });
        safe('meminfo', function () {
            var mi = readText('/proc/meminfo'), m = {}, re = /^(\w+):\s+(\d+)/gm, r;
            while ((r = re.exec(mi))) m[r[1]] = parseInt(r[2], 10) / 1024;
            stats.mem_total_mb = round(m.MemTotal, 0);
            stats.mem_free_mb = round(m.MemFree, 0);
            if (m.MemAvailable !== undefined) stats.mem_available_mb = round(m.MemAvailable, 0);
            stats.mem_used_percent = round(100 * (1 - (m.MemAvailable || m.MemFree) / m.MemTotal), 1);
            if (m.SwapTotal) {
                stats.swap_total_mb = round(m.SwapTotal, 0);
                stats.swap_used_mb = round(m.SwapTotal - m.SwapFree, 0);
            }
        });
        safe('service_mem', function () { stats.service_rss_mb = mb(process.memoryUsage().rss); });
    }

    // Wi-Fi radio: /proc/net/wireless gives link quality, signal and noise in dBm.
    function sampleWireless() {
        safe('proc_wireless', function () {
            var lines = readText('/proc/net/wireless').split('\n');
            for (var i = 2; i < lines.length; i++) {
                var f = lines[i].trim().split(/\s+/);
                if (f.length < 5) continue;
                stats.wifi_iface = f[0].replace(':', '');
                stats.wifi_link_quality = parseFloat(f[2]);
                stats.wifi_signal_dbm = parseFloat(f[3]);
                var noise = parseFloat(f[4]);
                if (noise < 0 && noise > -120) {
                    stats.wifi_noise_dbm = noise;
                    stats.wifi_snr_db = round(stats.wifi_signal_dbm - noise, 0);
                }
                break;
            }
        });
    }

    // Throughput: byte counters from /proc/net/dev, as Mbit/s over the sample interval.
    function sampleNetwork() {
        safe('proc_net_dev', function () {
            var lines = readText('/proc/net/dev').split('\n'), now = { t: Date.now(), ifs: {} };
            for (var i = 2; i < lines.length; i++) {
                var parts = lines[i].split(':');
                if (parts.length < 2) continue;
                var name = parts[0].trim(), f = parts[1].trim().split(/\s+/);
                if (name === 'lo') continue;
                now.ifs[name] = { rx: parseFloat(f[0]), tx: parseFloat(f[8]), rxErr: parseFloat(f[2]), rxDrop: parseFloat(f[3]) };
            }
            var iface = stats.wifi_iface && now.ifs[stats.wifi_iface] ? stats.wifi_iface : null;
            if (!iface) {
                var best = -1;
                for (var k in now.ifs) if (now.ifs.hasOwnProperty(k) && now.ifs[k].rx > best) { best = now.ifs[k].rx; iface = k; }
            }
            if (!iface) return;
            var c = now.ifs[iface];
            stats.net_iface = iface;
            stats.net_rx_total_mb = mb(c.rx);
            stats.net_tx_total_mb = mb(c.tx);
            stats.net_rx_errors = c.rxErr;
            stats.net_rx_dropped = c.rxDrop;
            if (prev.net && prev.net.ifs[iface] && now.t > prev.net.t) {
                var s = (now.t - prev.net.t) / 1000, p = prev.net.ifs[iface];
                if (c.rx >= p.rx) stats.net_rx_mbps = round((c.rx - p.rx) * 8 / 1e6 / s, 2);
                if (c.tx >= p.tx) stats.net_tx_mbps = round((c.tx - p.tx) * 8 / 1e6 / s, 2);
            }
            prev.net = now;
        });
    }

    // Busiest processes: CPU time per process from /proc/<pid>/stat between samples.
    // The TV's security rules may hide other apps' processes; then only visible ones are listed.
    function sampleProcesses() {
        safe('processes', function () {
            var pids = fs.readdirSync('/proc'), now = {}, hz = 100, list = [], count = 0, t = Date.now();
            var cores = prev.cpu ? prev.cpu.count : 1;
            for (var i = 0; i < pids.length; i++) {
                if (!/^\d+$/.test(pids[i])) continue;
                var st;
                try { st = readText('/proc/' + pids[i] + '/stat'); } catch (e) { continue; }
                count++;
                var close = st.lastIndexOf(')');
                var name = st.substring(st.indexOf('(') + 1, close);
                var f = st.substring(close + 2).split(' ');
                var ticks = parseInt(f[11], 10) + parseInt(f[12], 10);   // utime + stime
                now[pids[i]] = ticks;
                if (prev.procs && prev.procs.ticks[pids[i]] !== undefined) {
                    var secs = (t - prev.procs.t) / 1000;
                    var pct = 100 * (ticks - prev.procs.ticks[pids[i]]) / hz / secs / cores;
                    if (pct >= 0.1) list.push({ name: name, cpu_percent: round(pct, 1), rss_mb: round(parseInt(f[21], 10) * 4096 / 1048576, 0) });
                }
            }
            prev.procs = { t: t, ticks: now };
            stats.process_count = count;
            list.sort(function (a, b) { return b.cpu_percent - a.cpu_percent; });
            stats.top_processes = list.slice(0, TOP_N);
            stats.top_process = list.length ? list[0].name : null;
        });
    }

    function prop(si, name, key, fn) {
        try {
            si.getPropertyValue(name, function (v) { safe(key, function () { fn(v); }); }, function (e) { setErr(key, e); });
        } catch (e) { setErr(key, e); }
    }

    function sampleTizenFast() {
        if (typeof tizen === 'undefined' || !tizen.systeminfo) { setErr('tizen', 'tizen API missing'); return; }
        var si = tizen.systeminfo;
        prop(si, 'CPU', 'tizen_cpu', function (v) { stats.tizen_cpu_load_percent = round(v.load * 100, 1); });
        prop(si, 'WIFI_NETWORK', 'tizen_wifi', function (v) {
            stats.wifi_status = v.status;
            stats.wifi_ssid = v.ssid;
            stats.wifi_ip = v.ipAddress;
            stats.wifi_signal_percent = round(v.signalStrength * 100, 0);
        });
        prop(si, 'NETWORK', 'tizen_network', function (v) { stats.network_type = v.networkType; });
        safe('tizen_mem', function () {
            stats.tizen_mem_available_mb = mb(si.getAvailableMemory());
            stats.tizen_mem_total_mb = mb(si.getTotalMemory());
        });
    }

    // ---------- slow sample (every 60 s) ----------
    function sampleTizenSlow() {
        if (typeof tizen === 'undefined' || !tizen.systeminfo) return;
        var si = tizen.systeminfo;
        prop(si, 'BUILD', 'tizen_build', function (v) { stats.model = v.model; stats.build = v.buildVersion; });
        safe('tizen_platform', function () {
            stats.tizen_version = si.getCapability('http://tizen.org/feature/platform.version');
        });
        prop(si, 'STORAGE', 'tizen_storage', function (v) {
            var units = v.units || [];
            for (var i = 0; i < units.length; i++) {
                if (units[i].type === 'INTERNAL') {
                    stats.storage_total_mb = mb(units[i].capacity);
                    stats.storage_free_mb = mb(units[i].availableCapacity);
                }
            }
        });
        prop(si, 'DISPLAY', 'tizen_display', function (v) {
            stats.display_resolution = v.resolutionWidth + 'x' + v.resolutionHeight;
        });
        prop(si, 'VIDEOSOURCE', 'tizen_videosource', function (v) {
            var conn = [], all = v.connected || [];
            for (var i = 0; i < all.length; i++) conn.push(all[i].type + (all[i].number ? all[i].number : ''));
            stats.video_sources_connected = conn;
        });
        safe('tizen_apps', function () {
            if (!tizen.application || !tizen.application.getAppsContext) return;
            tizen.application.getAppsContext(function (ctxs) {
                var ids = [];
                for (var i = 0; i < ctxs.length; i++) ids.push(ctxs[i].appId);
                stats.running_apps = ids;
                stats.running_app_count = ids.length;
            }, function (e) { setErr('tizen_apps', e); });
        });
    }

    function sampleFast() {
        stats.updated = new Date().toISOString();
        sampleCpuMem();
        sampleWireless();
        sampleNetwork();
        sampleProcesses();
        sampleTizenFast();
    }

    // ---------- self-update ----------
    // TizenBrew loads this file once, when its service starts, and that service keeps running
    // through TV standby. So new releases are picked up here: check the newest tagged release on
    // jsDelivr, and if it's newer, stop this copy and run the new one in a fresh context.
    function checkForUpdate(cb) {
        cb = typeof cb === 'function' ? cb : function () {};
        if (updating) return cb(null, false);
        updating = true;
        function done(err, updated) { updating = false; cb(err, updated); }
        getText(UPDATE_BASE + '@latest/package.json', function (err, body) {
            if (err) { setErr('update', err); return done(err); }
            var latest;
            try { latest = JSON.parse(body).version; } catch (e) { setErr('update', e); return done(e); }
            stats.latest_version = latest;
            stats.update_checked = new Date().toISOString();
            clearErr('update');
            if (cmpVersion(latest, VERSION) <= 0) return done(null, false);
            getText(UPDATE_BASE + '@' + latest + '/service.js', function (err2, code) {
                if (err2) { setErr('update', err2); return done(err2); }
                if (code.indexOf("var VERSION = '" + latest + "'") < 0) {
                    setErr('update', 'downloaded service.js is not version ' + latest);
                    return done(new Error('version mismatch'));
                }
                done(null, true);
                stop(function () {
                    var sandbox = {}, names = Object.getOwnPropertyNames(G);
                    for (var i = 0; i < names.length; i++) {
                        if (names[i] !== '__tvStatsGlobal') sandbox[names[i]] = G[names[i]];
                    }
                    // Node 4 doesn't list Node's globals on a vm context, so pass them explicitly.
                    sandbox.setTimeout = setTimeout; sandbox.clearTimeout = clearTimeout;
                    sandbox.setInterval = setInterval; sandbox.clearInterval = clearInterval;
                    sandbox.setImmediate = setImmediate; sandbox.clearImmediate = clearImmediate;
                    sandbox.process = process; sandbox.Buffer = Buffer; sandbox.console = console;
                    sandbox.require = require;
                    sandbox.tizen = typeof tizen !== 'undefined' ? tizen : G.tizen;
                    sandbox.module = { exports: {} };
                    try {
                        vm.runInContext(code, vm.createContext(sandbox));
                    } catch (e) {
                        start();   // the new version failed to start: keep this one running
                        setErr('update', 'version ' + latest + ' failed to start: ' + (e && e.message));
                    }
                });
            });
        });
    }

    // ---------- HTTP ----------
    function send(res, code, obj) {
        res.writeHead(code, {
            'Content-Type': 'application/json',
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'no-store',
            'Connection': 'close'
        });
        res.end(JSON.stringify(obj));
    }

    function handle(req, res) {
        var path = (req.url || '/').split('?')[0];
        if (path === '/stats' || path === '/') return send(res, 200, stats);
        if (path === '/jellyfin') {
            return findJellyfin(function (url) {
                if (!url) return sendJellyfinPage(res);
                res.writeHead(302, { 'Location': url + '/web/index.html', 'Cache-Control': 'no-store', 'Connection': 'close' });
                res.end();
            });
        }
        if (path === '/jellyfin/server') {
            return findJellyfin(function (url) { send(res, 200, { url: url, name: jf.name, scanned: jf.scanned }); });
        }
        if (path === '/update' && req.method === 'POST') {
            // Only ever runs this repo's newest tagged release; nothing can be sent in.
            return checkForUpdate(function (err, updated) {
                send(res, err ? 502 : 200, {
                    running: VERSION,
                    latest: stats.latest_version || null,
                    updating: !!updated,
                    error: err ? String(err.message || err) : null
                });
            });
        }
        send(res, 404, { error: 'not found', endpoints: ['GET /stats', 'GET /jellyfin', 'GET /jellyfin/server', 'POST /update'] });
    }

    function start() {
        ensureAutostart();
        findJellyfin(function () {});
        sampleFast();
        sampleTizenSlow();
        timers.push(setInterval(sampleFast, SAMPLE_MS));
        timers.push(setInterval(sampleTizenSlow, SLOW_MS));
        timers.push(setInterval(ensureAutostart, 600000));
        timers.push(setInterval(checkForUpdate, UPDATE_CHECK_MS));
        timers.push(setTimeout(checkForUpdate, 120000));
        server = http.createServer(handle);
        server.on('connection', function (sock) {
            sockets.push(sock);
            sock.on('close', function () { var i = sockets.indexOf(sock); if (i >= 0) sockets.splice(i, 1); });
        });
        server.on('error', function (e) { setErr('http', e); });
        server.listen(PORT, '0.0.0.0');
    }

    // Stops sampling and frees the port, so a new version can take over.
    function stop(cb) {
        for (var i = 0; i < timers.length; i++) { clearInterval(timers[i]); clearTimeout(timers[i]); }
        timers = [];
        if (!server) return cb();
        var s = server;
        server = null;
        s.close(function () { cb(); });
        // Let in-flight responses flush, then drop any connection still open.
        setTimeout(function () { for (var j = 0; j < sockets.length; j++) sockets[j].destroy(); sockets = []; }, 500);
    }

    start();
})(__tvStatsGlobal);
