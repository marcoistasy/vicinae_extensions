import { mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { UserFacingError } from "../types";
import { getErrorMessage, run } from "../utils";

/**
 * Empties the FreeDesktop.org Trash (~/.local/share/Trash) directly from Node:
 *
 * 1. `trash-empty` / `gio trash --empty` are tried first when available,
 *    because they honour the spec fully (including trash-info sidecars and
 *    desktop-environment integrations such as trash notifications).
 * 2. Otherwise the `files/` and `expunged/` folders are deleted from Node
 *    itself, which works on every conforming desktop without extra tools.
 *
 * The trash-info/*.trashinfo sidecars only describe files that still exist,
 * so wiping `files/`, `expunged/` and `info/` leaves a valid, empty trash.
 */
/** Returns true when a CLI tool successfully emptied the trash. */
async function tryCli(file: string, args: string[]): Promise<boolean> {
  try {
    await run(file, args, { timeout: 120_000 });
    return true;
  } catch (error) {
    // ENOENT: tool not installed — try the next strategy.
    return (error as NodeJS.ErrnoException).code === "ENOENT";
  }
}

async function emptyWithCli(): Promise<boolean> {
  // trash-empty is part of trash-cli.
  if (await tryCli("trash-empty", [])) return true;
  // gio ships with GLib and is present on most modern Linux desktops.
  return tryCli("gio", ["trash", "--empty"]);
}

async function removeDirIfPresent(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true });
}

/** Delete trash contents directly from the filesystem (no external tools). */
async function emptyWithNode(trashDir: string): Promise<void> {
  await Promise.all([
    removeDirIfPresent(join(trashDir, "files")),
    removeDirIfPresent(join(trashDir, "expunged")),
    removeDirIfPresent(join(trashDir, "info")),
  ]);
  // rm with force:true removes empty parents too, so recreate the layout.
  await Promise.all([
    mkdirSafe(join(trashDir, "files")),
    mkdirSafe(join(trashDir, "expunged")),
    mkdirSafe(join(trashDir, "info")),
  ]);
}

async function mkdirSafe(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
}

/** Count remaining entries in the trash `files/` directory (0 when unreadable/absent). */
async function countRemaining(trashDir: string): Promise<number> {
  try {
    return (await readdir(join(trashDir, "files"))).length;
  } catch {
    return 0;
  }
}

export async function emptyTrash(): Promise<void> {
  const trashDir = process.env.XDG_DATA_HOME
    ? join(process.env.XDG_DATA_HOME, "Trash")
    : join(process.env.HOME ?? process.env.USERPROFILE ?? "", ".local", "share", "Trash");

  const usedCli = await emptyWithCli();
  if (!usedCli) {
    try {
      await emptyWithNode(trashDir);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "EACCES" || code === "EPERM") {
        throw new UserFacingError(
          "Permission denied",
          `Could not delete items in ${trashDir}. Close apps that may be using those files and try again.`,
        );
      }
      throw new UserFacingError("Could not empty the Trash", getErrorMessage(error));
    }
  }

  // Verify: if items remain, something went wrong (or the desktop moved them
  // back, which does not happen in practice).
  const remaining = await countRemaining(trashDir);
  if (remaining > 0) {
    throw new UserFacingError(
      "Trash not fully emptied",
      `${remaining} item(s) could not be deleted from ${trashDir}. Check file permissions.`,
    );
  }
}