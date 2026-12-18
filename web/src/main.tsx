import { start } from './app';

// الخادم يخبرنا إن كان في وضع التجربة
fetch('/health').then((r) => r.json(), () => ({})).then((h) => start(h.demo === true));
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
