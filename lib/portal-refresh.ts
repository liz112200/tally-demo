// The demo hosts both views on the same origin. The live apps are on
// separate origins, so both also check the server on return and while visible.
const channelName = 'tally-portal-change';
export function notifyPortal() {
  if (typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel(channelName);
  channel.postMessage('refresh');
  channel.close();
}

export function watchPortal(refresh: () => void) {
  let last = 0;
  const check = () => {
    if (document.hidden || Date.now() - last < 500) return;
    last = Date.now();
    refresh();
  };
  const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(channelName);
  if (channel)
    channel.onmessage = () => {
      last = 0;
      check();
    };
  const timer = window.setInterval(check, 15000);
  document.addEventListener('visibilitychange', check);
  window.addEventListener('focus', check);
  window.addEventListener('online', check);
  return () => {
    window.clearInterval(timer);
    channel?.close();
    document.removeEventListener('visibilitychange', check);
    window.removeEventListener('focus', check);
    window.removeEventListener('online', check);
  };
}
