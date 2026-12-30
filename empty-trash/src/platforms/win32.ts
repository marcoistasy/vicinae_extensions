import { UserFacingError } from "../types";
import { getErrorMessage, run } from "../utils";

/**
 * Empty the Recycle Bin for every drive with a single PowerShell call.
 *
 * - `-Force` hides the confirmation prompt and ignores per-file errors.
 * - `-ErrorAction SilentlyContinue` on Clear-RecycleBin keeps going when a
 *   drive's bin is already empty or cannot be read.
 * - Afterwards every known $Recycle.Bin folder is verified to be empty, so a
 *   fully-emptied result is reported as success even if Clear-RecycleBin
 *   complained about an unreadable drive.
 */
const CLEAR_PS = `
$ErrorActionPreference = 'Continue'
try {
  Clear-RecycleBin -Force -ErrorAction SilentlyContinue
} catch {
  # Older PowerShell versions may not know the cmdlet; fall through to the
  # filesystem cleanup below, which covers every drive we can read.
}
$shell = New-Object -ComObject Shell.Application
foreach ($drive in [IO.DriveInfo]::GetDrives()) {
  if (-not $drive.IsReady) { continue }
  $recycleRoot = Join-Path $drive.RootFullName '$Recycle.Bin'
  if (-not (Test-Path -LiteralPath $recycleRoot)) { continue }
  try {
    $folder = $shell.Namespace($recycleRoot)
    if ($null -eq $folder) { continue }
    foreach ($item in @($folder.Items())) {
      Remove-Item -LiteralPath $item.Path -Force -Recurse -ErrorAction SilentlyContinue
    }
  } catch {
    # Drive we cannot read (permissions); verification below will catch real failures.
  }
}
# Report anything still left behind, one path per line (max 200).
$left = @()
foreach ($drive in [IO.DriveInfo]::GetDrives()) {
  if (-not $drive.IsReady) { continue }
  $recycleRoot = Join-Path $drive.RootFullName '$Recycle.Bin'
  if (-not (Test-Path -LiteralPath $recycleRoot)) { continue }
  try {
    $left += @(Get-ChildItem -LiteralPath $recycleRoot -Force -ErrorAction SilentlyContinue) |
      ForEach-Object { $_.FullName }
  } catch {}
  if ($left.Count -ge 200) { break }
}
if ($left.Count -gt 0) {
  Write-Output $left
  exit 2
}
exit 0
`;

interface PowerShellError extends Error {
  stdout?: string;
  stderr?: string;
}

function isPermissionError(text: string): boolean {
  return /access (is )?denied|unauthorized|not authorized|permission/i.test(text);
}

export async function emptyTrash(): Promise<void> {
  try {
    await run(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", CLEAR_PS],
      {
        timeout: 120_000,
        installHint: "Windows PowerShell (powershell.exe) is required but was not found in PATH.",
      },
    );
    // Success: the script exits non-zero (exit 2) when items remain, which
    // execFile surfaces as an error, so reaching here means the bins are empty.
  } catch (error) {
    const enriched = error as PowerShellError;
    const text = `${enriched.stderr ?? ""}\n${enriched.stdout ?? ""}`;
    if (isPermissionError(text)) {
      throw new UserFacingError(
        "Permission denied",
        "Windows refused to delete some Recycle Bin items. Close apps that may be using deleted files and try again.",
      );
    }
    if (error instanceof UserFacingError) throw error;
    throw new UserFacingError("Could not empty the Recycle Bin", getErrorMessage(error));
  }
}