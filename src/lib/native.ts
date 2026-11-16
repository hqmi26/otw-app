import { App } from '@capacitor/app';
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

/*
 * What the Android app needs that the website gets for free.
 *
 * The app carries its own pages and runs from https://localhost, so it has to be
 * told where the OTW server is. The website just uses its own address.
 * VITE_SERVER_URL points a test build somewhere else, such as a preview link.
 */

export const isNativeApp = Capacitor.isNativePlatform();

/**
 * The Android Auto car screen's map (android/.../car/CarMapSurface.java). It's a
 * second page inside the app, with no Capacitor of its own, so it's told by its address.
 */
export const isCarScreen = new URLSearchParams(window.location.search).has('car');

export const SERVER_URL: string = isNativeApp || isCarScreen
  ? (import.meta.env.VITE_SERVER_URL ?? 'https://otw-app-eoz.pages.dev')
  : window.location.origin;

/** A GPS fix from Android's trip service. */
export interface NativeFix {
  lng: number;
  lat: number;
  accuracy: number;
  /** Degrees from north, or null when Android doesn't know. */
  heading: number | null;
  /** metres per second, or null if unknown */
  speed: number | null;
}

/**
 * What Android does for a drive (android/.../OtwDrivePlugin.java): it speaks,
 * and during a trip it keeps reading the GPS with the screen off or another app
 * open. Only call these when `isNativeApp` is true.
 */
export const OtwDrive = registerPlugin<{
  /** Resolves when the line ends; `said` is false if it was cut off or couldn't be said. */
  speak(line: { text: string; lang: string }): Promise<{ said: boolean }>;
  stopSpeaking(): Promise<void>;
  /** Shows the trip notification and starts sending `fix` events. */
  startTrip(notice: { title: string; text: string }): Promise<void>;
  /** Changes the trip notification's words, e.g. to the next turn. Does nothing when no trip is running. */
  updateTrip(notice: { title: string; text: string }): Promise<void>;
  stopTrip(): Promise<void>;
  addListener(event: 'fix', heard: (fix: NativeFix) => void): Promise<PluginListenerHandle>;
}>('OtwDrive');

/**
 * Sign in with Google in the Android app (android/.../OtwGooglePlugin.java), through
 * Android's own account picker, because Google's web button can't work in an app.
 * Rejects with code CANCELLED when the person closes the picker.
 */
export const OtwGoogle = registerPlugin<{
  signIn(ask: { clientId: string; nonce: string }): Promise<{ credential: string }>;
}>('OtwGoogle');

if (isNativeApp || isCarScreen) {
  // Sends the app's /api calls to the server, so the code making them stays the same as on the website.
  const realFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const asked = new URL(input instanceof Request ? input.url : String(input), window.location.href);
    if (asked.origin !== window.location.origin || !asked.pathname.startsWith('/api/')) return realFetch(input, init);
    const url = `${SERVER_URL}${asked.pathname}${asked.search}`;
    return realFetch(input instanceof Request ? new Request(url, input) : url, init);
  };
}

if (isNativeApp) {
  // The phone's Back steps through OTW's screens, as it does in Chrome, and leaves from the first one.
  App.addListener('backButton', ({ canGoBack }) => {
    if (canGoBack) window.history.back();
    else App.minimizeApp();
  });
}
