type Widget = {
  render: (target: HTMLElement, options: Record<string, unknown>) => string;
  remove: (id: string) => void;
};
declare global { interface Window { turnstile?: Widget; studioTurnstileReady?: () => void } }
let loading: Promise<Widget> | undefined;

export function loadTurnstile() {
  if (!loading) loading = new Promise<Widget>((resolve,reject) => {
    const script = document.createElement('script');
    const fail = () => {
      loading = undefined;
      script.remove();
      reject(new Error('Allow challenges.cloudflare.com and retry the security check.'));
    };
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=studioTurnstileReady';
    script.async = true;
    script.onerror = fail;
    window.studioTurnstileReady = () => {
      const widget = window.turnstile;
      if (!widget) return fail();
      resolve(widget);
    };
    document.head.append(script);
  });
  return loading;
}

export function botCheck(action: 'login'|'feedback'|'offers'|'newsletter'|'inquiries'|'restore') {
  return new Promise<string>((resolve,reject) => {
    const dialog = document.createElement('dialog');
    dialog.className = 'sign-page';
    dialog.setAttribute('aria-label','Security check');
    const title = document.createElement('p');
    title.textContent = 'Checking your browser…';
    const box = document.createElement('div');
    const cancel = document.createElement('button');
    cancel.textContent = 'Cancel';
    cancel.className = 'btn-secondary';
    dialog.append(title,box,cancel);
    document.body.append(dialog);
    dialog.showModal();
    let id: string | undefined;
    function finish(value?: string, error = 'Security check failed. Please try again.') {
      if (!dialog.isConnected) return;
      clearTimeout(timeout);
      if (id !== undefined) window.turnstile?.remove(id);
      dialog.close();
      dialog.remove();
      if (value) resolve(value);
      else reject(new Error(error));
    }
    const timeout = window.setTimeout(() => finish(),120000);
    dialog.onkeydown = e => e.stopPropagation();
    dialog.oncancel = cancel.onclick = () => finish(undefined,'Security check cancelled.');
    loadTurnstile().then(widget => {
      if (!dialog.isConnected) return;
      id = widget.render(box,{
        sitekey:'0x4AAAAAAHLtfWdF_Z5lR2qv',action,theme:'auto',size:'flexible',
        callback:(token:string) => finish(token),
        'error-callback':() => { finish(); return true; },
        'expired-callback':() => finish(),
      });
    }).catch(err => finish(undefined,err.message));
  });
}
