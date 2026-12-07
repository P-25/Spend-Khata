// The Android app's native side (android/.../SpendKhataPlugin.java). On the web every call is a no-op.
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export const isPhone = Capacitor.isNativePlatform();

export interface PhoneStatus {
  sms: boolean;
  notifications: boolean;
  /** SMS transactions or button taps waiting to be sent (offline or locked). */
  pending: number;
  signedIn: boolean;
  /** 7 / 8 / 9 pm "add today's missing payments" reminders. */
  reminders: boolean;
}

interface SpendKhataPlugin {
  configure(o: {
    restUrl: string;
    apiKey: string;
    token: string;
    accounts: { id: number; last: string }[];
    categories: Record<string, string>;
    buttons: number[];
  }): Promise<PhoneStatus>;
  clearSession(): Promise<void>;
  flush(): Promise<PhoneStatus>;
  getStatus(): Promise<PhoneStatus>;
  takeLaunchRoute(): Promise<{ route: string | null }>;
  requestSms(): Promise<PhoneStatus>;
  requestNotifications(): Promise<PhoneStatus>;
  openAppSettings(): Promise<void>;
  setReminders(o: { on: boolean }): Promise<PhoneStatus>;
  /** Saves to Downloads/Spend Khata (Android 10+); older phones get a share-only copy. */
  saveFile(o: { name: string; mime: string; data: string }): Promise<{ uri: string; where: string | null }>;
  shareFile(o: { uri: string; mime: string }): Promise<void>;
  openFile(o: { uri: string; mime: string }): Promise<void>;
  addListener(event: 'route', fn: (d: { route: string }) => void): Promise<PluginListenerHandle>;
}

export const native = registerPlugin<SpendKhataPlugin>('SpendKhata');
