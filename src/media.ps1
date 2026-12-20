<#
  media.ps1 - control media on this PC. Used by the Google Home program, and can be
  run on its own to test.

  It controls:
    1. MPC (Media Player Classic: MPC-BE and MPC-HC), by sending commands straight
       to its window. MPC does not report to Windows media controls.
    2. Everything that reports to Windows media controls (the media pop-up you see
       when you press a volume key): Spotify, YouTube in Chrome/Edge/Firefox, ...
    3. The Windows volume.

  Usage, from the project folder:
    powershell -NoProfile -ExecutionPolicy Bypass -File src\media.ps1 <command> [number]

  Commands:
    status          list open media apps (for people)
    state           volume, mute and MPC fullscreen as one line of JSON (for the program)
    pause           pause MPC, and every other app that is playing
    play            resume MPC if it is open; otherwise resume the app in the Windows
                    media pop-up (nothing happens if something is already playing)
    next            MPC: next file (next in playlist, or next in the folder)
    previous        MPC: previous file
    next-chapter    MPC: next chapter in the file (MPC's "Next" button). With no
                    chapters, or in the last chapter, MPC goes to the next file.
    fullscreen-on   MPC: fullscreen on (does nothing if already fullscreen)
    fullscreen-off  MPC: fullscreen off (does nothing if not fullscreen)
    mpc <number>    MPC: any MPC menu command by its number (MPC's resource.h),
                    e.g. 921 = previous chapter, 830 = fullscreen on/off
    media-next      next track in the app shown in the Windows media pop-up
    media-previous  previous track in that app
    keys <codes>    press keys: Windows virtual-key codes separated by commas, held
                    down in that order, e.g. 17,39 = Ctrl+Right. The program turns
                    key names ("ctrl+right") into codes (src/devices.mjs). The key
                    press goes to the window in front.
    volume <0-100>  set the Windows volume, in percent
    mute / unmute   Windows mute

  Exit code: 0 = worked (including "nothing to do"), 1 = error, 2 = wrong usage.

  Needs Windows PowerShell 5.1, built into Windows 10 and 11 ("powershell.exe").
  PowerShell 7 ("pwsh.exe") cannot load the Windows media-controls API this way.
#>
param(
    [Parameter(Position = 0)]
    [string]$Command = 'status',

    [Parameter(Position = 1)]
    [string]$Value = ''
)

$ErrorActionPreference = 'Stop'
$Command = $Command.ToLowerInvariant()

$commands = @('status', 'state', 'pause', 'play', 'next', 'previous', 'next-chapter',
    'fullscreen-on', 'fullscreen-off', 'mpc', 'media-next', 'media-previous', 'keys',
    'volume', 'mute', 'unmute')
if ($Command -notin $commands) {
    Write-Output "Unknown command '$Command'. Use one of: $($commands -join ', ')."
    exit 2
}
if ($Command -eq 'volume' -and -not ($Value -match '^\d{1,3}$' -and [int]$Value -le 100)) {
    Write-Output "volume needs a number from 0 to 100, for example: volume 30"
    exit 2
}
if ($Command -eq 'mpc' -and -not ($Value -match '^\d{1,5}$' -and [int]$Value -ge 1 -and [int]$Value -le 65535)) {
    Write-Output "mpc needs an MPC command number from 1 to 65535, for example: mpc 921"
    exit 2
}
if ($Command -eq 'keys') {
    $codes = @($Value -split ',')
    if (-not ($Value -match '^\d{1,3}(,\d{1,3})*$') -or @($codes | Where-Object { [int]$_ -lt 1 -or [int]$_ -gt 254 }).Count -gt 0) {
        Write-Output "keys needs virtual-key codes from 1 to 254, separated by commas, for example: keys 17,39"
        exit 2
    }
}

$script:failed = $false

# ---------------------------------------------------------------------------
# Windows helpers, written in C# (compiled on the fly, about 0.2 s)
# ---------------------------------------------------------------------------
# - PostMessage: sends a menu command to a window (used for MPC).
# - CoversMonitor: true if a window exactly covers its monitor. That is what MPC
#   does in fullscreen (checked in MPC-BE's source: ToggleFullscreen uses the
#   monitor rectangle).
# - Audio: reads and sets the Windows volume and mute (Windows "Core Audio" API).
$helperSource = @'
using System;
using System.Runtime.InteropServices;

namespace HomeVoicePc {
    public static class Win32 {
        [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);

        [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
        [StructLayout(LayoutKind.Sequential)] public struct MONITORINFO { public int cbSize; public RECT rcMonitor; public RECT rcWork; public uint dwFlags; }
        [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
        [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr hWnd, uint flags);
        [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr hMonitor, ref MONITORINFO info);
        [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);

        public static bool CoversMonitor(IntPtr hWnd) {
            // Use real pixel sizes, so display scaling (125%, 150%) does not confuse the check.
            try { SetThreadDpiAwarenessContext(new IntPtr(-4)); } catch (Exception) { }
            RECT r;
            if (!GetWindowRect(hWnd, out r)) return false;
            MONITORINFO mi = new MONITORINFO();
            mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
            if (!GetMonitorInfo(MonitorFromWindow(hWnd, 2), ref mi)) return false;
            return r.Left == mi.rcMonitor.Left && r.Top == mi.rcMonitor.Top
                && r.Right == mi.rcMonitor.Right && r.Bottom == mi.rcMonitor.Bottom;
        }
    }

    // Presses keys the way a real keyboard would (Windows "SendInput").
    public static class Keyboard {
        [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx, dy; public uint mouseData, dwFlags, time; public IntPtr dwExtraInfo; }
        [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk, wScan; public uint dwFlags, time; public IntPtr dwExtraInfo; }
        [StructLayout(LayoutKind.Explicit)] struct INPUTUNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
        [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public INPUTUNION u; }
        [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint count, INPUT[] inputs, int size);
        [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code, uint mapType);

        // Keys Windows treats as "extended" (arrows, Home/End, Insert/Delete, Windows keys, media keys ...).
        static bool IsExtended(ushort vk) {
            return (vk >= 0x21 && vk <= 0x28) || vk == 0x2D || vk == 0x2E || vk == 0x5B || vk == 0x5C
                || vk == 0x6F || vk == 0x90 || (vk >= 0xA6 && vk <= 0xB7);
        }

        static INPUT Key(ushort vk, bool up) {
            INPUT input = new INPUT();
            input.type = 1; // keyboard
            input.u.ki.wVk = vk;
            input.u.ki.wScan = (ushort)MapVirtualKey(vk, 0);
            input.u.ki.dwFlags = (up ? 2u : 0u) | (IsExtended(vk) ? 1u : 0u);
            return input;
        }

        // Holds the keys down in order, then lets go in reverse order. Returns true if Windows took them all.
        public static bool Press(ushort[] keys) {
            INPUT[] inputs = new INPUT[keys.Length * 2];
            for (int i = 0; i < keys.Length; i++) inputs[i] = Key(keys[i], false);
            for (int i = 0; i < keys.Length; i++) inputs[keys.Length + i] = Key(keys[keys.Length - 1 - i], true);
            return SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT))) == inputs.Length;
        }
    }

    [ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioEndpointVolume {
        [PreserveSig] int RegisterControlChangeNotify(IntPtr notify);
        [PreserveSig] int UnregisterControlChangeNotify(IntPtr notify);
        [PreserveSig] int GetChannelCount(out uint count);
        [PreserveSig] int SetMasterVolumeLevel(float levelDb, ref Guid context);
        [PreserveSig] int SetMasterVolumeLevelScalar(float level, ref Guid context);
        [PreserveSig] int GetMasterVolumeLevel(out float levelDb);
        [PreserveSig] int GetMasterVolumeLevelScalar(out float level);
        [PreserveSig] int SetChannelVolumeLevel(uint channel, float levelDb, ref Guid context);
        [PreserveSig] int SetChannelVolumeLevelScalar(uint channel, float level, ref Guid context);
        [PreserveSig] int GetChannelVolumeLevel(uint channel, out float levelDb);
        [PreserveSig] int GetChannelVolumeLevelScalar(uint channel, out float level);
        [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid context);
        [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
    }

    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDevice {
        [PreserveSig] int Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object iface);
    }

    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDeviceEnumerator {
        [PreserveSig] int EnumAudioEndpoints(int dataFlow, int stateMask, out IntPtr devices);
        [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice device);
    }

    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumerator { }

    public static class Audio {
        static IAudioEndpointVolume Speakers() {
            IMMDeviceEnumerator enumerator = (IMMDeviceEnumerator)new MMDeviceEnumerator();
            IMMDevice device;
            // 0 = playback devices, 1 = "multimedia" default device (the one in the volume pop-up)
            Marshal.ThrowExceptionForHR(enumerator.GetDefaultAudioEndpoint(0, 1, out device));
            Guid iid = typeof(IAudioEndpointVolume).GUID;
            object endpoint;
            Marshal.ThrowExceptionForHR(device.Activate(ref iid, 23, IntPtr.Zero, out endpoint));
            return (IAudioEndpointVolume)endpoint;
        }
        public static int GetVolume() {
            float level;
            Marshal.ThrowExceptionForHR(Speakers().GetMasterVolumeLevelScalar(out level));
            return (int)Math.Round(level * 100);
        }
        public static void SetVolume(int percent) {
            Guid context = Guid.Empty;
            float level = Math.Max(0, Math.Min(100, percent)) / 100f;
            Marshal.ThrowExceptionForHR(Speakers().SetMasterVolumeLevelScalar(level, ref context));
        }
        public static bool GetMute() {
            bool mute;
            Marshal.ThrowExceptionForHR(Speakers().GetMute(out mute));
            return mute;
        }
        public static void SetMute(bool mute) {
            Guid context = Guid.Empty;
            Marshal.ThrowExceptionForHR(Speakers().SetMute(mute, ref context));
        }
    }
}
'@

function Initialize-Helpers {
    if (-not ('HomeVoicePc.Win32' -as [type])) {
        Add-Type -TypeDefinition $helperSource -Language CSharp
    }
}

# ---------------------------------------------------------------------------
# Part 1: MPC (MPC-BE and MPC-HC)
# ---------------------------------------------------------------------------
# These are the same command numbers MPC's own menu items send. Taken from the
# MPC-BE and MPC-HC source code (file resource.h); both use the same numbers.
# Careful: PowerShell ignores upper/lower case in variable names. This table
# used to be called $MPC, and a list of windows called $mpc silently replaced
# it, so fullscreen sent command number 0 (which MPC ignores).
$MpcIds = @{
    Play       = 887   # "Play": only starts playback, never pauses
    Pause      = 888   # "Pause": only pauses, never starts playback
    NextFile   = 920   # "Next file"
    PrevFile   = 919   # "Previous file"
    NextChapter = 922  # "Next": next chapter; with no (more) chapters MPC opens the next file
    Fullscreen = 830   # "Fullscreen" (switches it on or off)
}
$WM_COMMAND = 0x0111

function Get-MpcWindows {
    @(Get-Process -Name 'mpc-be64', 'mpc-be', 'mpc-hc64', 'mpc-hc' -ErrorAction SilentlyContinue |
        Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero })
}

function Send-MpcCommand($Process, [int]$CommandId) {
    # A missing number turns into 0. MPC ignores 0, but PostMessage still says
    # "sent", so the log would claim success. Refuse it instead.
    if ($CommandId -le 0) { throw "internal error: no MPC command number" }
    Initialize-Helpers
    return [HomeVoicePc.Win32]::PostMessage($Process.MainWindowHandle, $WM_COMMAND, [IntPtr]$CommandId, [IntPtr]::Zero)
}

function Test-MpcFullscreen($Process) {
    Initialize-Helpers
    return [HomeVoicePc.Win32]::CoversMonitor($Process.MainWindowHandle)
}

# Sends one command to the first MPC window. Returns $false if MPC is not open.
function Invoke-MpcCommand([string]$Label, [int]$CommandId) {
    $mpc = @(Get-MpcWindows)
    if ($mpc.Count -eq 0) {
        Write-Output "${Label}: MPC is not open."
        return
    }
    $p = $mpc[0]
    if (Send-MpcCommand $p $CommandId) {
        Write-Output "${Label}: done in MPC ($($p.ProcessName))"
    }
    else {
        Write-Output "${Label}: could not reach MPC ($($p.ProcessName))"
        $script:failed = $true
    }
}

function Set-MpcFullscreen([bool]$On) {
    $label = if ($On) { 'fullscreen-on' } else { 'fullscreen-off' }
    $mpc = @(Get-MpcWindows)
    if ($mpc.Count -eq 0) {
        Write-Output "${label}: MPC is not open."
        return
    }
    if ((Test-MpcFullscreen $mpc[0]) -eq $On) {
        Write-Output "${label}: already $(if ($On) { 'fullscreen' } else { 'not fullscreen' })."
        return
    }
    Invoke-MpcCommand $label $MpcIds.Fullscreen
}

# ---------------------------------------------------------------------------
# Part 2: Windows media controls (Spotify, browsers, ...)
# ---------------------------------------------------------------------------
# Windows media controls only offer "async" calls (they answer later).
# Wait-WinRt lets PowerShell wait for the answer.
function Wait-WinRt($Operation, [Type]$ResultType) {
    $task = $script:asTaskGeneric.MakeGenericMethod($ResultType).Invoke($null, @($Operation))
    if (-not $task.Wait(5000)) { throw 'Windows media controls did not answer within 5 seconds.' }
    return $task.Result
}

function Get-MediaSessionManager {
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    $script:asTaskGeneric = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
        $_.Name -eq 'AsTask' -and
        $_.GetParameters().Count -eq 1 -and
        $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
    } | Select-Object -First 1
    $managerType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
    $script:propertiesType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType = WindowsRuntime]
    return Wait-WinRt ($managerType::RequestAsync()) $managerType
}

