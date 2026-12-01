'use strict';
const assert=require('node:assert/strict'),crypto=require('node:crypto'),{smoke,config}=require('../tools/archive-remote-smoke');
(async()=>{
 const hex=crypto.randomBytes(32).toString('hex'),rev=n=>n.toString(16).padStart(40,'0');
 let revision=rev(1),bytes=null,n=1,writes=0;
 const transport={async read(){return {revision,bytes};},async publish(next,expected){if(expected!==revision)throw Error('ARCHIVE_REMOTE_CONFLICT');bytes=next;revision=rev(++n);writes++;return {revision};}};
 assert.throws(()=>config({PORTAFOGLIO_ARCHIVE_TEST_REPO:'owner/production',PORTAFOGLIO_ARCHIVE_TEST_TOKEN:'x',PORTAFOGLIO_ARCHIVE_TEST_KEY:hex}),/TEST_CONFIGURATION/);
 const result=await smoke({transport,hex});
 assert.equal(result.status,'pass');assert.equal(result.prePublicationFailure,true);assert.equal(result.lostAcknowledgementRecovered,true);assert.equal(writes,3);
 await assert.rejects(()=>smoke({transport,hex}),/TEST_REPO_NOT_EMPTY/);assert.equal(writes,3);
 console.log('PASS: synthetic remote smoke, restart, stale writer, disconnected write and lost acknowledgement recovery');
})().catch(e=>{console.error(e);process.exitCode=1;});
