/* TV Stats service for TizenBrew. ES5 only: Tizen 3.0 TVs run Node 4.4.3.
 * GET http://<tv>:8099/stats returns JSON with CPU, memory, Wi-Fi and uptime. */
(function () {
    var http = require('http');
    var os = require('os');
    var fs = require('fs');

    var PORT = 8099;
    var SAMPLE_MS = 10000;
    var CONFIG = '/home/owner/share/tizenbrewConfig.json';
    var SELF = 'tizen-tv-stats';
    var VERSION = '1.0.0';

    var stats = { version: VERSION, started: new Date().toISOString(), errors: {} };
    var lastCpu = null;

    function setErr(key, e) { stats.errors[key] = String(e && (e.message || e.name) || e); }
    function clearErr(key) { delete stats.errors[key]; }
    function round(n, d) { var p = Math.pow(10, d || 0); return Math.round(n * p) / p; }

    // TizenBrew 2.0.5 saves the service autolaunch setting as a string, but reads it as a
    // list of module names. Keep it a list that includes this module, so the service starts
    // whenever TizenBrew opens.
    function ensureAutostart() {
        try {
            if (!fs.existsSync(CONFIG)) return;
            var cfg = JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
            var list = cfg.autoLaunchServiceList;
            var out = [];
            if (typeof list === 'string' && list) list = [list];
            if (!Array.isArray(list)) list = [];
            // Entries are module names: the config's module id without its "npm/" or "gh/" prefix.
            for (var i = 0; i < list.length; i++) {
                var n = String(list[i]).replace(/^(npm|gh)\//, '');
                if (n && out.indexOf(n) < 0) out.push(n);
            }
            var self = null, mods = cfg.modules || [];
            for (var j = 0; j < mods.length; j++) {
                if (String(mods[j]).indexOf(SELF) >= 0) self = String(mods[j]).replace(/^(npm|gh)\//, '');
            }
            if (!self) return;
            if (out.indexOf(self) < 0) out.push(self);
            if (JSON.stringify(out) !== JSON.stringify(cfg.autoLaunchServiceList)) {
                cfg.autoLaunchServiceList = out;
                fs.writeFileSync(CONFIG, JSON.stringify(cfg, null, 4));
            }
            stats.autostart = out;
            clearErr('autostart');
        } catch (e) { setErr('autostart', e); }
    }

    function cpuTimes() {
        var cpus = os.cpus() || [];
        var idle = 0, total = 0;
        for (var i = 0; i < cpus.length; i++) {
            var t = cpus[i].times;
            idle += t.idle;
            total += t.user + t.nice + t.sys + t.idle + t.irq;
        }
        return { idle: idle, total: total, count: cpus.length };
    }

    function readNum(path) {
        try { return parseFloat(fs.readFileSync(path, 'utf8')); } catch (e) { return null; }
    }

    function sampleNode() {
        try {
            var now = cpuTimes();
            if (lastCpu && now.total > lastCpu.total) {
                stats.cpu_percent = round(100 * (1 - (now.idle - lastCpu.idle) / (now.total - lastCpu.total)), 1);
            }
            lastCpu = now;
            stats.cpu_cores = now.count;
            var la = os.loadavg();
            stats.load_1m = round(la[0], 2);
            stats.load_5m = round(la[1], 2);
            stats.uptime_s = Math.round(os.uptime());
            stats.mem_total_mb = round(os.totalmem() / 1048576, 0);
            stats.mem_free_mb = round(os.freemem() / 1048576, 0);
            clearErr('node');
        } catch (e) { setErr('node', e); }

        // /proc/meminfo MemAvailable is a better "free" figure than os.freemem().
        try {
            var mi = fs.readFileSync('/proc/meminfo', 'utf8');
            var m = /MemAvailable:\s+(\d+)/.exec(mi);
            if (m) stats.mem_available_mb = round(parseInt(m[1], 10) / 1024, 0);
            clearErr('meminfo');
        } catch (e) { setErr('meminfo', e); }

        // Signal in dBm, if the kernel exposes it to this process.
        try {
            var lines = fs.readFileSync('/proc/net/wireless', 'utf8').split('\n');
            for (var i = 2; i < lines.length; i++) {
                var f = lines[i].trim().split(/\s+/);
                if (f.length >= 4) {
                    stats.wifi_iface = f[0].replace(':', '');
                    stats.wifi_link_quality = parseFloat(f[2]);
                    stats.wifi_signal_dbm = parseFloat(f[3]);
                    break;
                }
            }
            clearErr('proc_wireless');
        } catch (e) { setErr('proc_wireless', e); }

        var temp = readNum('/sys/class/thermal/thermal_zone0/temp');
        if (temp !== null && !isNaN(temp)) stats.temp_c = round(temp > 1000 ? temp / 1000 : temp, 1);
    }

    function sampleTizen() {
        if (typeof tizen === 'undefined' || !tizen.systeminfo) { setErr('tizen', 'tizen API missing'); return; }
        var si = tizen.systeminfo;
        function prop(name, key, fn) {
            try {
                si.getPropertyValue(name, function (v) { try { fn(v); clearErr(key); } catch (e) { setErr(key, e); } },
                    function (e) { setErr(key, e); });
            } catch (e) { setErr(key, e); }
        }
        prop('CPU', 'tizen_cpu', function (v) { stats.tizen_cpu_load_percent = round(v.load * 100, 1); });
        prop('WIFI_NETWORK', 'tizen_wifi', function (v) {
            stats.wifi_status = v.status;
            stats.wifi_ssid = v.ssid;
            stats.wifi_ip = v.ipAddress;
            stats.wifi_signal_percent = round(v.signalStrength * 100, 0);
        });
        prop('NETWORK', 'tizen_network', function (v) { stats.network_type = v.networkType; });
        prop('BUILD', 'tizen_build', function (v) { stats.model = v.model; stats.build = v.buildVersion; });
        try {
            stats.tizen_mem_available_mb = round(si.getAvailableMemory() / 1048576, 0);
            stats.tizen_mem_total_mb = round(si.getTotalMemory() / 1048576, 0);
            clearErr('tizen_mem');
        } catch (e) { setErr('tizen_mem', e); }
    }

    function sample() {
        stats.updated = new Date().toISOString();
        sampleNode();
        sampleTizen();
    }

    ensureAutostart();
    sample();
    setInterval(sample, SAMPLE_MS);
    setInterval(ensureAutostart, 600000);

    http.createServer(function (req, res) {
        var path = (req.url || '/').split('?')[0];
        if (path === '/stats' || path === '/') {
            res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
            res.end(JSON.stringify(stats));
        } else {
            res.writeHead(404, { 'Content-Type': 'text/plain' });
            res.end('not found');
        }
    }).on('error', function (e) { setErr('http', e); }).listen(PORT, '0.0.0.0');
})();
