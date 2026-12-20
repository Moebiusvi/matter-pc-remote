<img src="assets/icon.svg" width="64" height="64" alt="">

# matter-pc-remote

Control your Windows PC by voice with a Google speaker. Say **"Hey Google,
turn off player"** and the video or music on your PC pauses.

- **Free.** No paid service, no paid software, no subscription. Nothing on your
  PC is opened to the internet.
- **No routines to type.** You list your commands in one text file
  (`devices.txt`). Each line becomes a device in Google Home.
- **Not only media.** Pause / play, next / previous, MPC commands, key presses
  for any program, starting programs, and the Windows volume.

**How it works, in two sentences.** The PC pretends to be a smart-home hub with
a few smart plugs, using **Matter** (a free smart-home standard that Google
Home speaks). When you say "turn on *plug name*", the Google speaker sends that
command over your home network to the PC, and the PC does what the plug is set
up for. (More in [How it works](#how-it-works).)

> **Status:** a hobby project, built for and tested on **one** PC (Windows 11,
> Node.js 22, MPC-BE 1.9.3, one Google speaker). Read "What works" and
> [Known limits](#known-limits) before you rely on it.

## What works / what doesn't

"With Google" = said out loud to a real Google speaker. "Test controller" = a
stand-in for Google made with the same Matter library, used for automatic
tests. "Directly" = the PC part run by hand, without Google.

| Thing | Status |
|---|---|
| Pairing with Google Home | **Works** with Google |
| Pause / play MPC (`play` / `pause` actions, device "MPC") | **Works** with Google |
| MPC next / previous file (`mpc next-file` / `previous-file`) | **Works** with Google |
| Volume (`volume` type): "set PC sound to 50 percent" | **Works** with Google |
| Mute / unmute ("turn off / on PC sound") | **Not tested** (only checked that the command reaches the PC, with the test controller) |
| MPC fullscreen on / off | **Works** directly. Through Google: the command arrived before a bug fix; **not tested** with Google after the fix |
| MPC next chapter (`mpc next-chapter`, device "Intro") | **Not tested** on a real MPC or with Google (only checked that the command reaches the PC, with the test controller) |
| Google picks up added or renamed devices without pairing again | **Works** with Google |
| Pause / play other apps (Spotify, browsers: apps that show in the Windows media pop-up) | Pause **worked** with Google in an early version (which app was not recorded). Play **not tested** |
| `media next` / `media previous` | **Not tested** on a real app |
| `key ...` (press keys) | **Works** directly (a key recorder saw the keys arrive) and with the test controller. **Not tested** with Google |
| `run ...` (start a program) | **Works** with the test controller (a test command ran). A program with a window (Notepad) showed its window. **Not tested** with Google |
| A mistake in `devices.txt` | **Works**: the program stops and names the line and the problem |
| Only one copy runs at a time; clean stop | **Works** |
| Running in the background with no window | **Works** (0 visible windows; a crash is restarted after 15 seconds) |
| Autostart entry on / off | **Works** (entry written and removed) |
| `npm run reset-pairing` | **Works** with test data and the test controller: "no" or no answer changes nothing; "yes" stops it, moves the folder, and the next start pairs with a new code. Typing the answer by hand in a real window: **not tested** (tested with the answer sent by a script) |
| Actually starting by itself when you log in to Windows | **Not tested** |
| Windows 10 | **Not tested**. I expect it to work (nothing it uses is Windows 11-only), but I am not sure |
| MPC-HC (instead of MPC-BE) | **Not tested** (same command numbers in both, checked in their source code) |
| Google speakers other than the one used here | **Not tested** |

## What you need

- A Windows PC (tested on Windows 11). It must be on and logged in when you
  talk to it.
- A Google speaker or display that works as a Matter hub (most Google Home /
  Nest speakers and displays do; tested with one Google speaker only), on the
  **same home network** as the PC.
- The Google Home app on your phone, on the same Wi-Fi.
- About 20 minutes for the first setup.

## Set up, step by step

### 1. Install Node.js

Node.js runs this program. Get the **LTS** version for Windows from
<https://nodejs.org> and install it with the default options.

Check: open PowerShell (Start menu, type `powershell`, Enter) and type
`node --version`. You should see `v20` or higher.

### 2. Get this program

Either:

- On GitHub: green **Code** button > **Download ZIP**. Unzip it into a folder
  that will stay where it is, for example `C:\matter-pc-remote`. Or:
- With git: `git clone https://github.com/Moebiusvi/matter-pc-remote.git`

Open PowerShell **in that folder**: in File Explorer, open the folder, click
the address bar, type `powershell`, press Enter. All commands below are typed
there.

### 3. Install the one library it uses

```
npm install
```

You should see something like `added 13 packages`. (It downloads matter.js,
the free Matter library, into a `node_modules` folder.)

If PowerShell says *"npm.ps1 cannot be loaded because running scripts is
disabled"*: type `npm.cmd` instead of `npm` (for example `npm.cmd install`),
or use Command Prompt instead of PowerShell. (Not seen on the test PC.)

### 4. The free Google developer registration (once)

Google Home only accepts home-made Matter devices that are registered in its
free developer console. You register a "test" product; nothing is published.

1. Go to <https://console.home.google.com/> and sign in **with the same Google
   account you use in the Google Home app**.
2. Create a project (any name, for example `matter-pc-remote`).
3. Add a **Matter** integration.
4. When it asks for IDs:
   - **Vendor ID (VID)**: choose **Test VID**, then **0xFFF1**.
   - **Product ID (PID)**: type **0x8000**.
   - Product name: anything.
5. Click **Save & continue** through the rest and save. You do not need to
   fill in branding or certification.

(Google changes these screens from time to time, so the button names may
differ a little. The two numbers are what matter.)

### 5. Start it

```
npm start
```

You should see:

- `homevoicepc is running.` (homevoicepc is this project's first name; it
  still appears in a few places, see "Names inside the program" below)
- `Created ...devices.txt from devices.example.txt` (first start only)
- `Devices file: ...devices.txt (Player, Episode up, Episode down, PC sound)`
- a QR code made of blocks, and `PC controls: NOT PAIRED YET` with an 11-digit
  code.

If Windows Firewall asks whether Node.js may use the network: allow it on
**private** networks. Google cannot reach the PC otherwise. (On the test PC it
was already allowed, so I have not seen this prompt myself.)

Leave the window open.

### 6. Pair it with Google Home (once)

1. Google Home app: **+** (Add) > **Device** > **Matter-enabled device**
   (wording may vary).
2. Scan the QR code in the PowerShell window. If it will not scan, choose
   "set up without QR code" and type the 11-digit code from the window.
3. A warning about an **uncertified device** is expected (it is home-made):
   continue.
4. Pick a room. The app now shows **PC controls** with its devices: Player,
   Episode up, Episode down, PC sound.

The window then says `PC controls: paired with Google Home.`

### 7. Try it

Play a video or music on the PC, then:

- "Hey Google, turn off player" (pause)
- "Hey Google, turn on player" (play)
- "Hey Google, set PC sound to 30 percent"

The window prints each command it gets, for example
`Google Home said: turn OFF Player`.

### 8. Choose your own commands

Open `devices.txt` in this folder (in PowerShell: `notepad devices.txt`). One
line per device:

```
Name in Google Home | type | action when turned on | action when turned off
```

Example, the set used on the test PC (with MPC):

```
MPC          | switch | play              | pause
Episode up   | button | mpc next-file
Episode down | button | mpc previous-file
Intro        | button | mpc next-chapter
Fullscreen   | switch | mpc fullscreen-on | mpc fullscreen-off
PC sound     | volume
```

**Types:** `button` (does one thing, then switches itself back off),
`switch` (stays on or off, an action for each), `volume` (the Windows
volume). **Actions:** `play`, `pause`, `media next`, `media previous`,
`key ...`, `run ...` and several `mpc ...` actions. Every type and action is
explained, with examples, at the top of the file (and in
[devices.example.txt](devices.example.txt)).

After saving: stop the program (Ctrl+C in its window, or `npm run stop`) and
start it again. New devices show up in the Google Home app by themselves; you
do not pair again. If there is a mistake in the file, the program says which
line and stops, and nothing changes in Google Home.

**Names matter.** Do not use media words in device names: next, previous,
skip, play, pause, stop, resume, rewind, forward, volume, media. Google takes
"turn on next episode" as a command for the speaker itself, answers "nothing
is playing" and never contacts the PC (this happened). The program warns you
about these words when it starts.

### 9. Run in the background and start with Windows

Stop the window copy (Ctrl+C), then:

```
npm run autostart-on
```

This starts it now with no window, and again every time you log in to Windows.
You can close PowerShell afterwards.

| Command | What it does |
|---|---|
| `npm run autostart-on` | Start at every log-in, and start now (no window) |
| `npm run autostart-off` | No longer start at log-in, and stop it now |
| `npm run background` | Start now with no window (autostart unchanged) |
| `npm run stop` | Stop it (background or window) |
| `npm run status` | Is it running? Is autostart on? |
| `npm start` | Run it in a window (to watch it, or to pair) |
| `npm run reset-pairing` | Forget the Google Home pairing, to pair again with a new QR code (see "Start over") |

- Only one copy runs at a time. `npm start` while it runs in the background
  says "already running".
- The QR code only shows in a window: to pair again, `npm run stop`, then
  `npm start`.
- It does not run before you log in (it needs your desktop to control your
  programs).
- Task Manager > Startup apps lists it as "homevoicepc background starter".
  You can switch it off there too.
- If you move the folder, run `npm run autostart-on` again.

## If something goes wrong

First look at the log: `logs\homevoicepc.log` in this folder. It has every
command Google sent and what the PC did (for example
`pause: paused MPC (mpc-be64)` or `next: MPC is not open.`). It never contains
pairing codes. The previous run is in `logs\homevoicepc.previous.log`.

- **Google says "nothing is playing"**, and the log shows nothing: the device
  name contains a media word. Rename it (see "Names matter").
- **Google says "OK" but nothing happens**: check the log. If the command is
  there, the PC got it; the line after it says what happened.
- **A device shows "offline" or "can't be reached"**: was the program running?
  (`npm run status`). If you replaced a device but kept its old name, remove
  the old one in the Google Home app.
- **An old device stays in the Google Home app** after you removed or renamed
  it: remove it in the app.
- **The app cannot find the PC while pairing**: phone and PC on the same
  network; program running in a window; firewall allows Node.js on private
  networks; the developer registration (step 4) made with the same Google
  account as the Google Home app. Matter also needs IPv6 between devices on
  your network; most home routers allow it (I am not sure how common it is to
  have it turned off).
- **No QR code, the window says "paired", but Google Home does not have "PC
  controls"** (for example, it was removed in the app while the PC was off):
  `npm run reset-pairing` (see "Start over").
- **`npm run status` says "Not running"**: look at `logs\background.log`. The
  starter gives up after 5 crashes in 10 minutes; the reason is in
  `logs\homevoicepc.previous.log`. `npm start` shows errors directly.
- **"PROBLEM IN THE DEVICES FILE"**: the message names the line. Fix it, save,
  start again.

## Start over (pair again with a new QR code)

1. Remove "PC controls" in the Google Home app (open it, settings gear,
   Remove device), if it is still there.
2. `npm run reset-pairing` and type `yes`. It stops the program and moves the
   pairing data (`%LOCALAPPDATA%\homevoicepc`) aside to a folder named
   `homevoicepc-old-<date>-<time>` next to it. Nothing is deleted.
3. `npm start`: the window shows a new QR code. Pair as in step 6.
4. When it says "paired": Ctrl+C, then `npm run background`.

Use this when the program says "paired" but Google Home no longer knows it
(for example, you removed "PC controls" in the app while the PC was off), or
when you want to pair with another Google account.

You can delete the `homevoicepc-old-...` folder once the new pairing works.
To go back to the old pairing instead: `npm run stop`, delete the new
`homevoicepc` folder, rename the old one back to `homevoicepc`.

To remove the program completely: `npm run autostart-off`, remove "PC
controls" in the Google Home app, delete `%LOCALAPPDATA%\homevoicepc` (and any
`homevoicepc-old-...` folders next to it) and this folder.

## Safety and privacy

- **Anyone who can talk to your Google speaker can use these devices**, and so
  can everyone in your Google Home household. That includes `run` commands.
  Do not add anything you would not want a guest to trigger.
- Everything stays on your home network. Google's speaker talks to the PC
  directly (encrypted by Matter). The program uses network port 5541 for
  Matter, and port 5539 only inside the PC (other devices cannot reach it).
- The pairing keys are in `%LOCALAPPDATA%\homevoicepc`, outside this folder.
  Do not share that folder.

## How it works

```
You: "Hey Google, turn off player"
        |
        v
Google speaker or display (the Matter hub). Your voice is understood by
Google as usual; the command then goes over your home network:
        |  "Player" is a plug in Google Home, so the speaker sends it a
        |  Matter "Off" command (encrypted)
        v
This program on the PC (Node.js + matter.js). Google Home sees ONE device,
"PC controls": a bridge holding one plug per line in devices.txt
        |
        v
src/media.ps1  ->  MPC (commands sent to its window; MPC is not in the
                   Windows media pop-up, so it gets its own path)
               ->  Windows media controls (Spotify, browsers, ...)
               ->  key presses, Windows volume
"run" actions start the program directly.
```

**Device types in Matter terms:** a `switch` is a Matter on/off plug. A
`button` is the same plug, switched back off after 1.5 seconds so you can say
"turn on ..." again. `volume` is a dimmable plug whose brightness is the
volume. (A Matter "speaker" would fit better, but Google Home showed it as
"offline".)

**Why devices and not Google Home routines:** Google does not let a program
create routines for you, so you would have to type every phrase into the app.
As devices, Google's built-in phrases ("turn on", "turn off", "set to 30
percent") work at once, and new lines in `devices.txt` appear by themselves.

**Why Matter:**

| Option | Why not |
|---|---|
| IFTTT, TRIGGERcmd and similar services | A cloud service in the middle, with limited free plans |
| Home Assistant | Free, but large, and linking it to Google needs a paid subscription or an internet-facing setup |
| Pretending to be a Chromecast | Not possible: needs certificates only real Chromecast makers get |
| **Matter (chosen)** | Free, officially supported by Google Home, stays on your home network |

**Files:**

| File | What it does |
|---|---|
| `devices.example.txt` | The example devices file, with every type and action explained. Copied to `devices.txt` (yours) on first start |
| `src/index.mjs` | Starts everything; prints the QR code when not paired |
| `src/devices.mjs` | Reads and checks `devices.txt` |
| `src/controls-bridge.mjs` | The Matter bridge "PC controls" and its devices |
| `src/media.ps1` | The Windows side: MPC, Windows media controls, key presses, fullscreen, volume. Works on its own (see below) |
| `src/common.mjs` | Shared settings; runs `media.ps1` and `run` commands |
| `src/control.mjs` | A local control port: only one copy at a time, `stop`, `status` |
| `src/background.ps1` | Background, autostart and reset-pairing commands; builds the window-less starter `bin\homevoicepc-background.exe` |
| `src/logfile.mjs` | Writes `logs\homevoicepc.log`, leaving out pairing codes |

## Known limits

- The PC must be on, awake and logged in, with the program running. It does
  not run before you log in.
- Google Home cannot see whether MPC is really playing (MPC does not tell
  other programs), so the "Player" / "MPC" switch in the app can show the
  wrong state. Not sure whether Google still sends "turn off" when it thinks
  the switch is already off.
- Each command takes about half a second on the PC (it starts a small
  PowerShell process), on top of Google's own delay.
- MPC commands go to the first MPC window if several are open. MPC's "D3D
  fullscreen" option (off by default) is not detected as fullscreen.
- One volume device, for the Windows default playback device.
- Each person needs their own free Google developer registration (step 4).
  Google shows the device as "uncertified".

## Test the PC side without Google

```
powershell -NoProfile -ExecutionPolicy Bypass -File src\media.ps1 status
```

Other commands: `state`, `pause`, `play`, `next`, `previous`, `next-chapter`,
`fullscreen-on`, `fullscreen-off`, `mpc <number>`, `media-next`,
`media-previous`, `keys <key codes>`, `volume 30`, `mute`, `unmute`.

## Names inside the program

The project was first called "homevoicepc". That name stays in a few places,
because changing them would break existing pairings: the pairing data folder
(`%LOCALAPPDATA%\homevoicepc`), the log file names, the background starter
(`bin\homevoicepc-background.exe`) and its autostart entry.

## Settings for testing

Optional environment variables, mostly for running a test copy next to the
real one: `HOMEVOICEPC_PORT` (base port, default 5540: Matter uses +1, the
local control port -1), `HOMEVOICEPC_DATA` (pairing data folder),
`HOMEVOICEPC_DEVICES` (devices file), `HOMEVOICEPC_LOG_DIR` (log folder),
`HOMEVOICEPC_DRY_RUN=1` (only log what it would do), `HOMEVOICEPC_LOG_LEVEL`
(`info`, `debug` or `notice`).

## Built with

[matter.js](https://github.com/project-chip/matter.js) (`@matter/main`
0.18.2), Node.js, and Windows PowerShell. MPC command numbers come from the
MPC-BE and MPC-HC source code.

## License

MIT: free to use, change and share, keep the copyright line. No warranty.
See [LICENSE](LICENSE).
