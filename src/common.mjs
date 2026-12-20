/**
 * Shared settings and helpers for homevoicepc: where data lives, the setup codes, running
 * media.ps1, and logging.
 */

import { execFile, spawn } from "node:child_process";
import { randomBytes, randomInt } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Google only accepts home-made Matter devices that use the test vendor ID 0xFFF1 and a product
 * ID registered in the free Google Home Developer Console. These must match the console exactly.
 * "PC controls" uses this pair (so did the old separate "PC media" device).
 */
export const VENDOR_ID = 0xfff1;
export const PRODUCT_ID = 0x8000;

/** Pairing data lives here, outside the repository on purpose: it holds encryption keys. */
export const DATA_DIR = process.env.HOMEVOICEPC_DATA ?? join(process.env.LOCALAPPDATA ?? homedir(), "homevoicepc");

/**
 * Base network port. "PC controls" uses this + 1 (5541), as it always has; 5540 itself belonged to
 * the old separate "PC media" device and is no longer used.
 * HOMEVOICEPC_PORT lets a test copy run next to the real one without clashing.
 */
export const BASE_PORT = Number(process.env.HOMEVOICEPC_PORT ?? 5540);

/** HOMEVOICEPC_DRY_RUN=1: print what would happen instead of touching media (for testing). */
export const DRY_RUN = process.env.HOMEVOICEPC_DRY_RUN === "1";

const MEDIA_SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "media.ps1");

/** media.ps1 commands that only read, so they also run in dry-run mode. */
const READ_ONLY_COMMANDS = new Set(["state", "status"]);

export function log(message) {
    console.log(`${new Date().toLocaleTimeString()}  ${message}`);
}

// ---------------------------------------------------------------------------
// Running media.ps1
// ---------------------------------------------------------------------------

let queue = Promise.resolve();

/**
 * Runs src/media.ps1 with the given arguments, for example ["volume", 30]. Commands run one after
 * another, never two at once. Returns a promise of the script's output text (never fails).
 *
 * quiet: do not print the output unless something went wrong (used for the 30-second check).
 */
export function runMedia(args, { quiet = false } = {}) {
    const text = args.join(" ");
    if (DRY_RUN && !READ_ONLY_COMMANDS.has(args[0])) {
        log(`(dry run) would run: media.ps1 ${text}`);
        return Promise.resolve("");
    }
    const run = () =>
        new Promise(resolve => {
            execFile(
                "powershell.exe",
                ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", MEDIA_SCRIPT, ...args.map(String)],
                { timeout: 15_000, windowsHide: true },
                (error, stdout, stderr) => {
                    const output = `${stdout}${stderr}`.trim();
                    if (error && !output) {
                        log(`media.ps1 ${text} failed: ${error.message}`);
                    } else if (output && (!quiet || error)) {
                        log(output);
                    }
                    resolve(output);
                },
            );
        });
    const result = queue.then(run);
    queue = result;
    return result;
}

// ---------------------------------------------------------------------------
// Running any program ("run ..." actions in the devices file)
// ---------------------------------------------------------------------------

/**
 * Starts a command line the way the Windows command prompt would (so "shutdown /s /t 60",
 * "notepad" or "C:\Scripts\lights.bat" all work), without a console window, and does not wait
 * for it. Logs when it ends with an error.
 */
export function runCommand(commandLine) {
    if (DRY_RUN) {
        log(`(dry run) would run: ${commandLine}`);
        return;
    }
    try {
        // Not "detached": that leaves the command without a console, and console programs then lose
        // their output (tested). Programs it starts keep running after homevoicepc stops (tested).
        const child = spawn(commandLine, { shell: true, windowsHide: true, stdio: "ignore" });
        child.on("error", error => log(`run: could not start "${commandLine}": ${error.message}`));
        child.on("exit", code => {
            if (code !== 0) log(`run: "${commandLine}" ended with exit code ${code}`);
        });
        child.unref();
        log(`run: started "${commandLine}"`);
    } catch (error) {
        log(`run: could not start "${commandLine}": ${error.message}`);
    }
}

// ---------------------------------------------------------------------------
// Setup codes
// ---------------------------------------------------------------------------

/**
 * Returns the setup code ("passcode"), discriminator and unique ID for one device. They are what
 * its QR code contains. Created at random the first time and kept in setup.json, so the QR code
 * stays the same across restarts and is not the well-known test code 20202021.
 *
 * section: a name such as "controls" ("PC controls"). undefined = the top level of setup.json,
 * which belonged to the old separate "PC media" device (removed in step 4e; its values are left
 * in the file, unused).
 */
export function loadSetup(section) {
    const file = join(DATA_DIR, "setup.json");
    const all = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
    const holder = section === undefined ? all : (all[section] ??= {});

    if (holder.passcode === undefined) {
        // Two devices with the same discriminator would confuse pairing, so avoid that.
        const used = new Set(
            [all, ...Object.values(all)].map(entry => entry?.discriminator).filter(d => d !== undefined),
        );
        let discriminator;
        do {
            discriminator = randomInt(0, 4096);
        } while (used.has(discriminator));

        Object.assign(holder, {
            passcode: randomPasscode(),
            discriminator,
            uniqueId: randomBytes(8).toString("hex"),
        });
        mkdirSync(DATA_DIR, { recursive: true });
        writeFileSync(file, JSON.stringify(all, null, 2));
    }
    return { passcode: holder.passcode, discriminator: holder.discriminator, uniqueId: holder.uniqueId };
}

/** Matter forbids some easy-to-guess setup codes, so we never pick those. */
function randomPasscode() {
    const forbidden = new Set([
        0, 11111111, 22222222, 33333333, 44444444, 55555555, 66666666, 77777777, 88888888, 99999999,
        12345678, 87654321,
    ]);
    let code;
    do {
        code = randomInt(1, 99999999); // 1 .. 99999998
    } while (forbidden.has(code));
    return code;
}
