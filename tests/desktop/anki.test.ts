import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strToU8, zipSync } from "fflate";
import { readApkg } from "../../desktop/anki.ts";

// Fixtures come from scripts/fixtures/anki-fixtures.mjs, in Anki's own table layouts.
const fixture = (name: string) => new Uint8Array(readFileSync(new URL("../fixtures/" + name, import.meta.url)));
const crt = 1_700_000_000, day = 86_400_000;

for (const [label, file] of [["older export (collection.anki2)", "anki-legacy.apkg"], ["Anki 2.1.50+ export (zstd collection.anki21b)", "anki-latest.apkg"]]) {
  test(`an Anki deck imports: ${label}`, () => {
    const deck = readApkg(fixture(file), "Biology.apkg");
    assert.equal(deck.name, "Cells", "named after its deck");
    assert.deepEqual(deck.cards.map(({ question, answer }) => [question, answer]), [
      ["What is the powerhouse of the cell?", "The mitochondria"],
      ["osmosis", "diffusion of water across a membrane"],
      ["diffusion of water across a membrane", "osmosis"],
      ["[…] build proteins; the Golgi apparatus ships them.", "Ribosomes build proteins; the Golgi apparatus ships them.\nWeek 3"],
      ["Ribosomes build proteins; the [organelle] ships them.", "Ribosomes build proteins; the Golgi apparatus ships them.\nWeek 3"],
      ["Label this cell:\n[picture: cell.png]", "Nucleus & membrane"],
    ]);
    // FSRS review history carries over; SM-2 history doesn't map, so that card starts as new and the person is told.
    assert.deepEqual(deck.cards[0].state, { due: crt * 1000 + 400 * day, stability: 14.2, difficulty: 6.3, reps: 5, lapses: 1, last: crt * 1000 + 388 * day });
    assert.equal(deck.cards.filter((c) => c.state).length, 1);
    assert.match(deck.warnings.join(" "), /1 card has Anki review history that doesn't carry over .* starts as new/);
    assert.equal(deck.media.length, 1);
    assert.equal(deck.media[0].name, "cell.png");
    assert.deepEqual([...deck.media[0].data.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
  });
}

test("bad, newer-only and huge decks say what is wrong", () => {
  assert.throws(() => readApkg(fixture("anki-stub-only.apkg")), /Support older Anki versions/);
  assert.throws(() => readApkg(new TextEncoder().encode("not a zip at all")), /isn't an Anki deck/);
  assert.throws(() => readApkg(new Uint8Array(250_000_001)), /over 250 MB/);
  const broken = fixture("anki-legacy.apkg").slice(0, 900);
  assert.throws(() => readApkg(broken), /isn't an Anki deck|damaged/);
});

/** An export in Anki's older layout with one basic card per deck path. */
function decksOf(paths: string[]) {
  const dir = mkdtempSync(join(tmpdir(), "anki-decks-")), db = new DatabaseSync(join(dir, "c.db"));
  try {
    db.exec(`create table col (id integer primary key, crt integer, models text, decks text);
      create table notes (id integer primary key, mid integer, tags text, flds text);
      create table cards (id integer primary key, nid integer, did integer, ord integer, type integer, queue integer, due integer, ivl integer, reps integer, lapses integer, odue integer, odid integer, data text);
      create table revlog (id integer primary key, cid integer);`);
    const basic = { id: "1001", name: "Basic", type: 0, flds: [{ name: "Front", ord: 0 }, { name: "Back", ord: 1 }], tmpls: [{ name: "Card 1", ord: 0, qfmt: "{{Front}}", afmt: "{{FrontSide}}<hr id=answer>{{Back}}" }] };
    db.prepare("insert into col values (1, ?, ?, ?)").run(crt, JSON.stringify({ 1001: basic }), JSON.stringify(Object.fromEntries(paths.map((name, i) => [i + 1, { name }]))));
    paths.forEach((name, i) => {
      db.prepare("insert into notes values (?, 1001, '', ?)").run(i + 1, `Question of ${name}\x1fAnswer`);
      db.prepare("insert into cards values (?, ?, ?, 0, 0, 0, 1, 0, 0, 0, 0, 0, '')").run(i + 1, i + 1, i + 1);
    });
  } finally { db.close(); }
  const bytes = zipSync({ "collection.anki2": new Uint8Array(readFileSync(join(dir, "c.db"))), media: strToU8("{}") });
  rmSync(dir, { recursive: true, force: true });
  return bytes;
}

test("BUG-312: two sub-decks with the same last name stay two sets, each named by its whole path", () => {
  const named = (paths: string[]) => { const deck = readApkg(decksOf(paths), "Term.apkg"); return { decks: deck.decks, cards: deck.cards.map((c) => [c.question, c.deck]) }; };
  assert.deepEqual(named(["Bio::Week 1", "Chem::Week 1", "Chem::Week 2"]), { decks: 3, cards: [
    ["Question of Bio::Week 1", "Bio / Week 1"], ["Question of Chem::Week 1", "Chem / Week 1"], ["Question of Chem::Week 2", "Week 2"],
  ] });
  assert.deepEqual(named(["Bio::Week 1", "Chem::week 1"]).decks, 2, "however they are capitalised");
});