function Test-Playing($Session) {
    return $Session.GetPlaybackInfo().PlaybackStatus -eq 'Playing'
}

# ---------------------------------------------------------------------------
# Commands
# ---------------------------------------------------------------------------
function Invoke-Status {
    Write-Output 'status:'
    $found = 0
    foreach ($p in Get-MpcWindows) {
        Write-Output "  MPC ($($p.ProcessName)): open (cannot tell if playing) - $($p.MainWindowTitle)"
        $found++
    }
    try {
        # Each "session" is one app that told Windows it plays media.
        foreach ($s in @((Get-MediaSessionManager).GetSessions())) {
            $title = ''
            try {
                $info = Wait-WinRt ($s.TryGetMediaPropertiesAsync()) $script:propertiesType
                if ($info.Title) { $title = " - $($info.Artist) - $($info.Title)" }
            }
            catch { }
            Write-Output "  $($s.SourceAppUserModelId): $($s.GetPlaybackInfo().PlaybackStatus)$title"
            $found++
        }
    }
    catch {
        Write-Output "  Windows media controls: ERROR $($_.Exception.Message)"
        $script:failed = $true
    }
    if ($found -eq 0) { Write-Output '  no media apps found.' }
}

function Invoke-State {
    Initialize-Helpers
    $mpc = @(Get-MpcWindows)
    $state = [ordered]@{ volume = $null; muted = $null; mpcOpen = ($mpc.Count -gt 0); mpcFullscreen = $false }
    try {
        $state.volume = [HomeVoicePc.Audio]::GetVolume()
        $state.muted = [HomeVoicePc.Audio]::GetMute()
    }
    catch { $script:failed = $true }
    if ($mpc.Count -gt 0) { $state.mpcFullscreen = Test-MpcFullscreen $mpc[0] }
    Write-Output ($state | ConvertTo-Json -Compress)
}

