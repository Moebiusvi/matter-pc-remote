<img src="assets/icon.svg" width="64" height="64" alt="">

# matter-pc-remote

Control your Windows PC by voice with a Google speaker.
"Hey Google, turn off player" pauses your video.

Free, with no extra account or subscription and no routines to make. The PC
shows up in Google Home as a set of smart plugs, one per command, using the
smart-home standard Matter. You choose the commands on a simple settings page.

![The settings page: a list of commands with Try and Edit buttons](assets/settings-page.png)

## Status

Hobby project, tested on one PC (Windows 11, MPC-BE, one Google speaker).

- **Works with Google:** pairing, play / pause MPC, next / previous file in
  MPC, volume, background mode, changing commands on the settings page.
- **Works on the PC, not confirmed with Google:** fullscreen, key presses,
  starting programs, reset-pairing, scanning the QR code from the settings
  page.
- **Not tested:** mute, next chapter, `media next / previous`, the default
  name "Player", autostart at a real log-in, Windows 10, MPC-HC.

## Setup

You need Windows, [Node.js](https://nodejs.org) 22.13 or newer (free, runs this
program), a Google speaker on the same network, and the Google Home app.

1. **Download:** Code > Download ZIP, unzip to a folder that stays put, open
   PowerShell in that folder.
2. **Install:** `npm install`. If PowerShell says "running scripts is
   disabled", type `npm.cmd` instead of `npm`, here and below.
3. **Register (free, once):** Google only accepts home-made devices you have
   registered. On
   [console.home.google.com](https://console.home.google.com/), with the same
   account as your Google Home app, create a project and add a Matter
   integration: Vendor ID **0xFFF1** (the Test VID), Product ID **0x8000**.
4. **Start:** `npm run settings`. A page with a QR code opens in your browser.
   If the firewall asks, allow Node.js on private networks.
5. **Pair:** Google Home app > + > Device > Matter-enabled device. Scan the QR
   code and accept the "uncertified device" warning.
6. **Try:** play something, then say "Hey Google, turn off player".
7. **Start with Windows:** `npm run autostart-on`

## Your commands

`npm run settings` opens a page in your browser where you add, change, try and
delete commands. Changes work right away. Only this PC can open the page.

The commands are saved in `devices.txt`, which you can also edit by hand. One
line per device:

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
- After editing by hand: `npm run stop`, then `npm run background`. New devices
  show up in Google Home on their own.
- Avoid media words in names (next, play, pause, stop, volume, media ...).
  Google takes them as speaker commands and answers "nothing is playing".
  Full list, also for Alexa and Apple: [words-to-avoid.txt](words-to-avoid.txt).

## Commands

| Command | What it does |
|---|---|
| `npm run settings` | Open the settings page (shows the QR code until paired) |
| `npm start` | Run in a window (also shows the QR code) |
| `npm run background` | Run without a window |
| `npm run stop` / `npm run status` | Stop it / check it |
| `npm run autostart-on` / `autostart-off` | Start at Windows log-in, or stop doing that |
| `npm run reset-pairing` | Forget the pairing; the settings page then shows a new QR code |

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
- Google handles your voice as usual, then sends the command to the PC over
  your home network. This program itself uses no cloud service.
- The pairing keys are in `%LOCALAPPDATA%\homevoicepc`. Keep that folder
  private.
- The PC must be on and logged in.
- Built with [matter.js](https://github.com/project-chip/matter.js).
  License: [MIT](LICENSE).
