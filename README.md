<img src="assets/icon.svg" width="64" height="64" alt="">

# matter-pc-remote

Control your Windows PC by voice with a Google speaker.
"Hey Google, turn off player" pauses your video.

Free, no cloud service, no routines to type. The PC shows up in Google Home as
a Matter device with one plug per command, and you list the commands in a text
file.

## Status

Hobby project, tested on one PC (Windows 11, MPC-BE, one Google speaker).

- **Works with Google:** pairing, play / pause MPC, next / previous file in
  MPC, volume.
- **Works on the PC, not tried with Google:** fullscreen, key presses,
  starting programs, background mode, reset-pairing.
- **Not tested:** mute, next chapter, `media next / previous`, the default
  name "Player", autostart at a real log-in, Windows 10, MPC-HC.

## Setup

You need Windows, [Node.js](https://nodejs.org) 20 or newer, a Google speaker
on the same network, and the Google Home app.

1. **Download:** Code > Download ZIP, unzip to a folder that stays put, open
   PowerShell in that folder.
2. **Install:** `npm install`
3. **Register (free, once):** on
   [console.home.google.com](https://console.home.google.com/), with the same
   account as your Google Home app, create a project and add a Matter
   integration: Vendor ID **0xFFF1** (Test VID), Product ID **0x8000**.
4. **Start:** `npm start`. A QR code appears. If the firewall asks, allow
   Node.js on private networks.
5. **Pair:** Google Home app > + > Device > Matter-enabled device. Scan the QR
   code and accept the "uncertified device" warning.
6. **Try:** "Hey Google, turn off player".
7. **Run in the background and start with Windows:** Ctrl+C, then
   `npm run autostart-on`.

If PowerShell blocks `npm` ("running scripts is disabled"), type `npm.cmd`
instead.

## Your commands: devices.txt

Created on first start. One line per device:

```
Name         | type   | when turned on    | when turned off
MPC          | switch | play              | pause
Episode up   | button | mpc next-file
Jump ahead   | button | key ctrl+right
Notepad      | button | run notepad
PC sound     | volume
```

- **Types:** `button` (one action, then resets itself), `switch` (on and
  off), `volume` (Windows volume).
- **Actions:** `play`, `pause`, `media next`, `media previous`, `mpc ...`,
  `key ctrl+right`, `run notepad`. Full list in
  [devices.example.txt](devices.example.txt).
- After editing: `npm run stop`, then `npm run background`. New devices show
  up in Google Home on their own.
- Avoid media words in names (next, play, pause, stop, volume, media ...).
  Google takes them as speaker commands and answers "nothing is playing".
  Full list, also for Alexa and Apple: [words-to-avoid.txt](words-to-avoid.txt).

## Commands

| Command | What it does |
|---|---|
| `npm start` | Run in a window (shows the QR code) |
| `npm run background` | Run without a window |
| `npm run stop` / `npm run status` | Stop it / check it |
| `npm run autostart-on` / `autostart-off` | Start at Windows log-in, or stop doing that |
| `npm run reset-pairing` | Forget the pairing; the next `npm start` shows a new QR code |

## Troubleshooting

`logs\homevoicepc.log` lists every command Google sent and what happened.

- **"Nothing is playing":** the device name has a media word. Rename it.
- **Offline / can't be reached:** is it running? `npm run status`
- **Pairing can't find the PC:** same network, program running, firewall
  allows Node.js, registration made with the same Google account.
- **Removed from Google Home, but no QR code:** `npm run reset-pairing`

## Good to know

- Anyone who can talk to your speaker can use these devices, including `run`
  commands.
- Everything stays on your home network. The pairing keys are in
  `%LOCALAPPDATA%\homevoicepc`.
- The PC must be on and logged in.
- Built with [matter.js](https://github.com/project-chip/matter.js).
  License: [MIT](LICENSE).
