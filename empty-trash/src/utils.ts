import { execFile } from "node:child_process";
import { UserFacingError } from "./types";

/** Extract error message from any error type. */
export function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return "Unknown error";
}

export interface RunResult {
  stdout: string;
  stderr: string;
}

export interface RunOptions {
  timeout?: number;
  /** Hint shown to the user when the binary is not installed. */
  installHint?: string;
}

/**
 * Promise wrapper around execFile (no shell, so arguments can never be
 * interpreted as shell syntax). Missing binaries become a UserFacingError
 * that tells the user what to install.
 */
export function run(
  file: string,
  args: string[],
  options: RunOptions = {},
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      {
        timeout: options.timeout ?? 30_000,
        maxBuffer: 16 * 1024 * 1024,
        windowsHide: true,
        encoding: "utf8",
      },
      (error, stdout, stderr) => {
        if (!error) {
          resolve({ stdout, stderr });
          return;
        }
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
          reject(
            new UserFacingError(
              `${file} not found`,
              options.installHint ??
                `The "${file}" command is required but is not installed or not in PATH.`,
            ),
          );
          return;
        }
        // Keep stderr: callers inspect it (e.g. permission errors).
        const enriched = error as Error & { stdout?: string; stderr?: string };
        enriched.stdout = stdout;
        enriched.stderr = stderr;
        reject(enriched);
      },
    );
  });
}