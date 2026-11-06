// Prova il download dal link OneDrive con gli stessi metodi del server. Uso:
//   node tools/prova-onedrive.js "https://1drv.ms/x/c/...."
// Mostra solo l'esito di ogni metodo (nessun contenuto del file).
'use strict';
const { downloadOneDrive } = require('../lib/onedrive');
const officeCrypto = require('officecrypto-tool');
const link = process.argv[2] || process.env.ONEDRIVE_URL;
if (!link) { console.log('Uso: node tools/prova-onedrive.js "<link OneDrive>"'); process.exit(1); }
(async () => {
  try {
    const { buf, metodo } = await downloadOneDrive(link, (m) => console.log('  ' + m));
    console.log(`\nOK con "${metodo}": ${Math.round(buf.length / 1024)} KB, file ${officeCrypto.isEncrypted(buf) ? 'CIFRATO con password' : 'NON cifrato'}.`);
  } catch (e) { console.log('\nNESSUN METODO HA FUNZIONATO: ' + e.message); process.exit(2); }
})();
