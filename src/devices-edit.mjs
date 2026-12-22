/**
 * Changes devices.txt for the settings page (src/settings-server.mjs): add, change or delete one
 * line and leave every other line, including your notes, exactly as it was.
 *
 * The new text is checked with the normal reader first, so a mistake is never saved. The version
 * from before the last change is kept as devices.backup.txt.
 */

import { copyFileSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { DEVICES_FILE, DevicesFileError, parseDevices } from "./devices.mjs";

const BACKUP_FILE = DEVICES_FILE.replace(/(\.txt)?$/i, () => ".backup.txt");

function readText() {
    return readFileSync(DEVICES_FILE, "utf8");
}

/** Reads devices.txt as it is now. Throws DevicesFileError on a mistake in it. */
export function readDevicesFile() {
    return parseDevices(readText().replace(/^\uFEFF/, "")).devices;
}

/** One field from the page: a single line of text without the "|" that separates the columns. */
function cleanField(value, label) {
    if (value === undefined || value === null) return "";
    if (typeof value !== "string") throw new DevicesFileError(`${label} must be text.`);
    const text = value.trim();
    if (/[\u0000-\u001f\u007f\u2028\u2029]/.test(text)) throw new DevicesFileError(`${label} must be one line of text.`);
    if (text.includes("|")) throw new DevicesFileError(`${label} cannot contain the | sign.`);
    return text === "-" ? "" : text;
}

function makeLine({ name, type, on, off }) {
    const columns = [name.padEnd(12), type.padEnd(6)];
    if (type !== "volume") columns.push(off ? (on || "-").padEnd(17) : on);
    if (off) columns.push(off);
    return columns.join(" | ").trimEnd();
}

/** Messages on the page do not need to say which line of the file it was. */
function withoutLineNumber(error) {
    if (!(error instanceof DevicesFileError)) return error;
    const text = error.message.replace(/^devices file(, line \d+)?: /, "");
    return new DevicesFileError(text.charAt(0).toUpperCase() + text.slice(1));
}

/** Runs change(lines, devices, lineEnd), checks the result and saves it. Returns the new devices. */
function editFile(change) {
    const original = readText();
    const bom = original.startsWith("\uFEFF") ? "\uFEFF" : "";
    const body = original.slice(bom.length);
    // Split on \n only, so every untouched line keeps its own line ending.
    const lines = body.split("\n");
    change(lines, parseDevices(body).devices, body.includes("\r\n") ? "\r" : "");

    const text = lines.join("\n");
    let devices;
    try {
        ({ devices } = parseDevices(text));
    } catch (error) {
        throw withoutLineNumber(error);
    }

    copyFileSync(DEVICES_FILE, BACKUP_FILE);
    const temporary = `${DEVICES_FILE}.new`; // written fully first, so a crash cannot leave half a file
    writeFileSync(temporary, bom + text, "utf8");
    renameSync(temporary, DEVICES_FILE);
    return devices;
}

function findDevice(devices, id) {
    const device = devices.find(d => d.id === id);
    if (!device) throw new DevicesFileError("This command is no longer in devices.txt. Reload the page.");
    return device;
}

/**
 * Adds a command, or changes the one with this id.
 * fields: { name, volume, on, off }; volume: true = the Windows volume (no actions).
 */
export function saveDevice(id, fields) {
    const name = cleanField(fields.name, "The name");
    if (name === "") throw new DevicesFileError("Give it a name.");
    if (name.startsWith("#")) throw new DevicesFileError("The name cannot start with #.");
    const on = fields.volume ? "" : cleanField(fields.on, "The action");
    const off = fields.volume ? "" : cleanField(fields.off, "The action");
    if (!fields.volume && !on && !off) throw new DevicesFileError("Choose what the PC should do.");

    return editFile((lines, devices, lineEnd) => {
        const old = id === undefined ? undefined : findDevice(devices, id);
        let type = fields.volume ? "volume" : off ? "switch" : "button";
        // Unchanged actions keep their type (a switch may have only an "on" action).
        if (old && old.type !== "volume" && !fields.volume && (old.on?.text ?? "") === on && (old.off?.text ?? "") === off) {
            type = old.type;
        }
        const line = makeLine({ name, type, on, off });
        if (old) {
            const index = old.line - 1;
            lines[index] = line + (lines[index].endsWith("\r") ? "\r" : "");
            return;
        }
        const last = devices[devices.length - 1].line; // counted from 1, so also the place after it
        const atEnd = last === lines.length; // the file does not end with a new line
        if (atEnd) lines[last - 1] += lineEnd;
        lines.splice(last, 0, atEnd ? line : line + lineEnd);
    });
}

export function deleteDevice(id) {
    return editFile((lines, devices) => {
        const device = findDevice(devices, id);
        if (devices.length === 1) throw new DevicesFileError("Keep at least one command. The program needs it.");
        lines.splice(device.line - 1, 1);
    });
}
