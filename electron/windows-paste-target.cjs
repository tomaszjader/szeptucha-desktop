const { execFile } = require("node:child_process");

const foregroundScript = `
$ErrorActionPreference = 'Stop'
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class SzeptuchaForeground {
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);
}
'@
function Get-Target {
    $window = [SzeptuchaForeground]::GetForegroundWindow()
    if ($window -eq [IntPtr]::Zero) { return }
    [uint32]$owner = 0
    $thread = [SzeptuchaForeground]::GetWindowThreadProcessId($window, [ref]$owner)
    if ($thread -ne 0 -and $window -eq [SzeptuchaForeground]::GetForegroundWindow()) {
        return ('{0}:{1}:{2}' -f $window.ToInt64(), $owner, $thread)
    }
}
`;

function run(script, signal) {
  return new Promise((resolve, reject) => {
    execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-STA", "-Command", script],
      { windowsHide: true, signal, timeout: 8000 }, (error, stdout) => {
        if (signal?.aborted) reject(signal.reason);
        else if (error) reject(error);
        else resolve(stdout.trim());
      });
  });
}

const validTarget = target => typeof target === "string" && /^-?\d+:\d+:\d+$/.test(target);

async function captureTarget(signal) {
  try {
    const target = await run(foregroundScript + "\nGet-Target", signal);
    return validTarget(target) ? target : null;
  } catch {
    signal?.throwIfAborted();
    return null;
  }
}

async function sendKeys(action, signal, target) {
  signal?.throwIfAborted();
  if (!validTarget(target)) return false;
  const sequence = action === "copy" ? "^c" : "^v";
  const result = await run(foregroundScript + `
Add-Type -AssemblyName System.Windows.Forms
if ((Get-Target) -eq '${target}') {
    [System.Windows.Forms.SendKeys]::SendWait('${sequence}')
    'sent'
}
`, signal);
  return result === "sent";
}

module.exports = { captureTarget, sendKeys };
