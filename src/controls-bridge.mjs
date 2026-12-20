/**
 * "PC controls", a Matter bridge (one device that holds several devices). Google Home shows each
 * device on it as its own device, so you can use Google's built-in phrases with no routines:
 * "turn on <name>", "turn off <name>", "set <name> to 30 percent".
 *
 * Which devices exist and what they do comes from the devices file (devices.txt, read by
 * src/devices.mjs; explained in devices.example.txt). Three types:
 *   button   Matter on/off plug. "turn on" runs the action, then it switches itself back off
 *            after 1.5 s so you can say it again.
 *   switch   Matter on/off plug. "turn on" and "turn off" run different actions.
 *   volume   Matter dimmable plug. Its level ("brightness") is the Windows volume, off = mute.
 *            (A Matter "Speaker" showed as "offline" in Google Home; dimmable plugs work.)
 *
 * Google Home knows each device by its id (made from its name). An id must never be reused for a
 * device of a different type: Google then gets confused. That is why a volume device's id ends in
 * "-level" (the old Speaker used "pc-sound").
 */

import { createHash } from "node:crypto";
import { DeviceTypeId, Endpoint, ServerNode, VendorId } from "@matter/main";
import { BridgedDeviceBasicInformationServer } from "@matter/main/behaviors/bridged-device-basic-information";
import { DimmablePlugInUnitDevice } from "@matter/main/devices/dimmable-plug-in-unit";
import { OnOffPlugInUnitDevice, OnOffPlugInUnitRequirements } from "@matter/main/devices/on-off-plug-in-unit";
import { AggregatorEndpoint } from "@matter/main/endpoints/aggregator";
import { BASE_PORT, log, PRODUCT_ID, runCommand, runMedia, VENDOR_ID } from "./common.mjs";

const BRIDGE_NAME = "PC controls";
const PORT = BASE_PORT + 1; // 5541 unless HOMEVOICEPC_PORT is set

/** How often to read the real volume, mute and MPC fullscreen state from Windows. */
const CHECK_EVERY_MS = 30_000;
const BUTTON_RESET_MS = 1_500;
/** Google may slide the volume in small steps; wait for it to settle before changing Windows. */
const VOLUME_SETTLE_MS = 300;

// Matter levels go from 1 to 254. Windows uses 0 to 100 percent.
const levelToPercent = level => Math.round(((level ?? 0) / 254) * 100);
const percentToLevel = percent => Math.min(254, Math.max(1, Math.round((percent / 100) * 254)));

/** What we last saw (or set) in Windows. Used to avoid sending Windows the value it already has. */
const windows = { volume: undefined, muted: undefined };

/** The button and switch devices from the devices file, by id. Filled in createControlsBridge. */
const onOffDevices = new Map();

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

/** Runs one action from the devices file (see src/devices.mjs for what an action looks like). */
function runAction(action) {
    if (action.media) runMedia(action.media);
    if (action.run) runCommand(action.run);
}

// ---------------------------------------------------------------------------
// Buttons and switches
// ---------------------------------------------------------------------------

/**
 * On/off logic for every button and switch. matter.js routes every kind of on/off command
 * through on() and off(); this.endpoint.id tells us which device it was.
 */
class CommandOnOffServer extends OnOffPlugInUnitRequirements.OnOffServer {
    on() {
        const result = super.on();
        handleOnOff(this.endpoint, true);
        return result;
    }

    off() {
        const result = super.off();
        handleOnOff(this.endpoint, false);
        return result;
    }
}

function handleOnOff(endpoint, on) {
    const device = onOffDevices.get(endpoint.id);
    if (device === undefined) return;

    log(`Google Home said: turn ${on ? "ON " : "OFF"} ${device.name}`);
    const action = on ? device.on : device.off;
    if (action) runAction(action);

    if (on && device.type === "button") {
        setTimeout(() => {
            endpoint
                .set({ onOff: { onOff: false } })
                .catch(error => log(`Could not switch ${device.name} back off: ${error.message}`));
        }, BUTTON_RESET_MS);
    }
}

/** A switch whose "on" action is MPC fullscreen shows MPC's real fullscreen state in Google Home. */
const followsMpcFullscreen = device => device.type === "switch" && device.on?.media?.[0] === "fullscreen-on";

// ---------------------------------------------------------------------------
// Reading the real state from Windows
// ---------------------------------------------------------------------------

/** Runs "media.ps1 state" and returns e.g. { volume: 30, muted: false, mpcOpen: true, mpcFullscreen: false }. */
async function readWindowsState() {
    const output = await runMedia(["state"], { quiet: true });
    const line = output.split(/\r?\n/).reverse().find(l => l.trim().startsWith("{"));
    try {
        return line ? JSON.parse(line) : undefined;
    } catch {
        return undefined;
    }
}

