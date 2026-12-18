# TV Stats for TizenBrew

A [TizenBrew](https://github.com/reisxd/TizenBrew) module that turns a Samsung Tizen TV into something you can monitor. It runs a small service on the TV that serves CPU, memory, Wi-Fi, network, storage and app stats as JSON, and keeps running in the background while you use Plex, YouTube or any other app.

```
GET http://<tv-ip>:8099/stats
```

It comes with a ready-made Home Assistant package (19 sensors) and dashboard.

Built and tested on a 2017 Samsung UN58MU6100: Tizen 3.0, Node.js 4.4.3, TizenBrew 2.0.5. Newer TVs run newer Node and Tizen, which this code also supports, but they haven't been tested.

## Contents
- [What you get](#what-you-get)
- [Install](#install)
- [Home Assistant](#home-assistant)
- [Stats reference](#stats-reference)
- [How it works](#how-it-works)
- [Updates](#updates)
- [Troubleshooting](#troubleshooting)
- [Security](#security)
- [Development](#development)

## What you get
| Area | Stats |
|---|---|
| CPU | busy % (10 s average), clock speed, load average, core count |
| Memory | available, free, used %, swap, the stats service's own memory |
| Wi-Fi | signal and noise in dBm, signal-to-noise ratio, link quality, network name, IP |
| Network | download and upload in Mbit/s, data received and sent since boot, receive errors and drops |
| Processes | the 5 busiest processes with CPU % and memory, process count |
| Apps | running apps (Tizen app IDs) and how many |
| System | uptime, internal storage free, model, firmware build, Tizen version, screen resolution, connected video sources |

Anything a TV doesn't allow is left out, and `errors` explains why.

There's also an on-TV page: open **TV Stats** in TizenBrew to see the same numbers full screen.

## Install
You need [TizenBrew](https://github.com/reisxd/TizenBrew) installed on the TV (Tizen 3.0 / 2017 or newer).

1. In TizenBrew, open **Module Manager** (the box icon at the top right).
2. Choose **Add GitHub module** and enter `sandbreak80/tizen-tv-stats`.
3. Go back to TizenBrew's home and open **TV Stats** once.

That's all. The service starts, and from then on it starts by itself whenever TizenBrew opens (see [the autolaunch fix](#the-tizenbrew-autolaunch-fix)). To check it, open `http://<tv-ip>:8099/stats` in a browser on the same network.

Give the TV a fixed IP (a DHCP reservation on your router) so Home Assistant can always find it.

## Home Assistant
1. Copy [`examples/home-assistant/tv_stats.yaml`](examples/home-assistant/tv_stats.yaml) into `<config>/packages/`. If you don't use packages yet, add this to `configuration.yaml`:
   ```yaml
   homeassistant:
     packages: !include_dir_named packages
   ```
2. In that file, replace `192.168.1.50` with your TV's IP. To rename the sensors, change `Samsung TV` in the names.
3. Check the configuration, then reload **REST entities** (Developer tools → YAML), or restart Home Assistant.
4. For the dashboard: **Settings → Dashboards → Add dashboard → New dashboard from scratch**, open it, choose **⋮ → Edit → ⋮ → Raw configuration editor**, and paste [`examples/home-assistant/dashboard.json`](examples/home-assistant/dashboard.json). JSON is valid YAML, so it can be pasted as is.

The package polls every 30 seconds. While the TV is off, the sensors show as unavailable.

**Optional, power draw:** if the TV is on a smart plug with energy monitoring, add the plug's power sensor to the dashboard's first section. On the test TV, standby draws 3 W and watching draws about 155 W.

### Starting the service after a cold boot
The service survives the TV's normal standby (the TV suspends to RAM). A **cold boot**, such as after unplugging the TV, stops it until TizenBrew is opened again. Home Assistant can do that automatically: when the TV turns on and the stats are unavailable, open TizenBrew and then go back to the home screen.

```yaml
alias: "TV: start TV Stats after power-on"
mode: single
triggers:
  - trigger: media_player.turned_on
    target:
      entity_id: media_player.your_samsung_tv
conditions:
  - condition: state
    entity_id: sensor.samsung_tv_uptime
    state: ["unavailable", "unknown"]
actions:
  - delay: {seconds: 8}
  - action: media_player.select_source
    target: {entity_id: media_player.your_samsung_tv}
    data: {source: TizenBrewNextGeneration}
  - delay: {seconds: 15}
  - action: homeassistant.update_entity
    target: {entity_id: sensor.samsung_tv_uptime}
  - wait_template: "{{ states('sensor.samsung_tv_uptime') | is_number }}"
    timeout: {seconds: 45}
    continue_on_timeout: true
  - action: remote.send_command
    target: {entity_id: remote.your_samsung_tv}
    data: {command: KEY_HOME}
```

The source name is TizenBrew's app name as Home Assistant's [Samsung Smart TV integration](https://www.home-assistant.io/integrations/samsungtv/) lists it. Check the TV's `source_list` attribute.

## Stats reference
`GET /stats` returns one JSON object. Fields are left out when the TV doesn't provide them.

| Field | Unit | Source |
|---|---|---|
| `cpu_percent` | % | busy time across all cores since the previous sample (10 s), from Node `os.cpus()` |
| `cpu_mhz`, `cpu_cores` | MHz, count | Node `os.cpus()` |
| `load_1m`, `load_5m`, `load_15m` | | Linux load average. On Tizen it stays high (around 11 on the test TV) even when idle, because of waiting tasks, so use `cpu_percent` for how busy the CPU is |
| `tizen_cpu_load_percent` | % | `tizen.systeminfo` CPU property |
| `mem_total_mb`, `mem_free_mb`, `mem_available_mb` | MB | `/proc/meminfo`. `mem_available_mb` is what apps can still get, so watch this one |
| `mem_used_percent` | % | 100 × (1 − available ÷ total) |
| `swap_total_mb`, `swap_used_mb` | MB | `/proc/meminfo`, when the TV has swap |
| `tizen_mem_available_mb`, `tizen_mem_total_mb` | MB | `tizen.systeminfo` |
| `service_rss_mb` | MB | memory of the TizenBrew service process this runs in |
| `wifi_signal_dbm`, `wifi_noise_dbm` | dBm | `/proc/net/wireless`. Above −67 dBm is good for streaming |
| `wifi_snr_db` | dB | signal minus noise. Above 25 dB is good |
| `wifi_link_quality` | | driver's link quality (70 is the maximum on the test TV) |
| `wifi_signal_percent` | % | `tizen.systeminfo` WIFI_NETWORK. Tizen's own scale, which doesn't track dBm well; prefer `wifi_signal_dbm` |
| `wifi_ssid`, `wifi_ip`, `wifi_status`, `network_type` | | `tizen.systeminfo` |
| `net_iface`, `net_rx_mbps`, `net_tx_mbps` | Mbit/s | `/proc/net/dev` byte counters over the last sample |
| `net_rx_total_mb`, `net_tx_total_mb` | MB | since boot |
| `net_rx_errors`, `net_rx_dropped` | count | since boot |
| `top_processes`, `top_process`, `process_count` | | `/proc/<pid>/stat`. CPU % is a share of all cores |
| `running_apps`, `running_app_count` | | `tizen.application.getAppsContext()`, refreshed every 60 s |
| `storage_free_mb`, `storage_total_mb` | MB | `tizen.systeminfo` STORAGE (internal), every 60 s |
| `display_resolution`, `video_sources_connected` | | `tizen.systeminfo` DISPLAY and VIDEOSOURCE, every 60 s |
| `model`, `build`, `tizen_version` | | `tizen.systeminfo` BUILD and platform version |
| `uptime_s` | s | time the TV has been awake since its last cold boot. Standby time doesn't count |
| `cpu_avg_1h_percent`, `cpu_avg_24h_percent`, `load_avg_1h`, `load_avg_24h` | %, | averages of the 10 s samples over the last hour and 24 h |
| `net_rx_avg_1h_mbps`, `net_tx_avg_1h_mbps`, `net_rx_avg_24h_mbps`, `net_tx_avg_24h_mbps` | Mbit/s | bytes moved ÷ time the TV was awake in the window |
| `net_rx_1h_mb`, `net_tx_1h_mb`, `net_rx_24h_mb`, `net_tx_24h_mb` | MB | downloaded and uploaded in the window |
| `awake_1h_min`, `awake_24h_h` | min, h | time the TV was on (not in standby) in the window |
| `history_minutes` | min | minutes of the last 24 h that have data. History is saved to `/home/owner/share/tv-stats-history.json`, so it survives updates and cold boots |
| `power_w`, `power_updated` | W | the last reading sent to `POST /power?watts=` (left out 5 minutes after the last one). The TV has no power sensor of its own |
| `power_avg_1h_w`, `power_avg_24h_w`, `energy_1h_wh`, `energy_24h_wh` | W, Wh | from the pushed readings, over the time the TV was awake |
| `display_brightness_percent`, `display_size_in`, `display_dpi` | %, in, dpi | `tizen.systeminfo` DISPLAY, when the TV answers. Samsung doesn't let apps read picture settings such as backlight level or picture mode |
| `soc_temp_c`, `backlight_percent` | °C, % | `/sys/class/thermal` and `/sys/class/backlight`, when readable (neither is on the UN58MU6100) |
| `version`, `latest_version`, `update_checked`, `started`, `updated` | | this service |
| `tizenbrew_modules`, `tizenbrew_autolaunch_module` | | modules installed in TizenBrew and the one it opens on start, from its config |
| `autostart` | | TizenBrew's service autolaunch list after the [fix](#the-tizenbrew-autolaunch-fix) |
| `errors` | | source name → why it isn't available on this TV |

Example from the test TV during 4K Plex playback (shortened):
```json
{
  "version": "1.1.0",
  "cpu_percent": 8.8,
  "cpu_cores": 4,
  "mem_total_mb": 1295,
  "mem_available_mb": 139,
  "wifi_signal_dbm": -30,
  "wifi_link_quality": 70,
  "wifi_ssid": "MyWiFi",
  "model": "UN58MU6100",
  "tizen_version": "3.0",
  "uptime_s": 987,
  "errors": {}
}
```

## How it works
```mermaid
flowchart LR
  subgraph TV[Samsung TV]
    TBApp[TizenBrew app] -- starts --> TBService[TizenBrew service<br/>Node.js]
    TBService -- runs in a sandbox --> Stats[TV Stats service<br/>port 8099]
    Stats -- reads --> Sources["/proc, Node os,<br/>tizen.systeminfo"]
    Page[TV Stats page] -- polls --> Stats
  end
  CDN[jsDelivr<br/>this GitHub repo] -- service.js --> TBService
  HA[Home Assistant<br/>REST sensors] -- GET /stats every 30 s --> Stats
```

- **TizenBrew modules** are npm or GitHub packages that TizenBrew downloads through jsDelivr. This one is an *app* module: `package.json` names an on-TV page (`app/index.html`) and a **service file** (`service.js`).
- **The service** runs inside TizenBrew's Node.js service process. TizenBrew loads the file with `vm.runInContext`, passing Node's globals, `require`, and the `tizen` device API. The service is a separate process from the TV's apps, so it keeps running when another app is in front and when the TV goes into standby.
- **Sampling:** CPU, memory, Wi-Fi, network and processes are read every 10 s, and storage, apps, display and sources every 60 s. Each source is wrapped on its own, so a blocked one only adds an entry to `errors`.
- **Serving:** a plain Node `http` server on `0.0.0.0:8099` returns the latest sample. Nothing is pushed anywhere and no credentials are stored on the TV.
- **Compatibility:** the code is ES5, because Tizen 3.0 ships Node.js 4.4.3 and the TV page runs on Chromium 47.

### The TizenBrew autolaunch fix
TizenBrew 2.0.5 has a setting, **Settings → Autolaunch for services**, meant to start module services when TizenBrew opens. It doesn't work:
- The UI saves the chosen module as a single string (`"gh/user/repo"`).
- The service reads it as a list and calls `.forEach` on it, which fails on a string.
- It also compares entries with module *names*, which have no `npm/` or `gh/` prefix.

On every start, TV Stats rewrites `autoLaunchServiceList` in `/home/owner/share/tizenbrewConfig.json` into a proper list of names that includes itself, and it keeps any module you had already chosen. That's why one manual launch is enough.

## Updates
TizenBrew only loads a service file when its service starts, and that service keeps running for days through standby. So TV Stats updates itself:
- Two minutes after starting, and then every 6 hours, it reads `package.json` from the newest tagged release on jsDelivr.
- If that version is newer, it downloads that release's `service.js` and checks the version inside it.
- Then it stops, freeing port 8099, and runs the new code in a fresh sandbox. If the new code fails to start, the old version keeps running and the error is reported.

To update right away instead of waiting:
```bash
curl -X POST http://<tv-ip>:8099/update
```

Only this repository's tagged releases are ever loaded. `/update` takes no input.

jsDelivr caches `@latest` for up to 12 hours. Releases are tagged `vX.Y.Z`, and after tagging, purging `https://purge.jsdelivr.net/gh/sandbreak80/tizen-tv-stats@latest/package.json` makes the new version visible at once.

## Setting up a TV from your computer
Typing on a TV with the remote is slow, so once TV Stats runs, the rest can be set from any computer on the same network:

```bash
# Power from a smart plug, since the TV can't measure its own (send it every minute or on change)
curl -X POST "http://<tv-ip>:8099/power?watts=87.5"

# Jellyfin server for a TV with no server on its own network (checked before it's saved)
curl -X POST "http://<tv-ip>:8099/jellyfin/server?url=https://jellyfin.example.com"

# Swap stock TizenTube for tizentube-exit (Back returns to TizenBrew's menu)
curl -X POST "http://<tv-ip>:8099/tizenbrew/modules?add=gh/sandbreak80/tizentube-exit&remove=npm/@foxreis/tizentube"

# Load module changes or new module releases: ends TizenBrew's service, which starts fresh next time TizenBrew opens
curl -X POST http://<tv-ip>:8099/tizenbrew/restart
```

TizenBrew reads its module list and each module's code when its service starts, and its service keeps running through standby. After changing modules or releasing a new module version, call `/tizenbrew/restart` (or unplug the TV for 30 s), then open TizenBrew. The module endpoint only accepts `gh/sandbreak80/*` modules and `npm/@foxreis/tizentube`.

## Troubleshooting
| Symptom | Check |
|---|---|
| `:8099` doesn't answer | Open TizenBrew once. After a cold boot the service only starts with TizenBrew (see the automation above). |
| Some stats are missing | Look at `errors` in `/stats`. The TV's security rules may block some `/proc` files or Tizen properties. |
| Home Assistant sensors are unavailable | Is the TV on? Is the IP in the package still the TV's IP? Look in the HA log for `rest`. |
| Wi-Fi sensors are unavailable | The TV is on a wired connection (`network_type` is `ETHERNET`), so there's no Wi-Fi radio to read. Throughput still works. |
| The TV's IP changed after a restart | A TV with both wired and Wi-Fi uses a different MAC for each, so it can get a new IP. Give both MACs one DHCP reservation (dnsmasq and OPNsense accept a list of MACs for one host). |
| Wi-Fi percent and dBm disagree | Tizen's `signalStrength` uses its own scale. Use `wifi_signal_dbm`. |
| CPU looks low while the load average is high | That's normal on Tizen. Use `cpu_percent`. |
| An old version keeps running | `curl -X POST http://<tv-ip>:8099/update`, or check `latest_version` and `errors.update` in `/stats`. |

## Security
- The service listens on your LAN without authentication. It can change five things, all limited: `POST /update` can only load this repository's newest release, `POST /tizenbrew/restart` only ends TizenBrew's service until TizenBrew is next opened, `POST /tizenbrew/modules` can only add or remove this author's modules and stock TizenTube, `POST /jellyfin/server` only saves an address where a Jellyfin server answers, and `POST /power` only sets the power number shown. Anyone on your LAN can use them, so don't expose port 8099 to the internet.
- The stats include the Wi-Fi network name, the TV's IP and its running apps. Anyone on your LAN can read them.
- The self-update runs code from this repository, the same way TizenBrew itself loads modules.

## Development
```bash
npm install
npm test            # ES5 check + full run in a TizenBrew-style sandbox (rates need Linux /proc)
```
- `test/run.js` runs `service.js` exactly the way TizenBrew 2.0.5's `serviceLauncher.js` does, with a fake `tizen` API. It checks `/stats`, the autolaunch repair, and self-update against a local stand-in for jsDelivr.
- `test/node4.js` is a smoke test for the TV's own runtime, with the same checks plus self-update:
  ```bash
  curl -sSfL https://nodejs.org/dist/v4.4.3/node-v4.4.3-linux-x64.tar.xz | tar xJ
  ./node-v4.4.3-linux-x64/bin/node test/node4.js
  ```
- CI runs both on every push.
- To release: bump `version` in both `package.json` and `service.js`, update `CHANGELOG.md`, tag `vX.Y.Z`, push, then purge jsDelivr.

## License
MIT
