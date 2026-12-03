# Changelog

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
