// Push notifications, the notification chime and app installation, for every place the app runs:
//  - browsers and the installed web app (Web Push through the service worker, sw.js)
//  - the Android and iPhone apps (Capacitor's PushNotifications plugin, Firebase / APNs)
import { api, state, num } from './core.js';

const PUSH_KEY = 'vx-push'; // id of the user this device delivers push for
const TOKEN_KEY = 'vx-native-token';
const SOUND_KEY = 'vx-sound';
const VOLUME_KEY = 'vx-volume';
const NUDGE_KEY = 'vx-push-nudge';

export const isNative = () => window.Capacitor?.isNativePlatform?.() === true;
export const platform = () => (isNative() ? window.Capacitor.getPlatform() : 'web');
const plugin = () => window.Capacitor?.Plugins?.PushNotifications;
export const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isStandalone = () => isNative() || matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: window-controls-overlay)').matches || navigator.standalone === true;

// ------------------------------------------------------------------- chime
let audio = null;
let lastChime = 0;
export const soundOn = () => localStorage.getItem(SOUND_KEY) !== '0';
export const setSound = (on) => localStorage.setItem(SOUND_KEY, on ? '1' : '0');
export function volume() {
  const v = Number(localStorage.getItem(VOLUME_KEY) ?? 0.7);
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.7;
}
export const setVolume = (v) => localStorage.setItem(VOLUME_KEY, String(Math.min(1, Math.max(0, Number(v)))));

/** Plays the notification chime (at most once every 1.5 s, so a burst of notifications rings once). */
export function chime(force = false) {
  if (!force && (!soundOn() || Date.now() - lastChime < 1500)) return;
  lastChime = Date.now();
  audio ??= new Audio('assets/sounds/pms-chime.wav');
  audio.volume = volume();
  audio.currentTime = 0;
  audio.play().catch(() => {}); // browsers block sound until the page has been touched once
}

// ----------------------------------------------------------------- install
export const canInstall = () => Boolean(window.vxInstallPrompt) && !isStandalone();
export async function install() {
  const prompt = window.vxInstallPrompt;
  if (!prompt) return false;
  window.vxInstallPrompt = null;
  prompt.prompt();
  const { outcome } = await prompt.userChoice;
  document.dispatchEvent(new Event('vx-installable'));
  return outcome === 'accepted';
}
export function installHelp() {
  if (isNative()) return 'You are using the PMS app.';
  if (isStandalone()) return 'PMS is installed on this device.';
  if (isIOS()) return 'In Safari, tap the Share button, then “Add to Home Screen”.';
  if (/Android/i.test(navigator.userAgent)) return 'Open the browser menu (⋮) and tap “Install app” or “Add to Home screen”.';
  return 'Use the install icon at the right end of the address bar, or the browser menu → “Install PMS”.';
}

