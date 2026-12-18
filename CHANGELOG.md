# Changelog

## 1.5.0 (2026-12-18)
- `POST /tizenbrew/restart` ends TizenBrew's service (after saving history). TizenBrew keeps its module list and each module's code from when its service started, through standby, so module updates used to need the TV unplugged. Now the next time TizenBrew opens, it starts a fresh service with current code, and TV Stats starts with it.

## 1.4.0 (2026-12-18)
- 1 h and 24 h averages, kept per minute and saved to `/home/owner/share/tv-stats-history.json` every 15 minutes and before an update, so they survive updates and cold boots: `cpu_avg_1h_percent`, `cpu_avg_24h_percent`, `load_avg_1h`, `load_avg_24h`, `net_rx_avg_1h_mbps`, `net_tx_avg_1h_mbps`, `net_rx_avg_24h_mbps`, `net_tx_avg_24h_mbps`, `net_rx_1h_mb`, `net_tx_1h_mb`, `net_rx_24h_mb`, `net_tx_24h_mb`, `awake_1h_min`, `awake_24h_h`, `history_minutes`. Averages cover the time the TV was awake; standby doesn't count.
- Power: the TV can't measure its own draw, so `POST /power?watts=` takes a smart plug's reading (for example from Home Assistant). New fields `power_w` (for 5 minutes after a reading), `power_avg_1h_w`, `power_avg_24h_w`, `energy_1h_wh`, `energy_24h_wh`.
- Display and hardware, where the TV allows it: `display_brightness_percent`, `display_size_in`, `display_dpi` (tizen.systeminfo DISPLAY), `soc_temp_c` (hottest readable thermal zone), `backlight_percent` (/sys/class/backlight).
- A tizen.systeminfo property that never answers is now reported in `errors` after 5 s (DISPLAY and VIDEOSOURCE on Tizen 6.0).
- Wi-Fi dBm is fixed on drivers that report dBm + 256 (the 2021 QN65Q60A showed 200 dBm).
- The TV page has 14 tiles, five per row: averages, totals, on time, power, display and chip temperature.

## 1.3.0 (2026-12-18)
- `POST /jellyfin/server?url=https://jf.example.com` saves a Jellyfin address on the TV (in `/home/owner/share/tv-stats-jellyfin.json`), after checking that a Jellyfin server answers there. `/jellyfin` uses it before scanning the local network, for TVs that have no server on their own network. `?url=` with nothing clears it. New field `jellyfin_server_source` (`saved` or `lan`).
- `POST /tizenbrew/modules?add=…&remove=…` edits TizenBrew's module list from the LAN, so a TV can be set up without typing on it. It only accepts this author's modules (`gh/sandbreak80/*`) and stock TizenTube (`npm/@foxreis/tizentube`), and TV Stats can't remove itself. TizenBrew reads the list when its service starts, so restart the TV afterwards.

## 1.2.0 (2026-12-03)
- `GET /jellyfin` finds a Jellyfin server on the TV's own /24 (port 8096) and redirects to its web app. `GET /jellyfin/server` shows what it found.
- Adds the companion module `gh/sandbreak80/tizen-jellyfin-lan` to TizenBrew's module list. That module opens `/jellyfin` and starts Quick Connect on the sign-in page.

## 1.1.1 (2026-12-03)
- New fields: `tizenbrew_modules` (modules installed in TizenBrew) and `tizenbrew_autolaunch_module`.

## 1.1.0 (2026-12-03)
- More stats:
  - network throughput (Mbit/s) and totals
  - Wi-Fi noise and signal-to-noise ratio
  - CPU clock
  - the 5 busiest processes
  - memory used %, swap
  - internal storage
  - running apps
  - screen resolution, connected video sources, Tizen version
  - the service's own memory
- Self-update: checks the newest tagged release every 6 hours and swaps itself in without a TV restart. Also `POST /update`.
- New on-TV page with tiles and a process list.
- Home Assistant example package (19 sensors) and dashboard.
- Tests: a TizenBrew-style sandbox test and a Node 4.4.3 smoke test, both in CI.
- Responses send `Connection: close`, so an update can free the port right away.

## 1.0.0 (2026-12-03)
- First release: CPU, memory, Wi-Fi signal and uptime at `GET :8099/stats`.
- Repairs TizenBrew 2.0.5's broken service autolaunch setting so the service starts with TizenBrew.
