import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { scheduledSession } from '../scripts/scheduled-session.mjs';

test('fresh scheduled sessions confirm metadata, directory, model and deny tools before returning an ID', () => {
  const directory = mkdtempSync('/tmp/opencode/scheduled-session-');
  try {
    let body;
    const invoke = (command, args, options) => {
      assert.equal(command, 'opencode');
      assert.equal(options.cwd, directory);
      body = JSON.parse(args.at(-1));
      return { status: 0, stdout: JSON.stringify({ data: { id: 'ses_synthetic', metadata: body.metadata, location: body.location } }) };
    };
    assert.equal(scheduledSession({ directory, agent: 'synthetic', model: '9router/accurate', invoke }), 'ses_synthetic');
    assert.deepEqual(body.permissions, [{ action: '*', resource: '*', effect: 'deny' }]);
    assert.equal(body.metadata.openchamber.kind, 'scheduled');
    assert.deepEqual(body.model, { providerID: '9router', id: 'accurate' });
    assert.equal(JSON.parse(readFileSync(`${directory}/data/automation/sessions.json`)).length, 1);
    assert.throws(() => scheduledSession({ directory, agent: 'synthetic', model: '9router/accurate', invoke: () => ({ status: 0, stdout: '{"data":{"id":"ses_wrong"}}' }) }), /not confirmed/);
    assert.throws(() => scheduledSession({ directory, agent: 'synthetic', model: '9router/accurate', invoke: () => ({ status: 1 }) }), /creation failed/);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
