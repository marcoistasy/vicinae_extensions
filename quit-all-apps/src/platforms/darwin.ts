import type { AppTarget, Driver } from "../types";
import { UserFacingError } from "../types";
import { getErrorMessage, run, signalApps } from "../utils";

/**
 * Lists every regular (non-background) application via System Events and
 * prints the result as JSON. `backgroundOnly: false` already hides daemons
 * and menu-bar agents; the shared exclusion list removes Finder, Dock, etc.
 */
export const LIST_APPS_JXA = `
const se = Application('System Events');
const ps = se.applicationProcesses.whose({ backgroundOnly: false });
const names = ps.name();
const ids = ps.bundleIdentifier();
const pids = ps.unixId();
JSON.stringify(names.map((name, i) => ({ name: name, bundleId: ids[i] || null, pid: pids[i] })));
`;

interface RawMacApp {
  name: string;
  bundleId: string | null;
  pid: number;
}

export function parseMacApps(stdout: string): AppTarget[] {
  const raw = JSON.parse(stdout.trim() || "[]") as RawMacApp[];
  return raw
    .filter((app) => typeof app.pid === "number" && app.name)
    .map((app) => ({
      name: app.name,
      pids: [app.pid],
      bundleId: app.bundleId ?? undefined,
    }));
}

function explainAppleScriptError(error: unknown): UserFacingError {
  const detail = getErrorMessage(error);
  const stderr = (error as { stderr?: string }).stderr ?? "";
  if (/-1743|not authori[sz]ed/i.test(`${detail} ${stderr}`)) {
    return new UserFacingError(
      "Automation permission needed",
      "Allow Vicinae to control System Events in System Settings → Privacy & Security → Automation, then run the command again.",
    );
  }
  return new UserFacingError("Could not list applications", detail);
}

/** Ask a single app to quit. AppleScript `quit` lets the app show its own save dialogs. */
async function quitOne(app: AppTarget): Promise<void> {
  const script = app.bundleId
    ? "tell application id (item 1 of argv) to quit"
    : "tell application (item 1 of argv) to quit";
  const value = app.bundleId ?? app.name;
  // The app identifier goes through argv, never string-interpolated into the script.
  await run(
    "osascript",
    ["-e", "on run argv", "-e", script, "-e", "end run", value],
    // A pending save dialog can stall `quit`; give up after 8s and leave the dialog for the user.
    { timeout: 8_000 },
  );
}

export const darwinDriver: Driver = {
  label: "macOS",

  async listApps() {
    try {
      const { stdout } = await run("osascript", ["-l", "JavaScript", "-e", LIST_APPS_JXA], {
        timeout: 15_000,
      });
      return parseMacApps(stdout);
    } catch (error) {
      throw error instanceof UserFacingError ? error : explainAppleScriptError(error);
    }
  },

  async closeApps(apps) {
    // One osascript per app, all started at once.
    await Promise.allSettled(apps.map(quitOne));
  },

  async forceApps(apps) {
    signalApps(apps, "SIGKILL");
  },
};
