/**
 * The "control port": a tiny local network port (127.0.0.1 only, so nothing outside this PC can
 * reach it) that does two jobs:
 *
 *   1. Only one copy of homevoicepc may run. The running copy holds the port; a second copy
 *      cannot get it and quits (index.mjs does that, before touching the log file).
 *   2. It takes short text commands, used by src/background.ps1 (npm run stop / status / settings):
 *        "status"  -> "starting", or once fully started "running in the background" / "running in a window"
 *        "settings" -> the address of the settings page (see src/settings-server.mjs)
 *        "stop"    -> clean shutdown, so the pairing data is never cut off halfway through saving
 *
 * Port: 5539 (one below the base port; HOMEVOICEPC_PORT moves it along for test copies).
 */

import { createServer } from "node:net";
import { BASE_PORT } from "./common.mjs";

export const CONTROL_PORT = BASE_PORT - 1;

/** Exit code for "another copy is already running". src/background.ps1's starter knows it. */
export const EXIT_ALREADY_RUNNING = 3;

/**
 * Claims the control port. Returns undefined if another copy already holds it, otherwise
 * { setReady(settingsUrl) }: call it once fully started (until then "status" answers "starting").
 * onStop is called (once) when "stop" arrives.
 */
export function claimControlPort(onStop) {
    const where = process.env.HOMEVOICEPC_BACKGROUND === "1" ? "in the background" : "in a window";
    let stopping = false;
    let ready = false;
    let settingsUrl;

    const server = createServer(socket => {
        socket.setEncoding("utf8");
        socket.on("error", () => {}); // a client hanging up early is not our problem
        socket.setTimeout(5_000, () => socket.destroy());
        socket.once("data", text => {
            const command = text.trim().toLowerCase();
            if (command === "status") {
                socket.end(ready ? `running ${where} (process ${process.pid})\n` : `starting (process ${process.pid})\n`);
            } else if (command === "settings") {
                socket.end(`${settingsUrl ?? "no settings page"}\n`);
            } else if (command === "stop") {
                socket.end("stopping\n");
                if (!stopping) {
                    stopping = true;
                    onStop();
                }
            } else {
                socket.end("unknown command (use status, settings or stop)\n");
            }
        });
    });

    return new Promise((resolve, reject) => {
        server.once("error", error => (error.code === "EADDRINUSE" ? resolve(undefined) : reject(error)));
        // exclusive: true keeps a second copy from sharing the port.
        server.listen({ port: CONTROL_PORT, host: "127.0.0.1", exclusive: true }, () => {
            server.unref(); // the port alone should not keep the program alive
            resolve({
                setReady: url => {
                    settingsUrl = url;
                    ready = true;
                },
            });
        });
    });
}
