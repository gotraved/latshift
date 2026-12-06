# Latshift

Change your iPhone's location from your computer. Plug the phone in over USB, pick a spot on the
map, and every app on the phone sees that location until you stop it. You can also walk a route or
steer around with a joystick (or WASD).

No jailbreak. It uses the same developer location-simulation service Xcode uses, through
[pymobiledevice3](https://github.com/doronz88/pymobiledevice3).

Tested on an iPhone 15 running iOS 26.5. iOS 17+ goes through the CoreDevice tunnel (no admin
rights needed); older versions use the legacy service.

If you want to do this without a computer, that's [Latshift Cloud](https://latshift.com).

## Setup

You need Python 3.11+ and Node 20+. On Windows, install the Apple Devices app (or iTunes) and open
it once so Apple's USB service is running.

```bash
cd web
npm install
npm run build

cd ../server
python -m venv .venv
.venv/Scripts/activate       # macOS/Linux: source .venv/bin/activate
pip install -e ".[desktop]"
latshift desktop             # or: latshift desktop --browser
```

Then plug in the phone, unlock it, and on the Devices page:

1. Pair (tap Trust on the phone).
2. Turn on Developer Mode, then on the phone: Settings > Privacy & Security > Developer Mode, and restart.
3. Go to the map and pick a location.

Stop puts the real GPS back.

## Development

`latshift dev` runs everything against a fake iPhone at http://localhost:8787. For hot reload, run
`npm run dev` in `web/` at the same time. Tests: `cd server && pytest`.

Layout:

- `server/latshift/drivers` talks to the phone. Each connected device gets its own worker process
  (`latshift/worker.py`), because pymobiledevice3's no-root tunnel only allows one per process.
- `server/latshift/sessions.py` keeps the connection alive and moves the location for routes and the joystick.
- `web/` is the UI (React, Tailwind, MapLibre with OpenFreeMap tiles).

## License

AGPL-3.0, © 2026 Rave Ventures LLC.

Use it for testing your own apps and for privacy, and stick to the terms of whatever apps you
point it at.
