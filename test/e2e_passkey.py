# Test end-to-end in Chrome con autenticatore virtuale (simula impronta/Face ID/Windows Hello).
import subprocess, time, os, sys
from playwright.sync_api import sync_playwright
BASE = 'http://localhost:3996'
res = []
def ok(c, m): res.append(c); print(('OK   ' if c else 'FAIL ') + m)
def start(env_extra):
    env = dict(os.environ, PORT='3996', DEV_INSECURE='1', LOCAL_XLSX='/tmp/enc.xlsx', XLSX_PASSWORD='Prova!123', **env_extra)
    p = subprocess.Popen(['node', '-r', './test/mock.js', 'server.js'], env=env, stdout=open('/tmp/e2e.log', 'a'), stderr=subprocess.STDOUT)
    time.sleep(1.5); return p
def device(browser):
    ctx = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
    pg = ctx.new_page()
    cdp = ctx.new_cdp_session(pg); cdp.send('WebAuthn.enable')
    a = cdp.send('WebAuthn.addVirtualAuthenticator', {'options': {'protocol': 'ctap2', 'transport': 'internal', 'hasResidentKey': True,
        'hasUserVerification': True, 'isUserVerified': True, 'automaticPresenceSimulation': True}})
    return pg, cdp, a['authenticatorId']
SETUP = 'codice-di-prova-lungo-123'
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    srv = start({'SETUP_CODE': SETUP})
    phone, cdp1, _ = device(b)
    phone.goto(BASE)
    phone.screenshot(path='/tmp/pk_login.png')
    # 1) primo dispositivo con SETUP_CODE
    phone.fill('#code', SETUP); phone.fill('#name', 'iPhone'); phone.click('#register')
    phone.wait_for_selector('#done:not([hidden])', timeout=10000)
    val = phone.input_value('#pkval').replace('PASSKEYS=', '')
    ok(val.startswith('iPhone|') and val.count('|') == 3, 'primo dispositivo registrato con SETUP_CODE; valore PASSKEYS fornito')
    phone.screenshot(path='/tmp/pk_done.png')
    phone.click('#go'); phone.wait_for_selector('.hero', timeout=15000)
    ok(True, 'dopo la registrazione si entra nel portafoglio')
    # 2) SETUP_CODE non vale più
    intr, cdp2, _ = device(b)
    intr.goto(BASE); intr.click('summary'); intr.fill('#code', SETUP); intr.fill('#name', 'intruso'); intr.click('#register')
    intr.wait_for_selector('#err:not([hidden])', timeout=10000)
    ok('non valido' in intr.inner_text('#err'), 'SETUP_CODE rifiutato quando esiste già un dispositivo')
    # 3) dispositivo non registrato non entra
    intr.click('#enter'); time.sleep(2.5)
    ok(intr.locator('.hero').count() == 0 and not intr.is_hidden('#err'), 'dispositivo sconosciuto: accesso negato')
    # 4) logout e nuovo accesso con impronta
    phone.click('text=Esci'); phone.wait_for_selector('#enter', timeout=10000)
    phone.click('#enter'); phone.wait_for_selector('.hero', timeout=15000)
    ok(True, 'accesso con la passkey del dispositivo registrato')
    # 5) invito per un secondo dispositivo (PC)
    phone.click('[data-act=invite]'); phone.wait_for_selector('.invite .code', timeout=10000)
    code = phone.inner_text('.invite .code').strip()
    phone.screenshot(path='/tmp/pk_invite.png', full_page=True)
    pc, cdp3, pcid = device(b)
    pc.goto(BASE); pc.click('summary'); pc.fill('#code', code); pc.fill('#name', 'PC di casa'); pc.click('#register')
    pc.wait_for_selector('#done:not([hidden])', timeout=10000)
    val2 = pc.input_value('#pkval').replace('PASSKEYS=', '')
    ok(val2.count(';') == 1 and 'PC di casa|' in val2, 'secondo dispositivo registrato con codice d\'invito')
    pc.click('#go'); pc.wait_for_selector('.hero', timeout=15000)
    # 6) invito non riutilizzabile
    intr.goto(BASE); intr.click('summary'); intr.fill('#code', code); intr.fill('#name', 'x'); intr.click('#register')
    intr.wait_for_selector('#err:not([hidden])', timeout=10000)
    ok('non valido' in intr.inner_text('#err'), 'codice d\'invito già usato → rifiutato')
    srv.terminate(); srv.wait()
    # 7) riavvio del server: con PASSKEYS i dispositivi restano, SETUP_CODE disattivato
    srv = start({'SETUP_CODE': SETUP, 'PASSKEYS': val2})
    phone.goto(BASE)
    ok(phone.locator('.hero').count() == 0, 'dopo il riavvio la vecchia sessione non vale più')
    phone.click('#enter'); phone.wait_for_selector('.hero', timeout=15000)
    ok(True, 'dopo il riavvio il telefono entra con l\'impronta (PASSKEYS)')
    pc.goto(BASE); pc.click('#enter'); pc.wait_for_selector('.hero', timeout=15000)
    ok(True, 'dopo il riavvio anche il PC entra')
    intr.goto(BASE); intr.click('summary'); intr.fill('#code', SETUP); intr.fill('#name', 'x'); intr.click('#register')
    intr.wait_for_selector('#err:not([hidden])', timeout=10000)
    ok('non valido' in intr.inner_text('#err'), 'dopo il riavvio SETUP_CODE resta disattivato')
    # 8) stesso PC ma sblocco non verificato (nessuna impronta/PIN, solo presenza) → rifiutato
    pc.click('text=Esci'); pc.wait_for_selector('#enter', timeout=10000)
    cdp3.send('WebAuthn.setUserVerified', {'authenticatorId': pcid, 'isUserVerified': False})
    pc.click('#enter'); time.sleep(2.5)
    ok(pc.locator('.hero').count() == 0, 'passkey giusta ma senza impronta/PIN → accesso negato')
    phone.screenshot(path='/tmp/pk_app.png', full_page=True)
    # 9) pagine di consultazione: nessun errore JavaScript, contenuti del motore titoli presenti
    errs = []
    phone.on('pageerror', lambda e: errs.append(str(e)))
    for h, sel, txt, shot in [('#/t/BTPI-MAR28', 'h2', 'Struttura del titolo', 'btpi'), ('#/t/BTPV-OTT28', 'h2', 'Piano cedolare', 'btpv'),
                              ('#/t/OLO-OTT27', 'h2', 'Rendimento a scadenza', 'olo'), ('#/calendario', 'h1', 'Calendario', 'cal'), ('#/fisco', 'h2', 'Indici di inflazione', 'fisco')]:
        phone.goto(BASE + '/' + h); phone.wait_for_selector('.block', timeout=15000); time.sleep(0.6)
        ok(txt in phone.inner_text('#app'), f'pagina {h}: contiene "{txt}"')
        phone.screenshot(path=f'/tmp/v_{shot}.png', full_page=True)
    phone.goto(BASE + '/#/simula/acquisto/BTPI-MAR28'); phone.wait_for_selector('form', timeout=15000)
    ok(not errs, 'nessun errore JavaScript nelle pagine' + (': ' + '; '.join(errs) if errs else ''))
    srv.terminate(); b.close()
print(f"\n{sum(res)} superati, {len(res)-sum(res)} falliti"); sys.exit(0 if all(res) else 1)