/** Updates the devices in Google Home to match Windows. Does not send anything back to Windows. */
async function syncFromWindows(volume, fullscreenSwitches) {
    const state = await readWindowsState();
    if (state === undefined) return;

    if (volume && typeof state.volume === "number" && typeof state.muted === "boolean") {
        // Remember first, so the change handlers see "Windows already has this" and do nothing.
        windows.volume = state.volume;
        windows.muted = state.muted;
        const level = percentToLevel(state.volume);
        if (levelToPercent(volume.state.levelControl.currentLevel) !== state.volume || volume.state.onOff.onOff === state.muted) {
            await volume.set({ levelControl: { currentLevel: level }, onOff: { onOff: !state.muted } });
        }
    }
    for (const endpoint of fullscreenSwitches) {
        if (state.mpcOpen && endpoint.state.onOff.onOff !== state.mpcFullscreen) {
            await endpoint.set({ onOff: { onOff: state.mpcFullscreen } });
        }
    }
}

// ---------------------------------------------------------------------------
// Building the bridge
// ---------------------------------------------------------------------------

/** Matter allows at most 32 characters for serialNumber and uniqueId. Long ones get a short code. */
function fit32(text) {
    if (text.length <= 32) return text;
    return `${text.slice(0, 23)}-${createHash("sha256").update(text).digest("hex").slice(0, 8)}`;
}

function bridgedInfo(name, id, setup) {
    const short = setup.uniqueId.slice(0, 8);
    return {
        nodeLabel: name, // the name Google Home shows
        productName: name,
        productLabel: name,
        serialNumber: fit32(`SN-${id}-${short}`), // must differ from uniqueId
        uniqueId: fit32(`${id}-${short}`),
        reachable: true,
    };
}

/** Builds the volume device and connects it to the Windows volume. */
async function addVolumeDevice(aggregator, device, setup) {
    // Start at the real Windows volume, so Google Home shows the truth from the start.
    const initial = (await readWindowsState()) ?? {};
    if (typeof initial.volume === "number") windows.volume = initial.volume;
    if (typeof initial.muted === "boolean") windows.muted = initial.muted;

    const volume = new Endpoint(DimmablePlugInUnitDevice.with(BridgedDeviceBasicInformationServer), {
        id: device.id,
        bridgedDeviceBasicInformation: bridgedInfo(device.name, device.id, setup),
        onOff: { onOff: !(windows.muted ?? false) },
        levelControl: { currentLevel: percentToLevel(windows.volume ?? 50) },
    });
    await aggregator.add(volume);

    // Level changed by Google Home -> set the Windows volume (once it has settled).
    let volumeTimer;
    volume.events.levelControl.currentLevel$Changed.on(level => {
        clearTimeout(volumeTimer);
        volumeTimer = setTimeout(() => {
            const percent = levelToPercent(level);
            if (percent === windows.volume) return;
            windows.volume = percent;
            log(`Google Home said: ${device.name} volume ${percent}%`);
            runMedia(["volume", percent]);
        }, VOLUME_SETTLE_MS);
    });

    // Turned off / on by Google Home -> mute / unmute Windows.
    volume.events.onOff.onOff$Changed.on(on => {
        const muted = !on;
        if (muted === windows.muted) return;
        windows.muted = muted;
        log(`Google Home said: ${muted ? "mute" : "unmute"} ${device.name}`);
        runMedia([muted ? "mute" : "unmute"]);
    });

    return volume;
}

export async function createControlsBridge(setup, devices) {
    const server = await ServerNode.create({
        id: "homevoicepc-controls",
        network: { port: PORT },
        commissioning: {
            passcode: setup.passcode,
            discriminator: setup.discriminator,
        },
        productDescription: {
            name: BRIDGE_NAME,
            deviceType: DeviceTypeId(AggregatorEndpoint.deviceType),
        },
        basicInformation: {
            vendorName: "homevoicepc",
            vendorId: VendorId(VENDOR_ID),
            productId: PRODUCT_ID,
            productName: BRIDGE_NAME,
            productLabel: BRIDGE_NAME,
            nodeLabel: BRIDGE_NAME,
            hardwareVersion: 1,
            hardwareVersionString: "1",
            softwareVersion: 1,
            softwareVersionString: "0.1.0",
            serialNumber: `homevoicepc-${setup.uniqueId}`,
            uniqueId: setup.uniqueId,
        },
    });

    const aggregator = new Endpoint(AggregatorEndpoint, { id: "aggregator" });
    await server.add(aggregator);

    let volume;
    const fullscreenSwitches = [];
    for (const device of devices) {
        if (device.type === "volume") {
            volume = await addVolumeDevice(aggregator, device, setup);
            continue;
        }
        const endpoint = new Endpoint(OnOffPlugInUnitDevice.with(BridgedDeviceBasicInformationServer, CommandOnOffServer), {
            id: device.id,
            bridgedDeviceBasicInformation: bridgedInfo(device.name, device.id, setup),
        });
        await aggregator.add(endpoint);
        onOffDevices.set(device.id, device);
        if (followsMpcFullscreen(device)) fullscreenSwitches.push(endpoint);
    }

    // Keep Google Home up to date with changes made on the PC (keyboard, mouse, ...).
    if (volume || fullscreenSwitches.length > 0) {
        const timer = setInterval(() => {
            syncFromWindows(volume, fullscreenSwitches).catch(error => log(`Could not read the PC state: ${error.message}`));
        }, CHECK_EVERY_MS);
        timer.unref(); // do not keep the program alive just for this
    }

    return server;
}
