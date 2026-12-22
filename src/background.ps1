<#
  background.ps1 - run homevoicepc without a window, and start it automatically at log-in.

  Easiest through npm, from the project folder:
    npm run autostart-on    start automatically at every Windows log-in, and start now
    npm run autostart-off   no longer start at log-in, and stop it now
    npm run background      start now, in the background (no window)
    npm run stop            stop it (in the background or in a window)
    npm run status          is it running? is autostart on?
    npm run settings        open the settings page in the browser (starts the program if needed)
    npm run reset-pairing   forget the Google Home pairing, to pair again with a new QR code

  Same as: powershell -NoProfile -ExecutionPolicy Bypass -File src\background.ps1 <command>

  How it works:
  - A tiny starter program, bin\homevoicepc-background.exe, is built from the C# source below
    the first time it is needed (bin\ is not in git). It has no window. It waits for the network,
    starts Node.js with no window, and restarts it if it crashes. It writes what it does to
    logs\background.log.
  - "Autostart" is an entry called "homevoicepc" in your user's Run list in the registry
    (HKCU\Software\Microsoft\Windows\CurrentVersion\Run). No admin rights needed. It shows up in
    Task Manager > Startup apps as "homevoicepc background starter", where it can be switched off.
  - Stop and status talk to the running copy through its control port (see src/control.mjs).

  Exit code: 0 = worked, 1 = error, 2 = wrong usage.
#>
param(
    [Parameter(Position = 0)]
    [string]$Command = 'status'
)

$ErrorActionPreference = 'Stop'
$Command = $Command.ToLowerInvariant()
$commands = @('autostart-on', 'autostart-off', 'start', 'stop', 'status', 'settings', 'reset-pairing')
if ($Command -notin $commands) {
    Write-Output "Unknown command '$Command'. Use one of: $($commands -join ', ')."
    exit 2
}

$ProjectDir = Split-Path -Parent $PSScriptRoot
$IndexScript = Join-Path $ProjectDir 'src\index.mjs'
$Starter = Join-Path $ProjectDir 'bin\homevoicepc-background.exe'
$LogDir = if ($env:HOMEVOICEPC_LOG_DIR) { $env:HOMEVOICEPC_LOG_DIR } else { Join-Path $ProjectDir 'logs' }
$BasePort = if ($env:HOMEVOICEPC_PORT) { [int]$env:HOMEVOICEPC_PORT } else { 5540 }
$ControlPort = $BasePort - 1   # same rule as src/control.mjs
# Pairing data folder: same rule as DATA_DIR in src/common.mjs.
$DataDir = if ($env:HOMEVOICEPC_DATA) { $env:HOMEVOICEPC_DATA } else { Join-Path $env:LOCALAPPDATA 'homevoicepc' }
$RunKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$RunName = 'homevoicepc'

# ---------------------------------------------------------------------------
# The starter program (C#). Built into bin\homevoicepc-background.exe.
# ---------------------------------------------------------------------------
$starterSource = @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net.NetworkInformation;
using System.Reflection;
using System.Threading;

[assembly: AssemblyTitle("homevoicepc background starter")]
[assembly: AssemblyProduct("homevoicepc")]
[assembly: AssemblyVersion("1.0.0.0")]

namespace HomeVoicePc {
    public static class BackgroundStarter {
        // Exit codes of src/index.mjs that mean "do not restart".
        const int Stopped = 0;          // stopped on purpose (npm run stop)
        const int AlreadyRunning = 3;   // another copy is running (src/control.mjs)
        const int BadDevicesFile = 4;   // mistake in devices.txt (src/devices.mjs)

        static string logFile;

        static void Log(string text) {
            try {
                File.AppendAllText(logFile, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "  " + text + Environment.NewLine);
            } catch (Exception) { }
        }

