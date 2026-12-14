// Repair proposals on Health's "Last night" strip (2026-12-08, lib/proposals.ts, components/HealthTriage.tsx): what the
// unattended nightly left for an OK instead of doing -- merges, deletes, renumbers -- each with Approve and Dismiss, and
// Approve all asking once; then what the decisions came to.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { join } from 'path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { outcomeText, proposalText, stripProposals, waitingText, type RepairProposal } from '../lib/proposals';
import { ProposalList } from '../components/HealthProposals';

const read = (f: string) => readFileSync(join(__dirname, '..', f), 'utf8');
const NOW = Date.parse('2026-12-08T09:00:00Z');
const ago = (h: number) => new Date(NOW - h * 3_600_000).toISOString();
const prop = (o: Partial<RepairProposal> = {}): RepairProposal => ({
  id: 'p1', runId: 'r1', check: 'duplicates', kind: 'merge', targets: {}, createdAt: ago(5), status: 'pending',
  summary: 'Merge “A” into “B”: its chapters move over and “A” is removed',
  summarySaid: { code: 'proposal.merge', params: { from: 'A', into: 'B' } }, ...o,
});
const noop = () => {};
const html = (pending: RepairProposal[], decided: RepairProposal[] = [], busy: string | null = null) =>
  renderToStaticMarkup(createElement(ProposalList, { pending, decided, busy, onApprove: noop, onDismiss: noop, onApproveAll: noop }));

test('the strip: pending oldest first, decided ones of the last day newest first, older ones gone', () => {
  const s = stripProposals([
    prop({ id: 'new', createdAt: ago(1) }),
    prop({ id: 'old', createdAt: ago(9) }),
    prop({ id: 'done', status: 'applied', decidedAt: ago(2) }),
    prop({ id: 'stale', status: 'stale', decidedAt: ago(1), result: { why: 'fixed' } }),
    prop({ id: 'yesterday', status: 'dismissed', decidedAt: ago(30) }),
  ], NOW);
  assert.deepEqual(s.pending.map((p) => p.id), ['old', 'new'], 'the order Approve all works in');
  assert.deepEqual(s.decided.map((p) => p.id), ['stale', 'done']);
  assert.deepEqual(stripProposals(null, NOW), { pending: [], decided: [] }, 'an older server: nothing');
});

test('each says what approving does in plain words, from its code, or the server\'s English when this build has none', () => {
  assert.equal(proposalText(prop()), 'Merge “A” into “B”: its chapters move over and “A” is removed');
  assert.equal(proposalText(prop({ summarySaid: { code: 'proposal.deleteOdd', params: { title: 'Walk', n: 2 } } })),
    'Delete 2 chapters with an impossible number from “Walk”');
  assert.equal(proposalText(prop({ summary: 'As sent', summarySaid: { code: 'proposal.unknownFuture' } })), 'As sent');
  assert.equal(waitingText(1), '1 change waits for your OK');
  assert.equal(waitingText(3), '3 changes wait for your OK');
  assert.equal(outcomeText(prop({ status: 'applied' })), 'Done');
  assert.match(outcomeText(prop({ status: 'stale', result: { why: 'expired' } })), /^Not needed any more · Nobody decided within 14 days/);
  assert.match(outcomeText(prop({ status: 'stale', result: { why: 'plan_changed' } })), /renumbering plan changed/);
  assert.match(outcomeText(prop({ status: 'failed' })), /could not be done/);
});

test('the list: N wait, each with its sentence, Approve and Dismiss; Approve all only for more than one', () => {
  const one = html([prop()]);
  assert.match(one, /data-proposals-waiting="1"/);
  assert.match(one, /1 change waits for your OK/);
  assert.match(one, /id="proposals"/, 'the push and the run\'s Needs you link here');
  assert.match(one, /data-proposal-approve="p1"[^>]*>Approve</);
  assert.match(one, /data-proposal-dismiss="p1"[^>]*>Dismiss</);
  assert.doesNotMatch(one, /data-proposals-approve-all/);
  const two = html([prop(), prop({ id: 'p2', kind: 'delete_twice', summarySaid: { code: 'proposal.deleteTwice', params: { title: 'Walk', n: 1 } } })]);
  assert.match(two, /2 changes wait for your OK/);
  assert.match(two, /data-proposals-approve-all[^>]*>Approve all</);
  assert.match(two, /Delete the later copy of 1 chapter saved twice in “Walk”; the complete copy stays/);
  assert.match(two, /asks before changes like these\. What you approve can be undone for two weeks\./, 'it says why it asks, and that it can be undone');
  // While a decision goes out, every key waits, and the one pressed says so.
  const busy = html([prop(), prop({ id: 'p2' })], [], 'p1');
  assert.match(busy, /data-proposal-approve="p1"[^>]*disabled=""[^>]*>Working…</);
  assert.match(busy, /data-proposal-dismiss="p2"[^>]*disabled=""/);
  assert.equal(html([], []), '', 'nothing to show: nothing drawn');
});

test('afterwards: what each decision came to', () => {
  const out = html([], [
    prop({ id: 'a', status: 'applied', decidedAt: ago(1) }),
    prop({ id: 'b', status: 'stale', decidedAt: ago(1), result: { why: 'gone' } }),
    prop({ id: 'c', status: 'failed', decidedAt: ago(1) }),
  ]);
  assert.match(out, /data-proposal-outcome="applied"[\s\S]*Done/);
  assert.match(out, /data-proposal-outcome="stale"[\s\S]*A series it was about is gone\./);
  assert.match(out, /data-proposal-outcome="failed"[\s\S]*text-red-200/);
  assert.doesNotMatch(out, /data-proposal-approve/);
});

test('the wiring: Approve and Dismiss ask nothing; Approve all confirms once; the routes; the strip shows without a run', () => {
  const own = read('components/HealthProposals.tsx');
  const tsx = read('components/HealthTriage.tsx');
  const wired = own.slice(own.indexOf('export function Proposals()'));
  assert.match(wired, /api\(`\/api\/admin\/repair\/proposals\/\$\{encodeURIComponent\(id\)\}\/\$\{what\}`, \{ method: 'POST', json: \{\} \}\)/);
  assert.match(wired, /'\/api\/admin\/repair\/proposals\/approve-all', \{ method: 'POST', json: \{ ids: pending\.map\(\(p\) => p\.id\) \} \}/);
  assert.equal(wired.match(/<ConfirmDialog/g)?.length, 1, 'one confirmation, for Approve all');
  assert.match(wired, /onApproveAll=\{\(\) => setAsking\(true\)\}/);
  assert.match(wired, /onApprove=\{\(id\) => void decide\(id, 'approve'\)\}/, 'a single Approve asks nothing');
  assert.match(own, /'\/api\/admin\/repair\/proposals\?limit=100'/);
  const strip = tsx.slice(tsx.indexOf('export function LastNightStrip'));
  assert.match(strip, /if \(!night && !anyProposals\) return null;/, 'proposals show even with no run to show');
  assert.match(strip, /<Proposals \/>/);
  assert.match(strip, /\.filter\(\(n\) => n\.check !== 'proposals'\)/, 'the Needs you line is not said twice');
});

test('phone rules hold for the proposals too: no motion, no text under 12 px, nothing that cannot wrap', () => {
  const tsx = read('components/HealthProposals.tsx');
  assert.doesNotMatch(tsx, /\b(transition|animate-[a-z]+|duration-\d+)\b/);
  assert.doesNotMatch(tsx, /text-\[(?:[0-9]|1[01])px\]|text-3xs/);
  assert.doesNotMatch(tsx, /\btruncate\b|whitespace-nowrap/);
});
