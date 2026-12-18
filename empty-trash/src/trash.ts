import { emptyTrash as darwinEmptyTrash } from "./platforms/darwin";
import { emptyTrash as linuxEmptyTrash } from "./platforms/linux";
import { emptyTrash as windowsEmptyTrash } from "./platforms/win32";
import { UserFacingError } from "./types";

/** Which platform-specific emptying strategy is in use. */
export type TrashDriver = {
  /** Human-readable label used in feedback messages ("Trash", "Recycle Bin"). */
  label: string;
  empty(): Promise<void>;
};

export function getDriver(platform: NodeJS.Platform = process.platform): TrashDriver {
  switch (platform) {
    case "darwin":
      return { label: "Trash", empty: darwinEmptyTrash };
    case "win32":
      return { label: "Recycle Bin", empty: windowsEmptyTrash };
    case "linux":
      return { label: "Trash", empty: linuxEmptyTrash };
    default:
      throw new UserFacingError(
        "Unsupported platform",
        `Empty Trash supports macOS, Windows and Linux, but this system reports "${platform}".`,
      );
  }
}