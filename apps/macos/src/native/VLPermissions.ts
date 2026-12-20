import { NativeModules } from 'react-native';

export type PermissionState = 'granted' | 'denied' | 'notRequired';

export interface PermissionStatus {
  accessibility: PermissionState;
  inputMonitoring: PermissionState;
  screenRecording?: PermissionState;
}

interface VLPermissionsNative {
  restartApp(): Promise<void>;
  getStatus(): Promise<PermissionStatus>;
  requestAccessibility(): Promise<PermissionStatus>;
  resetAccessibility(): Promise<PermissionStatus>;
  openSystemSettings(
    pane:
      | 'accessibility'
      | 'screenRecording'
      | 'inputMonitoring'
      | 'privacy'
      | 'notifications',
  ): void;
}

const native = NativeModules.VLPermissions as VLPermissionsNative;

export function restartApp(): Promise<void> {
  return native.restartApp();
}

export function getPermissionStatus(): Promise<PermissionStatus> {
  return native.getStatus();
}

/**
 * Shows the system Accessibility prompt on first call; afterwards deep-links
 * to System Settings instead of prompting repeatedly.
 */
export function requestAccessibility(): Promise<PermissionStatus> {
  return native.requestAccessibility();
}

/**
 * Removes ExileWorth's stale Accessibility entry (left by an older copy, it
 * shows as on but does not apply) and asks macOS again.
 */
export function resetAccessibility(): Promise<PermissionStatus> {
  return native.resetAccessibility();
}

export function openSystemSettings(
  pane:
    'accessibility' | 'screenRecording' | 'inputMonitoring' | 'privacy' | 'notifications',
): void {
  native.openSystemSettings(pane);
}