        // Arguments: <node.exe> <src\index.mjs>
        public static int Main(string[] args) {
            if (args.Length < 2) return 2;
            string node = args[0];
            string script = Path.GetFullPath(args[1]);
            string projectDir = Path.GetDirectoryName(Path.GetDirectoryName(script));

            string logDir = Environment.GetEnvironmentVariable("HOMEVOICEPC_LOG_DIR");
            if (String.IsNullOrEmpty(logDir)) logDir = Path.Combine(projectDir, "logs");
            try { Directory.CreateDirectory(logDir); } catch (Exception) { }
            logFile = Path.Combine(logDir, "background.log");
            try {   // keep this log small: start a new one past 512 KB
                if (File.Exists(logFile) && new FileInfo(logFile).Length > 512 * 1024) {
                    File.Copy(logFile, Path.Combine(logDir, "background.previous.log"), true);
                    File.Delete(logFile);
                }
            } catch (Exception) { }

            // Right after log-in the network may not be up yet. Wait for it, at most 2 minutes.
            for (int i = 0; i < 120 && !NetworkInterface.GetIsNetworkAvailable(); i++) Thread.Sleep(1000);

            Queue<DateTime> crashes = new Queue<DateTime>();
            while (true) {
                ProcessStartInfo info = new ProcessStartInfo(node, "\"" + script + "\"");
                info.UseShellExecute = false;
                info.CreateNoWindow = true;          // no console window at all
                info.WorkingDirectory = projectDir;
                info.EnvironmentVariables["HOMEVOICEPC_BACKGROUND"] = "1";

                int code;
                try {
                    using (Process p = Process.Start(info)) {
                        Log("started Node.js (process " + p.Id + ")");
                        p.WaitForExit();
                        code = p.ExitCode;
                    }
                } catch (Exception e) {
                    Log("could not start Node.js (" + node + "): " + e.Message);
                    return 1;
                }

                if (code == Stopped) { Log("stopped on purpose (exit code 0)"); return 0; }
                if (code == AlreadyRunning) { Log("another copy is already running, so this one quits"); return 0; }
                if (code == BadDevicesFile) { Log("stopped: devices.txt has a mistake (details in logs\\homevoicepc.log)"); return 4; }

                DateTime now = DateTime.Now;
                crashes.Enqueue(now);
                while (crashes.Count > 0 && now - crashes.Peek() > TimeSpan.FromMinutes(10)) crashes.Dequeue();
                if (crashes.Count >= 5) {
                    Log("Node.js stopped unexpectedly 5 times in 10 minutes (last exit code " + code + "). Giving up. See logs\\homevoicepc.previous.log.");
                    return 1;
                }
                Log("Node.js stopped unexpectedly (exit code " + code + "), restarting in 15 seconds");
                Thread.Sleep(15000);
            }
        }
    }
}
'@

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

# Sends one command to the running copy's control port. Returns its answer, or $null if none runs.
function Send-Control([string]$Text) {
    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $connect = $client.BeginConnect('127.0.0.1', $ControlPort, $null, $null)
        if (-not $connect.AsyncWaitHandle.WaitOne(2000)) { return $null }
        $client.EndConnect($connect)
        $stream = $client.GetStream()
        $stream.ReadTimeout = 5000
        $bytes = [Text.Encoding]::UTF8.GetBytes("$Text`n")
        $stream.Write($bytes, 0, $bytes.Length)
        $reader = New-Object System.IO.StreamReader($stream)
        return $reader.ReadLine()
    }
    catch { return $null }
    finally { $client.Close() }
}

# Node.js processes running this program that do not answer on the control port: a copy started
# before the control port existed (an old "npm start" window). Only used for a warning.
function Get-OldCopies {
    # Old copies always used the normal ports; a test copy (HOMEVOICEPC_PORT set) skips this check.
    if ($env:HOMEVOICEPC_PORT) { return @() }
    @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -match 'src[\\/]+index\.mjs' })
}

function Get-StarterProcesses {
    @(Get-Process -Name 'homevoicepc-background' -ErrorAction SilentlyContinue)
}

# Builds bin\homevoicepc-background.exe if it is missing or older than this script.
function Build-Starter {
    $needed = -not (Test-Path $Starter)
    if (-not $needed) { $needed = (Get-Item $Starter).LastWriteTime -lt (Get-Item $PSCommandPath).LastWriteTime }
    if (-not $needed) { return }
    if (@(Get-StarterProcesses).Count -gt 0) {
        Write-Output "Note: the starter is running, so it was not rebuilt. Run 'npm run stop' first to rebuild it."
        return
    }
    New-Item -ItemType Directory -Force -Path (Split-Path $Starter) | Out-Null
    if (Test-Path $Starter) { Remove-Item $Starter -Force }
    Add-Type -TypeDefinition $starterSource -Language CSharp -OutputAssembly $Starter -OutputType WindowsApplication
    Write-Output "Built the starter program: $Starter"
}

