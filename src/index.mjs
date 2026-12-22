/**
 * homevoicepc - control media on this PC by voice through Google Home.
 *
 * It shows up in Google Home as one device, "PC controls" (src/controls-bridge.mjs), which holds
 * the devices listed in devices.txt (read by src/devices.mjs; explained in devices.example.txt).
 *
 * Start it from the project folder with:   npm start            (in this window)
 *                                      or:   npm run background   (no window; see src/background.ps1)
 * If it is not paired yet, the window and the settings page show a QR code to scan with the
 * Google Home app.
 * Only one copy runs at a time (see src/control.mjs).
 * The settings page (npm run settings) is src/settings-server.mjs.
 * Setup and usage: README.md
 *
 * Optional environment variables (you normally need none of these):
 *   HOMEVOICEPC_DATA       folder for pairing data (default: %LOCALAPPDATA%\homevoicepc)
 *   HOMEVOICEPC_DRY_RUN=1  only print what would happen, do not touch media (for testing)
 *   HOMEVOICEPC_PORT       base network port (default 5540); "PC controls" uses this + 1 (5541)
 *   HOMEVOICEPC_LOG_DIR    folder for the log file (default: the "logs" folder in this project)
 *   HOMEVOICEPC_LOG_LEVEL  matter.js log detail in the log file: info (default), debug, notice
 */

import { Environment } from "@matter/main";
import { DATA_DIR, DRY_RUN, loadSetup, log } from "./common.mjs";
import { CONTROL_PORT, claimControlPort, EXIT_ALREADY_RUNNING } from "./control.mjs";
import { createControlsBridge } from "./controls-bridge.mjs";
import { DevicesFileError, EXIT_BAD_DEVICES_FILE, loadDevices } from "./devices.mjs";
import { startLogFile } from "./logfile.mjs";
import { startSettingsServer } from "./settings-server.mjs";

const inBackground = process.env.HOMEVOICEPC_BACKGROUND === "1";
let bridge, server; // set below; used by stop()

// Only one copy may run. Checked before anything else, so a second copy does not even touch the
// log file of the running one.
const control = await claimControlPort(() => stop());
if (control === undefined) {
    console.log("homevoicepc is already running (in the background or in another window).");
    console.log("  To stop it:          npm run stop");
    console.log("  To see what it does: open logs\\homevoicepc.log");
    process.exit(EXIT_ALREADY_RUNNING);
}

/** Clean shutdown, asked for through the control port ("npm run stop"). */
async function stop() {
    log("Stop requested: shutting down cleanly.");
    setTimeout(() => process.exit(0), 10_000).unref(); // never hang on the way out
    try {
        await bridge?.idle(); // let a change from the settings page finish first
        await server?.close();
    } catch (error) {
        log(`Problem while shutting down: ${error.message}`);
    }
    log("Stopped.");
    setTimeout(() => process.exit(0), 300); // give the log file a moment to be written
}

// Everything printed from here on is also saved to logs/homevoicepc.log (without pairing codes).
const logFile = startLogFile();

// Tell matter.js where to keep its data and how much to print. "info" details go to the log file
// only (see logfile.mjs); the window shows "notice" and above.
Environment.default.vars.set("path.root", DATA_DIR);
Environment.default.vars.set("log.level", process.env.HOMEVOICEPC_LOG_LEVEL ?? "info");

// Which devices to show in Google Home: the devices file (devices.txt, see devices.example.txt).
let devices;
try {
    const loaded = loadDevices();
    devices = loaded.devices;
    if (loaded.created) log(`Created ${loaded.file} from devices.example.txt. Edit it to choose your devices.`);
    log(`Devices file: ${loaded.file} (${devices.map(device => device.name).join(", ")})`);
    for (const warning of loaded.warnings) log(`WARNING: ${warning}`);
} catch (error) {
    if (!(error instanceof DevicesFileError)) throw error;
    log(`PROBLEM IN THE DEVICES FILE: ${error.message}`);
    log("Fix it and start again. Nothing was changed in Google Home.");
    setTimeout(() => process.exit(EXIT_BAD_DEVICES_FILE), 300); // give the log file a moment
    await new Promise(() => {}); // wait here until the exit above
}

const name = "PC controls";
bridge = await createControlsBridge(loadSetup("controls"), devices);
server = bridge.server;

server.lifecycle.commissioned.on(() => log(`${name}: paired with Google Home.`));
server.lifecycle.decommissioned.on(() =>
    log(`${name}: removed from Google Home. It can be paired again right away (QR code printed above).`),
);
await server.start();
control.setReady(await startSettingsServer(bridge)); // from now on "npm run status" says "running"

log(`homevoicepc is running.${DRY_RUN ? " DRY RUN: media will not be touched." : ""}`);
log(`Pairing data folder: ${DATA_DIR}`);
log(`Log file: ${logFile}`);
log("To see and change the commands in your browser: npm run settings");
if (server.state.commissioning.commissioned) {
    log(`${name}: paired, waiting for commands.`);
} else {
    const { manualPairingCode } = server.state.commissioning.pairingCodes;
    log(`${name}: NOT PAIRED YET. In the Google Home app: + > Device > Matter-enabled device, then scan`);
    log(`   its QR code above, or choose "set up without QR code" and type: ${manualPairingCode}`);
}
if (inBackground) {
    log(`Running in the background (no window). To stop it: npm run stop (control port ${CONTROL_PORT}).`);
} else {
    log("Leave this window open. Press Ctrl+C to stop.");
}
