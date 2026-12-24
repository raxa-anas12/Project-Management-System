import { $, toast } from './core.js';

const native = window.Capacitor?.isNativePlatform?.() === true;
if (native) document.documentElement.dataset.native = window.Capacitor.getPlatform();

// Installable web app: the service worker shows push notifications and an offline page.
if ('serviceWorker' in navigator && window.isSecureContext && !native) {
  navigator.serviceWorker.register('sw.js', { scope: './' }).catch(() => {});
}
// Keep the browser's install offer so the app can show its own "Install app" button.
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  window.vxInstallPrompt = e;
  document.dispatchEvent(new Event('vx-installable'));
});
window.addEventListener('appinstalled', () => {
  window.vxInstallPrompt = null;
  document.dispatchEvent(new Event('vx-installable'));
  toast('PMS is installed. Open it from your apps.', 'success');
});

const mode = document.body.dataset.mode;
if (mode === 'app') {
  import('./shell.js').then((m) => m.start()).catch((e) => {
    console.error(e);
    toast(e.message || 'Could not start the app.', 'error');
  });
} else if ($('.auth-form')) {
  import('./auth.js').then((m) => m.initAuth());
}