function Get-NodePath {
    $node = Get-Command node -ErrorAction SilentlyContinue
    if ($null -eq $node) { throw 'Node.js (node.exe) was not found. Install it from https://nodejs.org first.' }
    return $node.Source
}

function Get-AutostartValue {
    $entry = Get-ItemProperty -Path $RunKey -Name $RunName -ErrorAction SilentlyContinue
    if ($null -eq $entry) { return $null }
    return $entry.$RunName
}

# ---------------------------------------------------------------------------
# Commands
# ---------------------------------------------------------------------------

function Invoke-Start {
    $answer = Send-Control 'status'
    if ($answer) {
        Write-Output "Already running: $answer"
        return
    }
    if (@(Get-OldCopies).Count -gt 0) {
        Write-Output 'A copy started before this update seems to be running (probably your "npm start" window).'
        Write-Output 'Stop it with Ctrl+C in that window, then run this again.'
        $script:failed = $true
        return
    }
    Build-Starter
    $node = Get-NodePath
    $process = Start-Process -FilePath $Starter -ArgumentList "`"$node`"", "`"$IndexScript`"" -WorkingDirectory $ProjectDir -PassThru

    # Wait until it answers (normally a few seconds).
    for ($i = 0; $i -lt 60; $i++) {
        Start-Sleep -Milliseconds 500
        $answer = Send-Control 'status'
        if ($answer -like 'running*') {
            Write-Output "Started: $answer"
            Write-Output "Log file: $(Join-Path $LogDir 'homevoicepc.log')"
            return
        }
        if ($process.HasExited) {
            Write-Output 'It stopped right away. The end of the log file:'
            Get-Content (Join-Path $LogDir 'homevoicepc.log') -Tail 4 -ErrorAction SilentlyContinue | ForEach-Object { Write-Output "  $_" }
            $script:failed = $true
            return
        }
    }
    Write-Output "It did not answer within 30 seconds. Look in $(Join-Path $LogDir 'background.log') and homevoicepc.log."
    $script:failed = $true
}

function Invoke-Stop {
    $answer = Send-Control 'stop'
    if (-not $answer) {
        if (@(Get-OldCopies).Count -gt 0) {
            Write-Output 'A copy started before this update seems to be running (probably an "npm start" window).'
            Write-Output 'It cannot be stopped from here: press Ctrl+C in that window.'
            $script:failed = $true
        }
        else {
            Write-Output 'Not running.'
        }
        return
    }
    for ($i = 0; $i -lt 30; $i++) {
        Start-Sleep -Milliseconds 500
        if (-not (Send-Control 'status')) {
            Write-Output 'Stopped.'
            return
        }
    }
    Write-Output 'It was asked to stop but still answers after 15 seconds.'
    $script:failed = $true
}

function Invoke-Status {
    $answer = Send-Control 'status'
    if ($answer) { Write-Output "Running: $answer" }
    elseif (@(Get-OldCopies).Count -gt 0) { Write-Output 'Running, but an older copy (an "npm start" window from before this update).' }
    else { Write-Output 'Not running.' }

    $value = Get-AutostartValue
    if ($null -eq $value) { Write-Output 'Autostart at log-in: off.' }
    elseif ($value -like "*$Starter*") { Write-Output 'Autostart at log-in: on.' }
    else { Write-Output "Autostart at log-in: on, but it points somewhere else: $value" }
}

# Opens the settings page. The running copy tells us its address, which holds a secret key.
function Invoke-Settings {
    if (-not (Send-Control 'status')) {
        Invoke-Start
        if ($script:failed) { return }
    }
    for ($i = 0; $i -lt 60 -and (Send-Control 'status') -like 'starting*'; $i++) { Start-Sleep -Milliseconds 500 }
    $answer = Send-Control 'settings'
    if ($answer -like 'http://127.0.0.1:*') {
        Start-Process $answer
        Write-Output 'Opened the settings page in your browser.'
        return
    }
    if ($answer -like 'unknown command*') {
        Write-Output 'The running copy is from before this update. Run "npm run stop", then "npm run settings" again.'
    }
    else { Write-Output "The settings page is not available. Look in $(Join-Path $LogDir 'homevoicepc.log')." }
    $script:failed = $true
}

