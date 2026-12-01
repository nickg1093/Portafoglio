// Test HTTP di sicurezza (senza browser): accesso negato in ogni modo senza dispositivo registrato.
const { spawn } = require('child_process');
const B = 'http://localhost:3998';
let pass = 0, fail = 0;
const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? 'OK   ' : 'FAIL ') + m); };
const req = (p, o = {}) => fetch(B + p, { redirect: 'manual', ...o });
const postJ = (p, body, h = {}) => req(p, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: B, ...h }, body: JSON.stringify(body || {}) });
async function waitForServer(server) {
  const until = Date.now() + 15000;
  while (Date.now() < until && server.exitCode === null) {
    const response = await req('/healthz', { signal: AbortSignal.timeout(1000) }).catch(() => null);
    if (response?.ok && (await response.text()) === 'ok') return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw Error('SECURITY_TEST_SERVER_UNAVAILABLE');
}
(async () => {
  const srv = spawn(process.execPath, ['-r', './test/mock.js', 'server.js'], { env: { ...process.env, PORT: 3998, DEV_INSECURE: '1', SETUP_CODE: 'codice-di-prova-lungo-123',
    LOCAL_XLSX: '/tmp/enc.xlsx', XLSX_PASSWORD: 'Prova!123' }, stdio: 'ignore' });
  try {
    await waitForServer(srv);
    let r = await req('/'); let t = await r.text();
    ok(r.status === 200 && t.includes('Entra con questo dispositivo') && !t.includes('app.js') && !/\d{2}\.\d{3}/.test(t), 'senza accesso: solo pagina di login, nessun dato né codice app');
    ok(/script-src 'self'/.test(r.headers.get('content-security-policy')) && r.headers.get('cache-control').includes('no-store'), 'intestazioni CSP e no-store');
    for (const p of ['/app.js', '/app.css', '/app.html', '/private/app.js', '/%2e%2e/private/app.js', '/server.js', '/package.json', '/.env', '/lib/passkeys.js', '/api/devices']) {
      r = await req(p); t = await r.text();
      ok(r.status !== 200 || !(t.includes('function render') || t.includes('.hero') || t.includes('require(')), `senza accesso ${p} → ${r.status}`);
    }
    r = await req('/api/data'); ok(r.status === 401, '/api/data senza accesso → 401');
    r = await req('/api/quote?isin=IE00B4L5Y983'); ok(r.status === 401, '/api/quote senza accesso → 401');
    r = await postJ('/api/simula', { tk: 'ENI', importo: 1000 }); ok(r.status === 401 || r.status === 302, '/api/simula senza accesso → negato');
    r = await req('/api/history?tk=SWDA'); ok(r.status === 401, '/api/history senza accesso → 401');
    r = await req('/api/data', { headers: { Cookie: 'sess=' + 'A'.repeat(43) } }); ok(r.status === 401, 'cookie inventato → 401');
    r = await postJ('/api/invite', {}); ok(r.status === 302 || r.status === 401, 'creare inviti senza accesso → negato');
    r = await postJ('/auth/register/options', { code: 'sbagliato' }); ok(r.status === 403, 'registrazione con codice sbagliato → 403');
    r = await postJ('/auth/register/options', { code: 'codice-di-prova-lungo-123' }, { Origin: 'https://evil.example' }); ok(r.status === 403, 'registrazione da altro sito (CSRF) → 403');
    r = await postJ('/auth/login/options', {}); const o = await r.json(); ok(r.status === 200 && o.challenge && o.userVerification === 'required', 'login: sfida con sblocco del dispositivo obbligatorio');
    r = await postJ('/auth/login/verify', { id: 'inventato', rawId: 'inventato', type: 'public-key', response: {} }); ok(r.status === 401, 'risposta passkey falsa → 401');
    let blocked = false;
    for (let i = 0; i < 6; i++) { r = await postJ('/auth/register/options', { code: 'x' + i }); if (r.status === 429) blocked = true; }
    r = await postJ('/auth/register/options', { code: 'codice-di-prova-lungo-123' }); ok(blocked && r.status === 429, 'dopo 5 errori: blocco anche con il codice giusto');
  } catch (e) { console.error(e); fail++; }
  srv.kill();
  console.log(`\n${pass} superati, ${fail} falliti`);
  process.exit(fail ? 1 : 0);
})();
