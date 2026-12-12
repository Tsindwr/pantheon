import { createHash } from 'node:crypto';
import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const provenance = JSON.parse(readFileSync(join(root, 'provenance.json'), 'utf8'));
const names = ['@arkprotocol/protocol', '@arkprotocol/identity', '@arkprotocol/authorization'];
if (provenance.version !== '0.1.0-experimental.3' || provenance.productionQualified !== false ||
    provenance.packages.length !== names.length ||
    new Set(provenance.packages.map(p => p.name)).size !== names.length ||
    !names.every(n => provenance.packages.some(p => p.name === n))) {
  throw new Error('Unexpected release provenance');
}
for (const p of provenance.packages) {
  const expected = p.name.replace('@', '').replace('/', '-') + '-' + provenance.version + '.tgz';
  if (p.file !== expected || p.version !== provenance.version ||
      !/^[a-f0-9]{64}$/.test(p.sha256) || !/^sha512-[A-Za-z0-9+/]{86}==$/.test(p.integrity)) {
    throw new Error('Invalid artifact pin: ' + p.name);
  }
}

function checkFile(dir, p) {
  const path = join(dir, p.file);
  if (!lstatSync(path).isFile()) throw new Error('Not a regular archive: ' + p.file);
  const bytes = readFileSync(path);
  if (createHash('sha256').update(bytes).digest('hex') !== p.sha256 ||
      'sha512-' + createHash('sha512').update(bytes).digest('base64') !== p.integrity) {
    throw new Error('Archive integrity mismatch: ' + p.file);
  }
}

export function verifyArtifacts(dir = join(root, 'artifacts')) {
  for (const p of provenance.packages) checkFile(dir, p);
  return provenance.packages.length;
}

// An explicitly provided local distribution directory is the only source.
// Do not fetch, publish, overwrite a mismatched archive or import source code.
export function stageArtifacts(source, destination = join(root, 'artifacts')) {
  verifyArtifacts(source);
  mkdirSync(destination, { recursive: true });
  if (!lstatSync(destination).isDirectory()) throw new Error('Artifact directory must be a real directory');
  for (const p of provenance.packages) {
    const target = join(destination, p.file);
    if (existsSync(target)) checkFile(destination, p);
  }
  for (const p of provenance.packages) {
    const target = join(destination, p.file);
    if (!existsSync(target)) copyFileSync(join(source, p.file), target, constants.COPYFILE_EXCL);
  }
  return verifyArtifacts(destination);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const args = process.argv.slice(2);
    const count = args.length === 0 ? verifyArtifacts() :
      args.length === 2 && args[0] === '--stage' ? stageArtifacts(resolve(args[1])) :
      (() => { throw new Error('Usage: node verify-artifacts.mjs [--stage <archive-directory>]'); })();
    console.log('Verified ' + count + ' pinned ArkProtocol archives (SHA-256 and SHA-512)');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