function Invoke-AutostartOn {
    Build-Starter
    $node = Get-NodePath
    $value = "`"$Starter`" `"$node`" `"$IndexScript`""
    New-ItemProperty -Path $RunKey -Name $RunName -Value $value -PropertyType String -Force | Out-Null
    Write-Output 'Autostart at log-in: on. (Task Manager > Startup apps lists it as "homevoicepc background starter".)'
    Invoke-Start
}

function Invoke-AutostartOff {
    if ($null -ne (Get-AutostartValue)) {
        Remove-ItemProperty -Path $RunKey -Name $RunName
        Write-Output 'Autostart at log-in: off.'
    }
    else {
        Write-Output 'Autostart at log-in was already off.'
    }
    Invoke-Stop
}

# Forgets the Google Home pairing so the next start shows a new QR code. Asks first. The pairing
# data folder is moved aside (renamed), not deleted, so this can be undone.
function Invoke-ResetPairing {
    if (-not (Test-Path -LiteralPath $DataDir)) {
        Write-Output "There is no pairing data ($DataDir), so there is nothing to reset."
        Write-Output 'Run "npm run settings": the page shows the QR code to pair with.'
        return
    }
    Write-Output 'This forgets the pairing with Google Home, so you can pair again with a new QR code.'
    Write-Output ''
    Write-Output 'First: if "PC controls" is still in the Google Home app, remove it there (open it,'
    Write-Output 'then the settings gear, then Remove device). Otherwise it stays in the app as offline.'
    Write-Output ''
    Write-Output 'The program is stopped if it is running, and the pairing data folder is moved aside'
    Write-Output "(not deleted): $DataDir"
    [Console]::Write('Type yes and press Enter to go on: ')
    $answer = [Console]::ReadLine()
    if ($null -eq $answer -or $answer.Trim().ToLowerInvariant() -ne 'yes') {
        Write-Output ''
        Write-Output 'Nothing was changed.'
        return
    }

    if (Send-Control 'status') {
        Invoke-Stop
        if ($script:failed) { Write-Output 'Nothing was changed.'; return }
    }
    elseif (@(Get-OldCopies).Count -gt 0) {
        Write-Output 'A copy started before this update seems to be running (probably an "npm start" window).'
        Write-Output 'Stop it with Ctrl+C in that window, then run this again. Nothing was changed.'
        $script:failed = $true
        return
    }

    $oldName = "$(Split-Path -Leaf $DataDir)-old-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
    try {
        Rename-Item -LiteralPath $DataDir -NewName $oldName
    }
    catch {
        Write-Output "Could not move the pairing data folder: $($_.Exception.Message)"
        Write-Output 'The pairing is unchanged. The program is stopped: start it again with "npm run background".'
        $script:failed = $true
        return
    }
    Write-Output ''
    Write-Output "Done. The old pairing data is now in: $(Join-Path (Split-Path -Parent $DataDir) $oldName)"
    Write-Output '(You can delete that folder once the new pairing works. It holds the old pairing keys.)'
    Write-Output ''
    Write-Output 'Next:'
    Write-Output '  1. npm run settings      opens a page with a new QR code'
    Write-Output '  2. Google Home app: + > Device > Matter-enabled device, and scan the QR code'
    Write-Output '  3. When it is connected, the page shows your commands. That is all.'
}

$script:failed = $false
try {
    switch ($Command) {
        'autostart-on' { Invoke-AutostartOn }
        'autostart-off' { Invoke-AutostartOff }
        'start' { Invoke-Start }
        'stop' { Invoke-Stop }
        'status' { Invoke-Status }
        'settings' { Invoke-Settings }
        'reset-pairing' { Invoke-ResetPairing }
    }
}
catch {
    Write-Output "ERROR: $($_.Exception.Message)"
    $script:failed = $true
}
if ($script:failed) { exit 1 }
exit 0