// -------------------------------------------------------------------- push
function b64uToBytes(text) {
  const pad = '='.repeat((4 - (text.length % 4)) % 4);
  const raw = atob((text + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

export function deviceLabel() {
  const ua = navigator.userAgent;
  const os = /Android/i.test(ua) ? 'Android' : isIOS() ? 'iPhone / iPad' : /Windows/i.test(ua) ? 'Windows' : /Mac/i.test(ua) ? 'Mac' : /Linux/i.test(ua) ? 'Linux' : 'device';
  if (isNative()) return `PMS app on ${os}`;
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  return `${browser} on ${os}${isStandalone() ? ' (installed)' : ''}`;
}

const nativeKind = () => (platform() === 'ios' ? 'apns' : 'fcm');

/** Can this device receive push, and if not, why not (in words for the person). */
export function pushSupport() {
  if (isNative()) {
    if (!plugin()) return { ok: false, reason: 'This version of the app cannot receive notifications. Update the app.' };
    if (!state.push?.[nativeKind()]) return { ok: false, reason: 'The server is not set up for app notifications yet. An admin needs to add the Firebase / Apple keys to the server’s .env file.' };
    return { ok: true };
  }
  if (!window.isSecureContext) return { ok: false, reason: 'Push notifications need the site to be opened over HTTPS.' };
  if (isIOS() && !isStandalone()) return { ok: false, reason: 'On iPhone and iPad, first add PMS to your Home Screen (Share → Add to Home Screen) and open it from there.' };
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return { ok: false, reason: 'This browser does not support push notifications.' };
  if (!state.push?.vapid) return { ok: false, reason: 'The server could not create its push keys. Check that PHP’s OpenSSL extension is enabled.' };
  if (Notification.permission === 'denied') return { ok: false, blocked: true, reason: 'Notifications are blocked for this site. Allow them in the browser’s site settings (the icon left of the address), then try again.' };
  return { ok: true };
}

export const pushWanted = () => Boolean(state.me) && localStorage.getItem(PUSH_KEY) === String(state.me.id);

function swReady() {
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise((_, reject) => setTimeout(() => reject(new Error('The notification service did not start. Reload the page and try again.')), 8000)),
  ]);
}

async function webSubscription(create) {
  const reg = await swReady();
  let sub = await reg.pushManager.getSubscription();
  const key = b64uToBytes(state.push.vapid);
  const current = sub?.options?.applicationServerKey ? new Uint8Array(sub.options.applicationServerKey) : null;
  if (sub && current && (current.length !== key.length || current.some((b, i) => b !== key[i]))) {
    await sub.unsubscribe();
    sub = null;
  }
  if (!sub && create) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  return sub;
}

async function registerWeb(sub) {
  const keys = sub.toJSON().keys || {};
  const r = await api('pushSubscribe', { kind: 'web', endpoint: sub.endpoint, p256dh: keys.p256dh, auth: keys.auth, label: deviceLabel() });
  state.push.devices = num(r.devices);
}

const handlers = { received: null };
/** Called when a push message arrives while the app is open. */
export const onPushMessage = (fn) => (handlers.received = fn);

let nativeListening = false;
function listenNative() {
  if (nativeListening || !plugin()) return;
  nativeListening = true;
  const P = plugin();
  P.addListener('registration', async (token) => {
    localStorage.setItem(TOKEN_KEY, token.value);
    try {
      const r = await api('pushSubscribe', { kind: nativeKind(), endpoint: token.value, label: deviceLabel() });
      state.push.devices = num(r.devices);
    } catch {
      /* retried on the next start */
    }
  });
  P.addListener('pushNotificationReceived', (n) => handlers.received?.(n?.data || {}));
  P.addListener('pushNotificationActionPerformed', (action) => {
    const url = String(action?.notification?.data?.url || '').replace(/^[^#]*/, '');
    if (url) location.hash = url;
  });
}

export async function enablePush() {
  const support = pushSupport();
  if (!support.ok) throw new Error(support.reason);
  if (isNative()) {
    const P = plugin();
    listenNative();
    let perm = await P.checkPermissions();
    if (perm.receive !== 'granted') perm = await P.requestPermissions();
    if (perm.receive !== 'granted') throw new Error('Notifications are turned off for PMS in your phone’s settings.');
    if (platform() === 'android') {
      await P.createChannel({
        id: 'pms_boards', name: 'Board notifications', description: 'Comments, mentions, assignments and due dates',
        importance: 5, visibility: 1, sound: 'pms_chime.wav', vibration: true, lights: true, lightColor: '#08777A',
      }).catch(() => {});
    }
    localStorage.setItem(PUSH_KEY, String(state.me.id));
    await P.register();
    return;
  }
  const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Notifications were not allowed. You can allow them later in the browser’s site settings.');
  await registerWeb(await webSubscription(true));
  localStorage.setItem(PUSH_KEY, String(state.me.id));
}

/** Stops push to this device. keepChoice: on sign-out, remember to resume when the same person signs in again. */
export async function disablePush(keepChoice = false) {
  if (!keepChoice) localStorage.removeItem(PUSH_KEY);
  if (isNative()) {
    const token = localStorage.getItem(TOKEN_KEY);
    if (token) await api('pushUnsubscribe', { kind: nativeKind(), endpoint: token }).catch(() => {});
    if (!keepChoice) {
      localStorage.removeItem(TOKEN_KEY);
      await plugin()?.unregister?.().catch(() => {});
    }
    return;
  }
  if (!('serviceWorker' in navigator)) return;
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  await api('pushUnsubscribe', { kind: 'web', endpoint: sub.endpoint }).catch(() => {});
  if (!keepChoice) await sub.unsubscribe().catch(() => {});
}

export async function pushActive() {
  if (!pushWanted()) return false;
  if (isNative()) return Boolean(localStorage.getItem(TOKEN_KEY));
  if (!pushSupport().ok || Notification.permission !== 'granted') return false;
  const reg = await navigator.serviceWorker.getRegistration();
  return Boolean(await reg?.pushManager.getSubscription());
}

/** Runs once when the app starts: re-registers this device and listens for push messages. */
export async function initDevice() {
  if (isNative()) {
    listenNative();
    if (pushWanted() && pushSupport().ok) {
      const perm = await plugin().checkPermissions();
      if (perm.receive === 'granted') plugin().register();
    }
    return;
  }
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.addEventListener('message', (e) => {
    const m = e.data || {};
    if (m.type === 'vx-push') handlers.received?.(m.data || {});
    else if (m.type === 'vx-open' && m.url) location.hash = m.url;
    else if (m.type === 'vx-resubscribe' && pushWanted()) webSubscription(true).then(registerWeb).catch(() => {});
  });
  // Subscriptions can change (browser updates, a new sign-in): send the current one to the server.
  if (pushWanted() && pushSupport().ok && Notification.permission === 'granted') {
    webSubscription(true).then(registerWeb).catch(() => {});
  }
}

/** Should the app offer to turn on notifications? (Once a week at most after "Not now".) */
export function shouldNudge() {
  if (pushWanted() || !pushSupport().ok) return false;
  if (!isNative() && Notification.permission === 'denied') return false;
  return Date.now() - num(localStorage.getItem(NUDGE_KEY)) > 7 * 86400000;
}
export const snoozeNudge = () => localStorage.setItem(NUDGE_KEY, String(Date.now()));
