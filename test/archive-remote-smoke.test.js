'use strict';
const assert=require('node:assert/strict'),crypto=require('node:crypto'),{smoke,config}=require('../tools/archive-remote-smoke');
(async()=>{
 const hex=crypto.randomBytes(32).toString('hex'),rev=n=>n.toString(16).padStart(40,'0');
 let revision=rev(1),bytes=null,n=1,writes=0;
 const transport={async read(){return {revision,bytes};},async publish(next,expected){if(expected!==revision)throw Error('ARCHIVE_REMOTE_CONFLICT');bytes=next;revision=rev(++n);writes++;return {revision};}};
 assert.throws(()=>config({PORTAFOGLIO_ARCHIVE_TEST_REPO:'owner/production',PORTAFOGLIO_ARCHIVE_TEST_TOKEN:'x',PORTAFOGLIO_ARCHIVE_TEST_KEY:hex}),/TEST_CONFIGURATION/);
 assert.equal((await smoke({transport,hex})).status,'pass');assert.equal(writes,2);
 await assert.rejects(()=>smoke({transport,hex}),/TEST_REPO_NOT_EMPTY/);assert.equal(writes,2);
 console.log('PASS: synthetic-only remote smoke procedure, startup, durable update, restart, stale conflict and no overwrite');
})().catch(e=>{console.error(e);process.exitCode=1;});
