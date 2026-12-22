/**
 * Reads the devices file: which devices "PC controls" shows in Google Home, and what each one does.
 *
 * The file is devices.txt in the project folder (HOMEVOICEPC_DEVICES can point somewhere else, for
 * tests). If it does not exist yet, devices.example.txt is copied to it. One line per device:
 *
 *     Name in Google Home | type | action when turned on | action when turned off
 *
 * Lines starting with # are notes. Types and actions are explained in devices.example.txt.
 *
 * Each device's internal id comes from its name: "Episode up" -> "episode-up" (a volume device
 * gets "-level" added: "PC sound" -> "pc-sound-level"). Google Home knows devices by that id, so
 * renaming a device in the file makes Google see a new device (and drop the old one).
 */

import { createHash } from "node:crypto";
import { copyFileSync, existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const PROJECT_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");
export const DEVICES_FILE = process.env.HOMEVOICEPC_DEVICES ?? join(PROJECT_DIR, "devices.txt");
export const EXAMPLE_FILE = join(PROJECT_DIR, "devices.example.txt");

/** Exit code for "the devices file has a mistake". The background starter does not restart then. */
export const EXIT_BAD_DEVICES_FILE = 4;

export class DevicesFileError extends Error {}

const TYPES = ["button", "switch", "volume"];

/** Matter allows at most 32 characters for a device name. */
const MAX_NAME_LENGTH = 32;

/**
 * Words Google may treat as a command for the speaker itself, so it never contacts the PC.
 * "Next episode" got "nothing is playing"; "PC media" got "could not find any PC".
 */
export const RISKY_WORDS = ["next", "previous", "skip", "play", "pause", "stop", "resume", "rewind", "forward", "volume", "media"];

/** "mpc <name>" actions -> media.ps1 arguments. Command numbers are MPC's own (resource.h). */
const MPC_ACTIONS = {
    play: ["mpc", "887"],
    pause: ["mpc", "888"],
    "next-file": ["next"],
    "previous-file": ["previous"],
    "next-chapter": ["next-chapter"],
    "previous-chapter": ["mpc", "921"], // start of this chapter, or the previous one if just started
    "fullscreen-on": ["fullscreen-on"],
    "fullscreen-off": ["fullscreen-off"],
};

/** "media <name>" actions: the app shown in the Windows media pop-up (Spotify, browsers, ...). */
const MEDIA_ACTIONS = {
    next: ["media-next"],
    previous: ["media-previous"],
};

/** Key names for "key ..." actions -> Windows virtual-key codes. */
export const KEY_CODES = {
    ctrl: 17, control: 17, shift: 16, alt: 18, win: 91, windows: 91,
    space: 32, enter: 13, return: 13, tab: 9, esc: 27, escape: 27, backspace: 8,
    delete: 46, del: 46, insert: 45, ins: 45, home: 36, end: 35,
    pageup: 33, pgup: 33, pagedown: 34, pgdn: 34, left: 37, up: 38, right: 39, down: 40,
    plus: 187, minus: 189, comma: 188, period: 190,
    "media-play-pause": 179, "media-next": 176, "media-previous": 177, "media-stop": 178,
    "volume-up": 175, "volume-down": 174, "volume-mute": 173,
};
for (let i = 0; i < 26; i++) KEY_CODES[String.fromCharCode(97 + i)] = 65 + i; // a-z
for (let i = 0; i <= 9; i++) KEY_CODES[String(i)] = 48 + i; // 0-9
for (let i = 1; i <= 24; i++) KEY_CODES[`f${i}`] = 111 + i; // f1-f24

/** "ctrl+right" -> "17,39" (for media.ps1 keys). */
function parseKeys(text, where) {
    const names = text.toLowerCase().replace(/\s*\+\s*/g, "+").split("+");
    const codes = names.map(name => {
        const code = KEY_CODES[name];
        if (code === undefined) {
            throw new DevicesFileError(
                `${where}: unknown key "${name}". Use a-z, 0-9, f1-f24, ctrl, shift, alt, win, space, enter, tab, ` +
                    "esc, left, right, up, down, home, end, pageup, pagedown, delete, media-play-pause, media-next, " +
                    "media-previous, media-stop, volume-up, volume-down, volume-mute, plus, minus, comma, period.",
            );
        }
        return code;
    });
    return codes.join(",");
}

/** Turns one action text into what the program runs. Returns undefined for an empty action. */
function parseAction(text, where) {
    if (text === undefined || text === "" || text === "-") return undefined;
    const words = text.split(/\s+/);
    const first = words[0].toLowerCase();
    const rest = text.slice(words[0].length).trim();

    if ((first === "play" || first === "pause") && rest === "") {
        return { text, media: [first] };
    }
    if (first === "mpc") {
        if (/^\d+$/.test(rest)) {
            const number = Number(rest);
            if (number >= 1 && number <= 65535) return { text, media: ["mpc", String(number)] };
            throw new DevicesFileError(`${where}: MPC command numbers go from 1 to 65535.`);
        }
        const args = MPC_ACTIONS[rest.toLowerCase()];
        if (args) return { text, media: args };
        throw new DevicesFileError(
            `${where}: unknown MPC action "${rest}". Known: ${Object.keys(MPC_ACTIONS).join(", ")}, or a command number.`,
        );
    }
    if (first === "media") {
        const args = MEDIA_ACTIONS[rest.toLowerCase()];
        if (args) return { text, media: args };
        throw new DevicesFileError(`${where}: unknown media action "${rest}". Known: ${Object.keys(MEDIA_ACTIONS).join(", ")}.`);
    }
    if (first === "key" || first === "keys") {
        if (rest === "") throw new DevicesFileError(`${where}: "key" needs a key, for example: key f11`);
        return { text, media: ["keys", parseKeys(rest, where)] };
    }
    if (first === "run") {
        if (rest === "") throw new DevicesFileError(`${where}: "run" needs a command, for example: run notepad`);
        return { text, run: rest };
    }
    throw new DevicesFileError(`${where}: unknown action "${text}". See devices.example.txt for the list.`);
}

/** "Episode up" -> "episode-up". Letters outside a-z (like æ, ø) are replaced by a short code. */
export function idFromName(name) {
    const plain = name
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "") // é -> e
        .toLowerCase();
    let id = plain.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    if (/[^a-z0-9\s\-_.,'!?()]/i.test(plain)) {
        // Some letters were dropped: add a code from the full name, so two such names stay apart.
        id = `${id}-${createHash("sha256").update(name).digest("hex").slice(0, 6)}`.replace(/^-/, "");
    }
    return id;
}

/** Reads and checks devices text. Throws DevicesFileError with the line number on a mistake. */
export function parseDevices(text) {
    const devices = [];
    const warnings = [];
    const lines = text.split(/\r?\n/);

    lines.forEach((raw, index) => {
        const line = raw.trim();
        if (line === "" || line.startsWith("#")) return;
        const where = `devices file, line ${index + 1}`;

        const parts = line.split("|").map(part => part.trim());
        if (parts.length < 2) {
            throw new DevicesFileError(`${where}: expected "Name | type | ...", got "${line}".`);
        }
        if (parts.length > 4) {
            throw new DevicesFileError(`${where}: too many "|" (at most: Name | type | on | off).`);
        }
        const [name, typeText, onText, offText] = parts;
        const type = typeText.toLowerCase();

        if (name === "") throw new DevicesFileError(`${where}: the name is empty.`);
        if (name.length > MAX_NAME_LENGTH) {
            throw new DevicesFileError(`${where}: "${name}" is longer than ${MAX_NAME_LENGTH} characters.`);
        }
        if (!TYPES.includes(type)) {
            throw new DevicesFileError(`${where}: unknown type "${typeText}". Use button, switch or volume.`);
        }

        const on = parseAction(onText, where);
        const off = parseAction(offText, where);
        if (type === "button") {
            if (on === undefined) throw new DevicesFileError(`${where}: a button needs an action.`);
            if (off !== undefined) {
                throw new DevicesFileError(`${where}: a button has no "turned off" action (use type switch).`);
            }
        }
        if (type === "switch" && on === undefined && off === undefined) {
            throw new DevicesFileError(`${where}: a switch needs at least one action.`);
        }
        if (type === "volume" && (on !== undefined || off !== undefined)) {
            throw new DevicesFileError(`${where}: a volume device takes no actions (it is the Windows volume).`);
        }

        const id = type === "volume" ? `${idFromName(name)}-level` : idFromName(name);
        const same = devices.find(device => device.id === id || device.name.toLowerCase() === name.toLowerCase());
        if (same) {
            throw new DevicesFileError(
                same.name.toLowerCase() === name.toLowerCase()
                    ? `${where}: "${name}" is already used on line ${same.line}. Each name may appear only once.`
                    : `${where}: "${name}" is too similar to "${same.name}" (line ${same.line}).`,
            );
        }
        if (type === "volume" && devices.some(device => device.type === "volume")) {
            throw new DevicesFileError(`${where}: only one volume device is possible.`);
        }

        const risky = RISKY_WORDS.filter(word => new RegExp(`\\b${word}\\b`, "i").test(name));
        if (risky.length > 0) {
            warnings.push(
                `${where}: "${name}" contains "${risky.join('", "')}". Google may take that as a command ` +
                    "for the speaker itself and never contact the PC. Consider another name.",
            );
        }

        devices.push({ line: index + 1, name, type, id, on, off });
    });

    if (devices.length === 0) throw new DevicesFileError("devices file: no devices in it.");
    return { devices, warnings };
}

/**
 * Loads the devices file, creating it from the example the first time.
 * Returns { devices, warnings, file, created }.
 */
export function loadDevices() {
    let created = false;
    if (!existsSync(DEVICES_FILE)) {
        if (!existsSync(EXAMPLE_FILE)) {
            throw new DevicesFileError(`${DEVICES_FILE} does not exist, and there is no devices.example.txt to copy.`);
        }
        copyFileSync(EXAMPLE_FILE, DEVICES_FILE);
        created = true;
    }
    const { devices, warnings } = parseDevices(readFileSync(DEVICES_FILE, "utf8").replace(/^\uFEFF/, ""));
    return { devices, warnings, file: DEVICES_FILE, created };
}
