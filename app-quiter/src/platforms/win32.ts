import type { AppTarget, Driver } from "../types";
import { UserFacingError } from "../types";
import { getErrorMessage, run } from "../utils";

/**
 * Every process that owns a visible top-level window. Lists in one PowerShell
 * call (spawning PowerShell is the slow part, so it is only done once).
 */
export const LIST_APPS_PS = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$apps = @(Get-Process | Where-Object { $_.MainWindowHandle -ne 0 } | ForEach-Object {
  $path = $null
  try { $path = $_.Path } catch {}
  [pscustomobject]@{ Id = $_.Id; Name = $_.ProcessName; Path = $path }
})
ConvertTo-Json -Compress -InputObject $apps
`;

interface RawWinApp {
  Id: number;
  Name: string;
  Path: string | null;
}

/** Windows PowerShell 5.1 emits a bare object for one result, so normalise to an array. */
export function parseWindowsApps(stdout: string): AppTarget[] {
  const text = stdout.trim();
  if (!text) return [];
  const parsed = JSON.parse(text) as RawWinApp | RawWinApp[];
  const list = Array.isArray(parsed) ? parsed : [parsed];

  // One app can own several windowed processes (e.g. browsers); group by name.
  const byName = new Map<string, AppTarget>();
  for (const item of list) {
    if (typeof item.Id !== "number" || !item.Name) continue;
    const existing = byName.get(item.Name.toLowerCase());
    if (existing) {
      existing.pids.push(item.Id);
    } else {
      byName.set(item.Name.toLowerCase(), {
        name: item.Name,
        pids: [item.Id],
        aliases: item.Path ? [item.Path] : [],
      });
    }
  }
  return [...byName.values()];
}

/** taskkill without /F posts WM_CLOSE, i.e. a normal "close window" request. */
function taskkill(app: AppTarget, force: boolean): Promise<unknown> {
  const args = [...(force ? ["/F", "/T"] : []), ...app.pids.flatMap((pid) => ["/PID", String(pid)])];
  return run("taskkill", args, { timeout: 10_000 });
}

export const windowsDriver: Driver = {
  label: "Windows",

  async listApps() {
    try {
      const { stdout } = await run(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", LIST_APPS_PS],
        {
          timeout: 20_000,
          installHint: "Windows PowerShell (powershell.exe) is required but was not found in PATH.",
        },
      );
      return parseWindowsApps(stdout);
    } catch (error) {
      throw error instanceof UserFacingError
        ? error
        : new UserFacingError("Could not list applications", getErrorMessage(error));
    }
  },

  async closeApps(apps) {
    // One taskkill per app, all started at once. Non-zero exits are expected
    // (windowless helpers) and are ignored; liveness is checked afterwards.
    await Promise.allSettled(apps.map((app) => taskkill(app, false)));
  },

  async forceApps(apps) {
    await Promise.allSettled(apps.map((app) => taskkill(app, true)));
  },
};
