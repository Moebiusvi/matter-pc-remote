/**
 * The settings page (npm run settings): see, try, add, change and delete commands in the browser.
 * The page itself is src/settings.html. Changes go into devices.txt and work right away.
 *
 * Safety: commands can start programs, so nobody else may use this page.
 *   - It listens on 127.0.0.1 only: other computers cannot reach it.
 *   - Other websites open in your browser could still try. So every request needs a secret key,
 *     made new at each start. "npm run settings" gets it through the control port and puts it
 *     after the # in the address (browsers never send that part). Requests must also be
 *     addressed to 127.0.0.1 and may not come from another site.
 *   - Until the PC is paired, the page shows the pairing code. It is never written to the log.
 *
 * Port: 5538 (two below the base port; HOMEVOICEPC_PORT moves it along for test copies).
 */

import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { QrCode } from "@matter/main/types";
import { BASE_PORT, log } from "./common.mjs";
import { deleteDevice, readDevicesFile, saveDevice } from "./devices-edit.mjs";
import { DEVICES_FILE, DevicesFileError, KEY_CODES, RISKY_WORDS } from "./devices.mjs";

const PORT = BASE_PORT - 2;
const HOST = `127.0.0.1:${PORT}`;
const PAGE = new URL("./settings.html", import.meta.url);
const MAX_BODY = 10_000;
/** "Try" with a key press waits this long, so you can click the window that should get it. */
const KEY_DELAY_MS = 3_000;

const listing = devices =>
    devices.map(({ id, name, type, on, off }) => ({ id, name, type, on: on?.text ?? "", off: off?.text ?? "" }));

/**
 * The QR code as rows of "1" (dark) and "0" (light). matter.js only draws it as text, for a dark
 * window: each character is two squares on top of each other, and the drawn part is the light one.
 * The text has a border of one character, which is left out here.
 */
function qrRows(code) {
    const rows = [];
    for (const line of QrCode.get(code).trim().split("\n").slice(1, -1)) {
        const characters = [...line].slice(1, -1);
        rows.push(characters.map(c => ("\u2588\u2580".includes(c) ? "0" : "1")).join("")); // full or upper half
        rows.push(characters.map(c => ("\u2588\u2584".includes(c) ? "0" : "1")).join("")); // full or lower half
    }
    return rows.slice(0, rows[0].length); // the last half row is border
}

function pairingInfo(bridge) {
    const { qrPairingCode, manualPairingCode } = bridge.pairingCodes();
    return { qr: qrRows(qrPairingCode), code: manualPairingCode };
}

class RequestError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

async function readJson(request) {
    let size = 0;
    const chunks = [];
    for await (const chunk of request) {
        size += chunk.length;
        if (size > MAX_BODY) throw new RequestError(413, "Too much text.");
        chunks.push(chunk);
    }
    try {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (body !== null && typeof body === "object" && !Array.isArray(body)) return body;
    } catch {
        // handled below
    }
    throw new RequestError(400, "Bad request.");
}

/**
 * Starts the page. bridge: see createControlsBridge in src/controls-bridge.mjs.
 * Returns the address to open (with the key), or undefined if the port is taken.
 */
