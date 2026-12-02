// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseIciciSms } from '../src/sms/icici.ts';

const fx = JSON.parse(readFileSync(new URL('./sms-fixtures.json', import.meta.url), 'utf8'));

for (const c of fx.cases) {
  test(c.name, () => {
    const got = parseIciciSms(c.sender, c.body, fx.myAccounts) as unknown as Record<string, unknown>;
    for (const [k, v] of Object.entries(c.expect)) assert.deepEqual(got[k], v, `${k} → ${JSON.stringify(got)}`);
  });
}
