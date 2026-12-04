import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const ts = require('typescript');

const source = await readFile(new URL('../src/components/avatar/avatarService.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const { fetchExaminerLine } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);

const session = 'synthetic-session';
const token = 'synthetic-token';
const ndjson = events => events.map(event => JSON.stringify(event)).join('\n') + '\n';

function serve(body, { status = 200, fail = false } = {}) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    if (fail) throw new TypeError('network down');
    return new Response(body, { status, headers: { 'Content-Type': 'application/x-ndjson' } });
  };
  return calls;
}

test('asks the server for the moment only, with the session token', async () => {
  const calls = serve(ndjson([{ type: 'clip', url: '/api/avatar/media/pre_a.mp4?cap=x', text: 'Thank you.', audio_s: 0.8 }]));
  const clips = await fetchExaminerLine(session, token, 'lead');
  assert.equal(calls[0].url, `/api/avatar/sessions/${session}/line?moment=lead`);
  assert.equal(calls[0].init.headers.Authorization, `Bearer ${token}`);
  assert.equal(calls[0].init.method, undefined);
  assert.deepEqual(clips, [{ url: '/api/avatar/media/pre_a.mp4?cap=x', text: 'Thank you.', audio_s: 0.8 }]);
});

test('keeps every sentence of a two-sentence greeting in order', async () => {
  serve(ndjson([{ type: 'clip', url: '/api/avatar/media/a.mp4?cap=1', text: 'Hello.' },
                { type: 'clip', url: '/api/avatar/media/b.mp4?cap=2', text: "Let's begin." }]));
  const clips = await fetchExaminerLine(session, token, 'lead');
  assert.deepEqual(clips.map(clip => clip.text), ['Hello.', "Let's begin."]);
});

test('drops a clip that does not come from the avatar media route', async () => {
  serve(ndjson([{ type: 'clip', url: 'https://elsewhere.example/x.mp4', text: 'x' },
                { type: 'clip', url: '/api/avatar/media/ok.mp4?cap=1', text: 'ok' }]));
  assert.deepEqual((await fetchExaminerLine(session, token, 'farewell')).map(clip => clip.text), ['ok']);
});

test('a failure gives no clips instead of stopping the exam', async () => {
  serve(ndjson([{ type: 'clip', url: '/api/avatar/media/a.mp4?cap=1', text: 'a' }, { type: 'error', message: 'busy' }]));
  assert.deepEqual(await fetchExaminerLine(session, token, 'lead'), []);
  serve('{"detail":"ended"}', { status: 409 });
  assert.deepEqual(await fetchExaminerLine(session, token, 'farewell'), []);
  serve('', { fail: true });
  assert.deepEqual(await fetchExaminerLine(session, token, 'lead'), []);
});
