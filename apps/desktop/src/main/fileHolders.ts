import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)

// Windows refuses to rename over a file another handle holds, and says only EPERM. The
// Restart Manager is what installers ask to name the programs holding a file, so a log can
// say who kept a library from being written instead of leaving it to a guess.
const RESTART_MANAGER = `
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class SurcoHolders {
  [StructLayout(LayoutKind.Sequential)]
  struct FILETIME { public uint Low; public uint High; }
  [StructLayout(LayoutKind.Sequential)]
  struct RM_UNIQUE_PROCESS { public int dwProcessId; public FILETIME ProcessStartTime; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct RM_PROCESS_INFO {
    public RM_UNIQUE_PROCESS Process;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string strAppName;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string strServiceShortName;
    public int ApplicationType;
    public uint AppStatus;
    public uint TSSessionId;
    [MarshalAs(UnmanagedType.Bool)] public bool bRestartable;
  }
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)]
  static extern int RmStartSession(out uint handle, int flags, StringBuilder key);
  [DllImport("rstrtmgr.dll")]
  static extern int RmEndSession(uint handle);
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)]
  static extern int RmRegisterResources(uint handle, uint files, string[] names, uint apps, IntPtr unique, uint services, string[] serviceNames);
  [DllImport("rstrtmgr.dll")]
  static extern int RmGetList(uint handle, out uint needed, ref uint count, [In, Out] RM_PROCESS_INFO[] info, ref uint reasons);
  public static string Of(string path) {
    uint handle;
    int r = RmStartSession(out handle, 0, new StringBuilder(64));
    if (r != 0) return "RmStartSession " + r;
    try {
      r = RmRegisterResources(handle, 1, new string[] { path }, 0, IntPtr.Zero, 0, null);
      if (r != 0) return "RmRegisterResources " + r;
      uint needed = 0, count = 0, reasons = 0;
      r = RmGetList(handle, out needed, ref count, null, ref reasons);
      if (r == 0) return "nobody";
      if (r != 234) return "RmGetList " + r;
      RM_PROCESS_INFO[] info = new RM_PROCESS_INFO[needed];
      count = needed;
      r = RmGetList(handle, out needed, ref count, info, ref reasons);
      if (r != 0) return "RmGetList " + r;
      List<string> names = new List<string>();
      for (int i = 0; i < count; i++) names.Add(info[i].strAppName + " (pid " + info[i].Process.dwProcessId + ")");
      return String.Join(", ", names.ToArray());
    } finally {
      RmEndSession(handle);
    }
  }
}
'@
`

// The paths travel in an environment variable, never inside the script, so no character
// of a folder name can end a string or run as code (PowerShell also closes a quote at the
// typographic ’). "|" separates them, a character no Windows path can hold. Several
// paths share one PowerShell, because compiling the C# is most of the seconds an ask costs.
const PATHS_VARIABLE = 'SURCO_HOLDERS_PATHS'

export const HOLDERS_SCRIPT = `& {\n${RESTART_MANAGER}\n@($env:${PATHS_VARIABLE}.Split('|') | ForEach-Object { [System.IO.Path]::GetFileName($_) + ': ' + [SurcoHolders]::Of($_) }) -join '; '\n}`

export async function whoHolds(...paths: string[]): Promise<string | null> {
  if (process.platform !== 'win32') return null
  try {
    const { stdout } = await run(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-EncodedCommand',
        Buffer.from(HOLDERS_SCRIPT, 'utf16le').toString('base64'),
      ],
      {
        windowsHide: true,
        timeout: 15_000,
        env: { ...process.env, [PATHS_VARIABLE]: paths.join('|') },
      },
    )
    return stdout.trim()
  } catch (err) {
    return `unknown: ${(err as Error)?.message ?? String(err)}`
  }
}