function Invoke-Pause {
    $done = 0
    foreach ($p in Get-MpcWindows) {
        if (Send-MpcCommand $p $MpcIds.Pause) {
            Write-Output "pause: paused MPC ($($p.ProcessName))"
            $done++
        }
        else {
            Write-Output "pause: could not reach MPC ($($p.ProcessName))"
            $script:failed = $true
        }
    }
    try {
        foreach ($s in @((Get-MediaSessionManager).GetSessions())) {
            if (-not (Test-Playing $s)) { continue }
            if (Wait-WinRt ($s.TryPauseAsync()) ([bool])) {
                Write-Output "pause: paused $($s.SourceAppUserModelId)"
                $done++
            }
            else {
                Write-Output "pause: $($s.SourceAppUserModelId) refused to pause"
                $script:failed = $true
            }
        }
    }
    catch {
        Write-Output "pause: Windows media controls ERROR $($_.Exception.Message)"
        $script:failed = $true
    }
    if ($done -eq 0 -and -not $script:failed) { Write-Output 'pause: nothing was playing.' }
}

function Invoke-Play {
    # MPC first: it is the player that matters most here.
    if (@(Get-MpcWindows).Count -gt 0) {
        Invoke-MpcCommand 'play' $MpcIds.Play
        return
    }
    try {
        $manager = Get-MediaSessionManager
        $sessions = @($manager.GetSessions())
        $playing = @($sessions | Where-Object { Test-Playing $_ })
        if ($playing.Count -gt 0) {
            Write-Output "play: already playing ($(($playing | ForEach-Object { $_.SourceAppUserModelId }) -join ', '))."
            return
        }
        # The "current" session is the one Windows shows in its media pop-up.
        $target = $manager.GetCurrentSession()
        if ($null -eq $target) {
            $target = $sessions | Where-Object { $_.GetPlaybackInfo().PlaybackStatus -eq 'Paused' } | Select-Object -First 1
        }
        if ($null -eq $target) {
            Write-Output 'play: no paused media app to resume.'
            return
        }
        if (Wait-WinRt ($target.TryPlayAsync()) ([bool])) {
            Write-Output "play: resumed $($target.SourceAppUserModelId)"
        }
        else {
            Write-Output "play: $($target.SourceAppUserModelId) refused to play"
            $script:failed = $true
        }
    }
    catch {
        Write-Output "play: Windows media controls ERROR $($_.Exception.Message)"
        $script:failed = $true
    }
}

