import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const record = JSON.parse(readFileSync(new URL('site44.json', import.meta.url), 'utf8'));

test('reviewed issue 44 snapshot, never a live grant', () => {
    assert.equal(createHash('sha256').update(JSON.stringify(record)).digest('hex'),
        'e76c4045cd0bc17ce73496d29b1d528e58e3b810f415927de0dd7120a9f31bf5');
    assert.equal(record.dispatch, false);
    assert.equal(record.integration, false);
});
test('exact coordinated files only', () => {
    assert.deepEqual([record.modify, record.add], [
        '.github/actions/announce-release/action.yml',
        '.github/actions/announce-release/announce-release.test.mjs'
    ]);
});
