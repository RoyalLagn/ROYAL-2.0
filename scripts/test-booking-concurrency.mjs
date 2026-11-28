// Isolated local PostgreSQL only. Never point these fixture tests at a hosted project.
import {spawn} from 'node:child_process';
import assert from 'node:assert/strict';
const args=['-h','/tmp','-p','55439','-d','booking_release','-v','ON_ERROR_STOP=1','-At'];
const run=sql=>new Promise(resolve=>{const child=spawn('psql',[...args,'-c',sql]);let out='',err='';child.stdout.on('data',b=>out+=b);child.stderr.on('data',b=>err+=b);child.on('close',code=>resolve({code,out,err}));});
const vendor='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',owner='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const setup=await run(`insert into vendors(id,profile_id,business_name) values('${vendor}','${owner}','Concurrency fixture');`);assert.equal(setup.code,0,setup.err);
const claim=`select set_config('request.jwt.claim.role','authenticated',false),set_config('request.jwt.claim.sub','${owner}',false);`;
const book=(name,date)=>`select public.create_offline_booking('${vendor}','${name}','9876543210','${date}','Wedding','Service',10000,0,null)->>'id';`;
const results=await Promise.all([run(`begin;${claim}${book('Retry fixture','2027-07-01')}select pg_sleep(1);commit;`),run(`${claim}${book('Retry fixture','2027-07-01')}`)]);
for(const r of results)assert.equal(r.code,0,r.err);
const ids=results.map(r=>r.out.match(/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/g)?.at(-1));assert.ok(ids[0]);assert.equal(ids[0],ids[1],'simultaneous retries duplicated booking');
const conflicts=await Promise.all([run(`${claim}${book('First buyer','2027-07-02')}`),run(`${claim}${book('Second buyer','2027-07-02')}`)]);assert.equal(conflicts.filter(r=>r.code===0).length,1,'double-booked date');assert.ok(conflicts.find(r=>r.code!==0).err.includes('already reserved'));
console.log('PASS: real concurrent PostgreSQL connections — identical retries return one record; competing reservations admit exactly one booking.');
