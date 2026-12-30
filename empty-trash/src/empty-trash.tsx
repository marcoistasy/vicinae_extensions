import { Alert, confirmAlert, getPreferenceValues, showToast, Toast } from "@vicinae/api";
import { getDriver } from "./trash";
import { UserFacingError, type TrashPreferences } from "./types";
import { getErrorMessage } from "./utils";

function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

export default async function Command() {
  const prefs = getPreferenceValues<TrashPreferences>();

  let driver;
  try {
    driver = getDriver();
  } catch (error) {
    await showToast({
      style: Toast.Style.Failure,
      title: error instanceof Error ? "Unsupported platform" : "Empty Trash failed",
      message: getErrorMessage(error),
    });
    return;
  }

  // Confirmation: emptying the trash is irreversible, so it is on by default.
  if (prefs["confirm-before-empty"] !== false) {
    const confirmed = await confirmAlert({
      title: `Empty the ${driver.label}?`,
      message: "Every item in the trash will be permanently deleted. This cannot be undone.",
      primaryAction: { title: "Empty It", style: Alert.ActionStyle.Destructive },
    });
    if (!confirmed) return;
  }

  const toast = await showToast({
    style: Toast.Style.Animated,
    title: `Emptying ${driver.label}...`,
  });

  try {
    await driver.empty();
    toast.style = Toast.Style.Success;
    toast.title = `${driver.label} emptied`;
    toast.message = "All items were permanently deleted.";
    await toast.update();
  } catch (error) {
    console.error("Failed to empty trash:", error);
    if (error instanceof UserFacingError) {
      toast.style = Toast.Style.Failure;
      toast.title = error.title;
      toast.message = error.message;
    } else {
      toast.style = Toast.Style.Failure;
      toast.title = `Could not empty the ${driver.label}`;
      toast.message = getErrorMessage(error);
    }
    await toast.update();
  }
}