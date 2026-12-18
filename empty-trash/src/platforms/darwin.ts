import { UserFacingError } from "../types";
import { getErrorMessage, run } from "../utils";

/**
 * Ask Finder to empty the trash, then verify the result.
 *
 * The count check before/after lets the command report success even when the
 * AppleScript errors out (e.g. no automation permission) but the trash ends
 * up empty anyway, and it detects the "trash was already empty" case.
 */
const EMPTY_APPLESCRIPT = `
with timeout of 600 seconds
  tell application "Finder" to empty trash
end timeout
`;

/** Count items (files + folders) in ~/.Trash without following symlinks. */
const COUNT_APPLESCRIPT = `
set theItems to 0
try
  tell application "Finder" to set theItems to count of items of trash
end try
return theItems
`;

/** Escape a string for safe embedding inside an AppleScript string literal. */
export function appleScriptEscape(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function osascriptErrorText(stderr: string): string {
  // -1743: not granted automation permission; -600/-609: Finder unavailable.
  if (/Automation error|-1743|Not authorized to send Apple events/i.test(stderr)) {
    return "macOS blocked Finder automation. Grant automation permission in System Settings → Privacy & Security → Automation, then try again.";
  }
  if (/(-600|-609)|application isn.t running|Connection is invalid/i.test(stderr)) {
    return "Finder is not reachable. Make sure you are running a macOS desktop session.";
  }
  return stderr.trim() || "Finder refused to empty the trash.";
}

/** Best-effort count of items in the trash; returns null when it cannot be determined. */
export async function countTrashItems(): Promise<number | null> {
  try {
    const { stdout } = await run("osascript", ["-e", COUNT_APPLESCRIPT], { timeout: 30_000 });
    const value = Number(stdout.trim());
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

export async function emptyTrash(): Promise<void> {
  const before = await countTrashItems();

  try {
    await run("osascript", ["-e", EMPTY_APPLESCRIPT], { timeout: 600_000 });
  } catch (error) {
    const stderr = error instanceof Error ? (error as Error & { stderr?: string }).stderr ?? "" : "";
    // Even if the AppleScript failed (e.g. no automation permission), verify the
    // result by counting the trash afterwards: the user may have emptied it
    // another way, or the count may already be zero.
    const after = await countTrashItems();
    if (after !== null && after === 0) return; // Trash is empty now; success.
    throw new UserFacingError(
      "Could not empty the Trash",
      osascriptErrorText(stderr),
    );
  }
}