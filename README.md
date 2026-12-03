# TV Stats (TizenBrew module)

Serves a Samsung TV's CPU, memory and Wi-Fi stats as JSON at `http://<tv>:8099/stats`, for Home Assistant or anything else on the LAN. Written for 2017 Tizen 3.0 TVs (ES5, Node 4.4.3), so it should also run on newer ones.

## Install
1. In TizenBrew, open Module Manager (green button) → **Add GitHub module** → `sandbreak80/tizen-tv-stats`.
2. Open **TV Stats** once. Its service starts and adds itself to TizenBrew's service autolaunch list, so from then on it starts whenever TizenBrew opens.

## Fields
| Field | Source |
|---|---|
| `cpu_percent` | CPU busy % over the last 10 s, from Node `os.cpus()` |
| `tizen_cpu_load_percent` | `tizen.systeminfo` CPU load |
| `load_1m`, `load_5m` | Linux load average |
| `mem_total_mb`, `mem_available_mb`, `mem_free_mb` | `/proc/meminfo` and Node `os` |
| `tizen_mem_available_mb`, `tizen_mem_total_mb` | `tizen.systeminfo` memory |
| `wifi_signal_percent`, `wifi_ssid`, `wifi_status`, `wifi_ip` | `tizen.systeminfo` WIFI_NETWORK |
| `wifi_signal_dbm`, `wifi_link_quality` | `/proc/net/wireless`, if readable |
| `temp_c` | `/sys/class/thermal/thermal_zone0/temp`, if readable |
| `uptime_s`, `model`, `build`, `errors` | system |

A field that the TV doesn't allow is left out, and the reason appears in `errors`.

## Why it edits TizenBrew's config
TizenBrew 2.0.5's Settings → service autolaunch saves a single string, while the service reads a list of module names, so the setting never starts anything. On start, this module turns that setting into a list and adds itself. Other entries are kept.
