// The sure rule for a short series (lib/shortMatch.ts): what may move a one- or two-chapter series to another source with
// nobody looking. Each rule in the module's header has a case that fails without it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { authorsAgree, coreNames, searchTerm, shortTitle, shortVerdict, candidateRank } from '../src/lib/shortMatch';

const FOX = '(C90) Damashiuchi | Foul Play (THE IDOLM@STER CINDERELLA GIRLS) [English] =LWB=';

test('a gallery title names its works with the tags off', () => {
  assert.deepEqual(coreNames(FOX), ['damashiuchi', 'foulplay']);
  assert.equal(searchTerm(FOX), 'Damashiuchi');
  // A title that is all tags is searched as it is.
  assert.equal(searchTerm('[Abc]'), '[Abc]');
});

test('the title: same, by name with the tags off, similar, or not at all', () => {
  assert.equal(shortTitle('(C90) damashiuchi | FOUL PLAY (the idolm@ster cinderella girls) [english] =lwb=', { title: FOX }), 'same');
  assert.equal(shortTitle('[Circle (Artist)] Damashiuchi | Foul Play (THE IDOLM@STER) [English] [LWB]', { title: FOX }), 'name');
  assert.equal(shortTitle('Damashiuchi 2', { title: FOX }), 'similar');
  assert.equal(shortTitle('Something Else Entirely', { title: FOX }), null);
  // An other name counts as the title.
  assert.equal(shortTitle('Foul Play', { title: 'Damashiuchi', altTitles: ['Foul Play'] }), 'same');
});

test('authors agree on a shared name, say nothing when either is missing', () => {
  assert.equal(authorsAgree('Katase Minami', 'katase minami, desudesu'), true);
  assert.equal(authorsAgree('Katase Minami', 'Someone Else'), false);
  assert.equal(authorsAgree(null, 'Someone'), null);
  // A two-letter artist name is a name, matched whole: "yd" (HentaiFox's artist tag), never inside "Hydra".
  assert.equal(authorsAgree('yd', 'yd'), true);
  assert.equal(authorsAgree('yd', 'Hydra'), false);
});

const ours = { title: 'Katase Kachou wa Mazo doRei | Chief Katase, the Masochistic Slave', author: 'Katase Minami', numbers: [1] };

test('sure: the same title, alone on its source, one chapter each, the same author', () => {
  const v = shortVerdict(ours, { title: ours.title, author: 'Katase Minami', numbers: [1], alike: 1 });
  assert.deepEqual(v, { match: 'same', sure: true });
  // A one-shot's single number may differ between sites (1 here, 0 there): one chapter is one chapter.
  assert.equal(shortVerdict(ours, { title: ours.title, author: 'Katase Minami', numbers: [0], alike: 1 }).sure, true);
});

test('not sure: two of that title on the source', () => {
  assert.equal(shortVerdict(ours, { title: ours.title, author: 'Katase Minami', numbers: [1], alike: 2 }).doubt, 'several');
});

test('not sure: a different chapter count, or different numbers for two', () => {
  assert.equal(shortVerdict(ours, { title: ours.title, author: 'Katase Minami', numbers: [1, 2, 3], alike: 1 }).doubt, 'chapters');
  const two = { ...ours, numbers: [1, 2] };
  assert.equal(shortVerdict(two, { title: ours.title, author: 'Katase Minami', numbers: [1, 5], alike: 1 }).doubt, 'chapters');
  assert.equal(shortVerdict(two, { title: ours.title, author: 'Katase Minami', numbers: [2, 1], alike: 1 }).sure, true);
});

test('not sure: authors that contradict; a tags-off match needs them to agree', () => {
  assert.equal(shortVerdict(ours, { title: ours.title, author: 'Other Person', numbers: [1], alike: 1 }).doubt, 'author');
  const byName = { title: FOX, author: null, numbers: [1] };
  const theirs = { title: '[Circle] Damashiuchi | Foul Play [English]', numbers: [1], alike: 1 };
  assert.equal(shortVerdict(byName, { ...theirs, author: null }).doubt, 'author');
  assert.equal(shortVerdict({ ...byName, author: 'Circle' }, { ...theirs, author: 'circle' }).sure, true);
});

test('not sure: a short, common title with no author on either side', () => {
  const plain = { title: 'Love Panic', author: null, numbers: [1] };
  assert.equal(shortVerdict(plain, { title: 'Love Panic', author: null, numbers: [1], alike: 1 }).doubt, 'generic');
  assert.equal(shortVerdict({ ...plain, author: 'A Person' }, { title: 'Love Panic', author: 'A Person', numbers: [1], alike: 1 }).sure, true);
});

test('never for a long series or one with nothing listed: the numbering judges those', () => {
  assert.equal(shortVerdict({ ...ours, numbers: [1, 2, 3] }, { title: ours.title, author: 'Katase Minami', numbers: [1, 2, 3], alike: 1 }).doubt, 'long');
  assert.equal(shortVerdict({ ...ours, numbers: [] }, { title: ours.title, author: 'Katase Minami', numbers: [], alike: 1 }).sure, false);
});

test('sure candidates rank first, then by how the title matched', () => {
  const xs = [
    { sure: false, match: 'similar' as const },
    { sure: false, match: 'same' as const, doubt: 'chapters' as const },
    { sure: true, match: 'name' as const },
    { sure: false, match: 'same' as const, doubt: 'several' as const },
  ];
  assert.deepEqual([...xs].sort((a, b) => candidateRank(a) - candidateRank(b)).map((x) => `${x.sure}:${x.match}:${x.doubt ?? ''}`),
    ['true:name:', 'false:same:several', 'false:same:chapters', 'false:similar:']);
});
