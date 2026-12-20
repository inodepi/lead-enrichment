import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
const dir = fileURLToPath(new URL('..', import.meta.url));
const load = (f) => JSON.parse(fs.readFileSync(`${dir}/${f}`, 'utf8'));
const node = (j, name) => j.nodes.find((n) => n.name === name);
for (const f of ['01-csv-ingest-enrichment.json', '02-cold-email-sender.json', '03-reply-watcher-followups.json']) {
  const raw = fs.readFileSync(`${dir}/${f}`, 'utf8');
  assert.ok(raw.includes('YOUR_GOOGLE_SHEET_ID'), `${f} uses sheet placeholder`);
  const j = JSON.parse(raw);
  assert.ok(j.nodes.every((n) => !n.credentials), `${f} still has credentials`);
  assert.ok(!raw.includes('cachedResultUrl'), `${f} keeps cached Google URLs`);
}

const w1 = load('01-csv-ingest-enrichment.json');
const append = node(w1, 'Append Lead to LEADS').parameters.columns;
assert.equal(append.value['follow up 4'], 'Pending');
assert.equal(append.value['replied_fu4?'], 'No');
assert.ok(append.schema.some((s) => s.id === 'follow up 4'));
assert.ok(append.schema.some((s) => s.id === 'replied_fu4?'));

const w2 = load('02-cold-email-sender.json');
const capCode = node(w2, 'Cap & Pick Target').parameters.jsCode;
const evalCap = (rows) => {
  const fn = new Function('$input', 'Date', capCode);
  const RealDate = Date;
  const fixed = new RealDate('2026-12-02T15:00:00.000Z');
  class MockDate extends RealDate { constructor(...a) { super(...(a.length ? a : [fixed])); } }
  return fn({ all: () => rows.map((r) => ({ json: r })) }, MockDate);
};
const base = { 'Final status': 'Ready', 'Cold email sent': 'Pending', best_send_time: '2026-12-02T14:00:00.000Z' };
assert.equal(evalCap([base]).length, 1, 'one due row picked');
const sentToday = { ...base, 'Cold email sent': 'Sent', 'Final status': 'Active', last_contacted: '2026-12-02T10:00:00.000Z' };
assert.equal(evalCap([base, ...Array.from({ length: 24 }, () => sentToday)]).length, 1, '24 sent leaves one slot');
assert.equal(evalCap([base, ...Array.from({ length: 25 }, () => sentToday)]).length, 0, 'cap 25 blocks the next send');
const fu4Sent = { ...base, 'Final status': 'Active', 'Cold email sent': 'Sent', 'follow up 4': 'Sent', last_contacted: '2026-12-02T10:00:00.000Z' };
assert.equal(evalCap([base, ...Array.from({ length: 25 }, () => fu4Sent)]).length, 0, 'FU4 counts against cap');
assert.equal(node(w2, 'Send Cold Email').retryOnFail, undefined);
const c = w2.connections;
assert.equal(c['Send Cold Email'].main[0][0].node, 'Compute Next Follow-Up');
assert.equal(c['Compute Next Follow-Up'].main[0][0].node, 'Mark Delivered');
assert.equal(c['Mark Delivered'].main[0][0].node, 'Notify Cold Email Sent');
assert.equal(c['Notify Cold Email Sent'].main[0][0].node, 'Wait 10 Minutes');
assert.equal(c['Wait 10 Minutes'].main[0][0].node, 'Search Bounce');
assert.equal(c['Search Bounce'].main[0][0].node, 'Bounced?');
assert.deepEqual(c['Bounced?'].main.map((o) => o.map((x) => x.node)), [['Mark Bounced']]);

const w3 = load('03-reply-watcher-followups.json');
const analyzeCode = node(w3, 'Analyze Thread').parameters.jsCode;
const runAnalyze = (row, messageCount) => {
  const fn = new Function('$json', '$', analyzeCode);
  return fn({ messages: Array.from({ length: messageCount }, () => ({})) }, () => ({ item: { json: row } })).json;
};
const row = { CEO: 'Jane Doe', 'Company Name': 'Acme', 'best workflow to offer': 'Lead intake', email: 'jane@acme.com', timezone: 'America/New_York' };
let out = runAnalyze({ ...row, 'follow up 1': 'Pending', 'follow up 2': 'Pending', 'follow up 3': 'Pending', 'follow up 4': 'Pending' }, 1);
assert.equal(out.followup_number, 1); assert.equal(out.action, 'send'); assert.equal(out.expected_count, 1);
out = runAnalyze({ ...row, 'follow up 1': 'Sent', 'follow up 2': 'Sent', 'follow up 3': 'Sent', 'follow up 4': 'Pending' }, 4);
assert.equal(out.replied, false); assert.equal(out.expected_count, 4); assert.equal(out.followup_number, 4); assert.equal(out.action, 'send'); assert.match(out.body, /someone else/);
out = runAnalyze({ ...row, 'follow up 1': 'Sent', 'follow up 2': 'Sent', 'follow up 3': 'Sent', 'follow up 4': 'Pending' }, 5);
assert.equal(out.replied, true); assert.equal(out.replied_field, 'replied_fu3?'); assert.equal(out.action, 'reply');
out = runAnalyze({ ...row, 'follow up 1': 'Sent', 'follow up 2': 'Sent', 'follow up 3': 'Sent', 'follow up 4': 'Sent' }, 5);
assert.equal(out.action, 'complete'); assert.equal(out.replied_stage, 'Follow-Up 4'); assert.equal(out.replied_field, 'replied_fu4?');
out = runAnalyze({ ...row, 'follow up 1': 'Sent', 'follow up 2': 'Sent', 'follow up 3': 'Sent', 'follow up 4': 'Sent' }, 6);
assert.equal(out.action, 'reply'); assert.equal(out.replied_field, 'replied_fu4?');

const markSentCode = node(w3, 'Mark Follow-Up Sent').parameters.jsCode;
const rowSent = { ...row, 'follow up 1': 'Sent', 'follow up 2': 'Sent', 'follow up 3': 'Sent', 'follow up 4': 'Pending', followup_number: 4 };
const markSent = new Function('$json', '$', markSentCode)({ messages: [1, 2, 3, 4], replied: false, replied_stage: 'Follow-Up 3', replied_field: 'replied_fu3?', followup_number: 4, action: 'send', body: '', timezone: 'America/New_York' }, () => ({ item: { json: rowSent } })).json;
assert.equal(markSent['follow up 4'], 'Sent'); assert.equal(markSent['follow up 1'], 'Sent');

assert.ok(node(w3, 'Mark Replied').parameters.columns.value['replied_fu4?']);
assert.ok(node(w3, 'Update Follow-Up Row').parameters.columns.value['follow up 4']);
assert.equal(node(w3, 'Send Follow-Up').retryOnFail, undefined);
assert.match(node(w3, 'Cap & Filter Active').parameters.jsCode, /const cap = 25;/);
assert.match(node(w3, 'Cap & Filter Active').parameters.jsCode, /'follow up 4'/);
console.log('cold-outreach workflow checks passed');