function Invoke-MediaSkip([bool]$Next) {
    $label = if ($Next) { 'media-next' } else { 'media-previous' }
    try {
        $session = (Get-MediaSessionManager).GetCurrentSession()
        if ($null -eq $session) {
            Write-Output "${label}: no app in the Windows media pop-up."
            return
        }
        $operation = if ($Next) { $session.TrySkipNextAsync() } else { $session.TrySkipPreviousAsync() }
        if (Wait-WinRt $operation ([bool])) { Write-Output "${label}: done in $($session.SourceAppUserModelId)" }
        else {
            Write-Output "${label}: $($session.SourceAppUserModelId) refused"
            $script:failed = $true
        }
    }
    catch {
        Write-Output "${label}: Windows media controls ERROR $($_.Exception.Message)"
        $script:failed = $true
    }
}

function Invoke-Keys([string]$Codes) {
    Initialize-Helpers
    [UInt16[]]$keys = $Codes -split ',' | ForEach-Object { [UInt16]$_ }
    if ([HomeVoicePc.Keyboard]::Press($keys)) { Write-Output "keys: pressed $Codes" }
    else {
        Write-Output "keys: Windows blocked the key press $Codes (locked screen, or the window in front runs as administrator)"
        $script:failed = $true
    }
}

function Invoke-Volume([int]$Percent) {
    Initialize-Helpers
    [HomeVoicePc.Audio]::SetVolume($Percent)
    Write-Output "volume: set to $([HomeVoicePc.Audio]::GetVolume())%"
}

