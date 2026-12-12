import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, copyFileSync, readdirSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stageArtifacts, verifyArtifacts } from './verify-artifacts.mjs';
const source = fileURLToPath(new URL('./artifacts/', import.meta.url));
const fixture = () => mkdtempSync(join(tmpdir(), 'ptn-ark-'));
function temp(t) { const dir = fixture(); t.after(() => rmSync(dir, {recursive:true,force:true})); return dir; }
test('verified local archives', () => assert.equal(verifyArtifacts(source),3));
test('staging and repeated staging are safe', t => {
  const dest = temp(t);
  assert.equal(stageArtifacts(source,dest),3);
  assert.equal(stageArtifacts(source,dest),3);
});
test('missing archive denies verification and staging', t => {
  const empty = temp(t), dest = temp(t);
  assert.throws(() => verifyArtifacts(empty));
  assert.throws(() => stageArtifacts(empty,dest));
  assert.deepEqual(readdirSync(dest),[]);
});
test('altered source archive denied before any copy', t => {
  const input=temp(t), dest=temp(t);
  for (const file of readdirSync(source)) copyFileSync(join(source,file),join(input,file));
  const target=join(input,readdirSync(input)[0]);
  writeFileSync(target,Buffer.concat([readFileSync(target),Buffer.from([0])]));
  assert.throws(()=>stageArtifacts(input,dest),/integrity mismatch/);
  assert.deepEqual(readdirSync(dest),[]);
});
test('mismatched destination is preserved and staging denied', t => {
  const dest=temp(t), name=readdirSync(source)[0], target=join(dest,name);
  writeFileSync(target,'corrupted');
  assert.throws(()=>stageArtifacts(source,dest),/integrity mismatch/);
  assert.equal(readFileSync(target,'utf8'),'corrupted');
  assert.deepEqual(readdirSync(dest),[name]);
});
test('directory substituted for archive denied', t => {
  const dest=temp(t), name=readdirSync(source)[0];
  mkdirSync(join(dest,name));
  assert.throws(()=>stageArtifacts(source,dest),/Not a regular archive/);
});
