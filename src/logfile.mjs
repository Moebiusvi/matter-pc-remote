/**
 * Copies everything the program prints into logs/homevoicepc.log in the project folder, so a
 * problem can be looked at afterwards without copying text out of the window.
 *
 * The file also gets matter.js's detailed "INFO" lines (what Google Home reads and sends). Those
 * are kept out of the window so it stays readable.
 *
 * Lines with pairing codes or QR codes are left out of the file on purpose: they are setup
 * secrets. The previous run's log is kept as logs/homevoicepc.previous.log.
 * The logs folder is not in git (the .gitignore whitelist does not include it).
 */

import { createWriteStream, existsSync, mkdirSync, renameSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** HOMEVOICEPC_LOG_DIR lets a test copy keep its log somewhere else. */
const LOG_DIR = process.env.HOMEVOICEPC_LOG_DIR ?? join(dirname(fileURLToPath(import.meta.url)), "..", "logs");

/** A line matching this is never written to the file. */
const SECRET_LINE = /passcode|pairing code|QR code|MT:|[█▀▄]|type: \d/i;

/** Colour codes some terminals use; not wanted in a text file. */
const COLOUR_CODES = /\x1b\[[0-9;]*m/g;

/** A matter.js detail line, e.g. "2026-12-20 19:09:00.128 INFO   InteractionServer ...". File only. */
const DETAIL_LINE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3} (INFO|DEBUG)\b/;
/** Any new matter.js log entry (any level). */
const ENTRY_START = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3} /;

export function startLogFile() {
    mkdirSync(LOG_DIR, { recursive: true });
    const file = join(LOG_DIR, "homevoicepc.log");
    if (existsSync(file)) renameSync(file, join(LOG_DIR, "homevoicepc.previous.log"));
    const out = createWriteStream(file, { flags: "a" });

    for (const stream of [process.stdout, process.stderr]) {
        const originalWrite = stream.write.bind(stream);
        let partialLine = "";
        let inDetailEntry = false; // continuation lines belong to the entry above them

        stream.write = (chunk, encoding, callback) => {
            if (typeof encoding === "function") {
                callback = encoding;
                encoding = undefined;
            }
            partialLine += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
            const lines = partialLine.split("\n");
            partialLine = lines.pop();

            let forWindow = "";
            for (const line of lines) {
                const plain = line.replace(COLOUR_CODES, "");
                if (DETAIL_LINE.test(plain)) inDetailEntry = true;
                else if (ENTRY_START.test(plain) || !/^\s/.test(plain)) inDetailEntry = false;

                if (!SECRET_LINE.test(plain)) out.write(`${plain.trimEnd()}\n`);
                if (!inDetailEntry) forWindow += `${line}\n`;
            }
            if (forWindow) return originalWrite(forWindow, callback);
            if (callback) callback();
            return true;
        };
    }
    return file;
}
