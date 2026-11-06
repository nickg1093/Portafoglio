'use strict';
const { startAuthentication, startRegistration, browserSupportsWebAuthn } = SimpleWebAuthnBrowser;
const $ = (id) => document.getElementById(id);
const showErr = (m) => { $('err').textContent = m; $('err').hidden = !m; };
const post = async (url, body) => {
  const r = await fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : '{}' });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.errore || 'Errore ' + r.status);
  return j;
};
const cancelled = (e) => e && (e.name === 'NotAllowedError' || e.name === 'AbortError');

if (!browserSupportsWebAuthn()) {
  showErr('Questo browser non supporta le passkey. Aggiornalo o usa Safari, Chrome o Edge recenti.');
  $('enter').disabled = true;
}

$('enter').addEventListener('click', async () => {
  showErr('');
  $('enter').disabled = true;
  try {
    const opts = await post('/auth/login/options');
    const resp = await startAuthentication({ optionsJSON: opts });
    await post('/auth/login/verify', resp);
    location.replace('/');
  } catch (e) {
    showErr(cancelled(e) ? 'Verifica annullata. Riprova.' : e.message);
  } finally { $('enter').disabled = false; }
});

$('register').addEventListener('click', async () => {
  showErr('');
  const code = $('code').value.trim();
  if (!code) { showErr('Inserisci il codice di registrazione.'); return; }
  $('register').disabled = true;
  try {
    const opts = await post('/auth/register/options', { code, name: $('name').value });
    const resp = await startRegistration({ optionsJSON: opts });
    const r = await post('/auth/register/verify', resp);
    $('pkval').value = 'PASSKEYS=' + r.passkeys;
    $('login').hidden = true;
    $('done').hidden = false;
  } catch (e) {
    showErr(cancelled(e) ? 'Registrazione annullata.' : e.message);
  } finally { $('register').disabled = false; }
});

$('copy').addEventListener('click', async () => {
  const v = $('pkval').value.replace(/^PASSKEYS=/, '');
  try { await navigator.clipboard.writeText(v); $('copy').textContent = 'Copiato'; } catch { $('pkval').select(); }
});
$('go').addEventListener('click', () => location.replace('/'));