function Invoke-Mute([bool]$Mute) {
    Initialize-Helpers
    [HomeVoicePc.Audio]::SetMute($Mute)
    Write-Output "$(if ($Mute) { 'mute' } else { 'unmute' }): Windows sound is now $(if ([HomeVoicePc.Audio]::GetMute()) { 'muted' } else { 'not muted' })"
}

try {
    switch ($Command) {
        'status' { Invoke-Status }
        'state' { Invoke-State }
        'pause' { Invoke-Pause }
        'play' { Invoke-Play }
        'next' { Invoke-MpcCommand 'next' $MpcIds.NextFile }
        'previous' { Invoke-MpcCommand 'previous' $MpcIds.PrevFile }
        'next-chapter' { Invoke-MpcCommand 'next-chapter' $MpcIds.NextChapter }
        'mpc' { Invoke-MpcCommand "mpc $Value" ([int]$Value) }
        'media-next' { Invoke-MediaSkip $true }
        'media-previous' { Invoke-MediaSkip $false }
        'keys' { Invoke-Keys $Value }
        'fullscreen-on' { Set-MpcFullscreen $true }
        'fullscreen-off' { Set-MpcFullscreen $false }
        'volume' { Invoke-Volume ([int]$Value) }
        'mute' { Invoke-Mute $true }
        'unmute' { Invoke-Mute $false }
    }
}
catch {
    Write-Output "ERROR: $($_.Exception.Message)"
    $script:failed = $true
}
if ($script:failed) { exit 1 }
exit 0