export function startSettingsServer(bridge) {
    const key = randomBytes(24).toString("hex");
    const keyBytes = Buffer.from(key);
    const hasKey = given =>
        typeof given === "string" && Buffer.byteLength(given) === keyBytes.length && timingSafeEqual(Buffer.from(given), keyBytes);

    /** What the page shows: devices.txt as it is now, also after editing it by hand. */
    function currentState() {
        const running = listing(bridge.devices());
        const state = { paired: bridge.paired(), file: DEVICES_FILE, keyCodes: KEY_CODES, riskyWords: RISKY_WORDS };
        if (!state.paired) state.pairing = pairingInfo(bridge);
        try {
            const inFile = listing(readDevicesFile());
            return { ...state, devices: inFile, changedByHand: JSON.stringify(inFile) !== JSON.stringify(running) };
        } catch (error) {
            const reason =
                error instanceof DevicesFileError
                    ? error.message.replace(/^devices file[,:] /, "")
                    : `it cannot be read (${error.code ?? error.message}).`;
            return { ...state, devices: running, fileProblem: reason };
        }
    }

    async function applyDevices(devices) {
        try {
            await bridge.apply(devices);
        } catch (error) {
            log(`Settings page: could not apply the change: ${error.message}`);
            throw new RequestError(500, "Saved in devices.txt, but not switched on. Type npm run stop, then npm run background.");
        }
    }

    function tryAction({ id, part }) {
        const device = bridge.devices().find(d => d.id === id);
        const action = part === "on" ? device?.on : part === "off" ? device?.off : undefined;
        if (!action) throw new RequestError(400, "Nothing to try. Reload the page.");
        const isKey = action.media?.[0] === "keys";
        log(`Settings page: try ${device.name} (${action.text})`);
        if (isKey) setTimeout(() => bridge.run(action), KEY_DELAY_MS);
        else bridge.run(action);
        return { delay: isKey ? KEY_DELAY_MS : 0 };
    }

    const actions = {
        "/api/save": async body => {
            if (body.id !== undefined && typeof body.id !== "string") throw new RequestError(400, "Bad request.");
            const devices = saveDevice(body.id, body);
            log(`Settings page: saved "${body.name.trim()}" in devices.txt`);
            await applyDevices(devices);
        },
        "/api/delete": async body => {
            const devices = deleteDevice(body.id);
            log(`Settings page: deleted "${body.id}" from devices.txt`);
            await applyDevices(devices);
        },
        "/api/apply": async () => applyDevices(readDevicesFile()),
        "/api/try": async body => tryAction(body),
    };

    let queue = Promise.resolve(); // one change at a time

    async function answer(request, response) {
        const sendJson = (status, data) => {
            response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
            response.end(JSON.stringify(data));
        };
        response.setHeader("Cache-Control", "no-store");
        response.setHeader("X-Content-Type-Options", "nosniff");
        response.setHeader("Referrer-Policy", "no-referrer");

        try {
            const { origin } = request.headers;
            if (request.headers.host !== HOST || (origin !== undefined && origin !== `http://${HOST}`)) {
                throw new RequestError(403, "Not allowed.");
            }
            const path = request.url.split("?")[0];

            if (request.method === "GET" && path === "/") {
                const nonce = randomBytes(16).toString("hex");
                const page = readFileSync(PAGE, "utf8").split("__NONCE__").join(nonce);
                response.writeHead(200, {
                    "Content-Type": "text/html; charset=utf-8",
                    "Content-Security-Policy":
                        `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; img-src data:; ` +
                        "connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
                });
                response.end(page);
                return;
            }

            if (!path.startsWith("/api/")) throw new RequestError(404, "Not found.");
            if (!hasKey(request.headers["x-settings-key"])) throw new RequestError(401, "Wrong key.");
            if (request.method === "GET" && path === "/api/state") return sendJson(200, currentState());
            if (request.method !== "POST" || !Object.hasOwn(actions, path)) throw new RequestError(404, "Not found.");

            const body = await readJson(request);
            const work = queue.then(() => actions[path](body));
            queue = work.catch(() => {});
            const result = await work;
            sendJson(200, { ...currentState(), ...result });
        } catch (error) {
            const known = error instanceof RequestError || error instanceof DevicesFileError;
            if (!known) log(`Settings page: ${error.message}`);
            const message = known ? error.message : `Something went wrong: ${error.message}`;
            if (response.headersSent) response.end();
            else sendJson(error.status ?? (known ? 400 : 500), { error: message });
        }
    }

    const server = createServer((request, response) => void answer(request, response));
    return new Promise(resolve => {
        server.once("error", error => {
            log(`The settings page could not start (port ${PORT}): ${error.message}`);
            resolve(undefined);
        });
        server.listen({ port: PORT, host: "127.0.0.1", exclusive: true }, () => {
            server.unref(); // the page alone should not keep the program alive
            resolve(`http://${HOST}/#${key}`);
        });
    });
}
