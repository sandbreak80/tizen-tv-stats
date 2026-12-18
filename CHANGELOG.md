# Changelog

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
