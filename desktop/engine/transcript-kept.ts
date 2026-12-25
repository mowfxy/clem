// The transcript's years, kept for good (migrations/041_transcript_kept.sql): what GUC shows can go away (it closes the
// transcript until the student's evaluations are in, or sends a year empty), what Clem read once does not. A sync puts a
// missing year back; the PC and the VPS worker give each other the years they have (vps/manager.ts).
import type { GucGrade } from "../../core/guc/types.ts";
import type { Db } from "./db.ts";

export type KeptYear = { username: string; year: string; grades: GucGrade[]; readAt: string };
const text = (grades: GucGrade[]) => JSON.stringify(grades.map((g) => [g.id, g.semester, g.code, g.name, g.hours, g.numeric, g.letter]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))));

export async function keptYears(db: Db, owner: string, username?: string): Promise<KeptYear[]> {
  return (await db.query<{ username: string; year: string; grades: GucGrade[]; read_at: Date }>("select username, year, grades, read_at from guc_transcript_kept where owner_id = $1 and ($2::text is null or username = $2) order by year", [owner, username?.toLowerCase() ?? null]))
    .map((r) => ({ username: r.username, year: r.year, grades: r.grades, readAt: new Date(r.read_at).toISOString() }));
}

/** The grades with the kept years they miss put back, or undefined when none is missing. A year counts as there when it
 *  has any grade, or when its grades are there without their year (read before years were tracked). */
export function withKeptYears(grades: GucGrade[], kept: KeptYear[]): GucGrade[] | undefined {
  const years = new Set(grades.map((g) => g.year)), ids = new Set(grades.map((g) => g.id));
  const back = kept.filter((k) => !years.has(k.year) && !k.grades.some((g) => ids.has(g.id))).flatMap((k) => k.grades.map((g) => ({ ...g, year: k.year })));
  return back.length ? [...grades, ...back] : undefined;
}

/** Keeps each year these grades hold, as they are now; a year they don't hold stays as it was. */
export async function keepYears(db: Db, owner: string, username: string, grades: GucGrade[], had: KeptYear[], at: Date) {
  const byYear = new Map<string, GucGrade[]>();
  for (const g of grades) if (g.year) byYear.set(g.year, [...(byYear.get(g.year) || []), g]);
  for (const [year, list] of byYear) {
    const was = had.find((k) => k.year === year);
    if (was && text(was.grades) === text(list)) continue;
    await put(db, owner, { username, year, grades: list, readAt: at.toISOString() });
  }
}
const put = (db: Db, owner: string, k: KeptYear) => db.query("insert into guc_transcript_kept (owner_id, username, year, grades, read_at) values ($1, $2, $3, $4::jsonb, $5) on conflict (owner_id, username, year) do update set grades = excluded.grades, read_at = excluded.read_at", [owner, k.username.toLowerCase(), k.year, JSON.stringify(k.grades), k.readAt]);

/** Years from the other side: the newer copy of each wins. The ones this side's grades miss show at once, quietly (they
 *  are in the latest snapshot too, so the next sync doesn't take them for new). */
export async function mergeYears(db: Db, owner: string, theirs: KeptYear[]): Promise<boolean> {
  const [account] = await db.query<{ username: string }>("select username from guc_account where owner_id = $1", [owner]);
  if (!account) return false;
  const username = account.username.toLowerCase();
  return db.tx(async (t) => {
    const mine = await keptYears(t, owner, username);
    for (const k of theirs) {
      if (k?.username?.toLowerCase() !== username || !/^20\d{2}\s*[-/]\s*20\d{2}$/.test(k.year) || !Array.isArray(k.grades) || !k.grades.length || !Date.parse(k.readAt)) continue;
      const have = mine.find((m) => m.year === k.year);
      if (!have || Date.parse(have.readAt) < Date.parse(k.readAt)) await put(t, owner, k);
    }
    const [snap] = await t.query<{ id: number; grades: GucGrade[] | null }>("select id, data -> 'grades' as grades from guc_snapshots where owner_id = $1 order by id desc limit 1", [owner]);
    const back = snap && withKeptYears(snap.grades || [], await keptYears(t, owner, username));
    if (!back) return false;
    await t.query("update guc_snapshots set data = jsonb_set(data, '{grades}', $2::jsonb) where id = $1", [snap.id, JSON.stringify(back)]);
    await saveGrades(t, owner, back);
    return true;
  });
}

/** Does a table hold exactly these rows (one array a column, the first its key)? */
export async function inTable(t: Db, owner: string, table: string, cols: Record<string, string>, values: unknown[][]) {
  const names = Object.keys(cols), [r] = await t.query<{ same: boolean }>(`select (select count(*) from ${table} where owner_id = $1) = cardinality($2::text[]) and not exists (
    select 1 from unnest(${names.map((n, i) => `$${i + 2}::${cols[n]}[]`).join(", ")}) as x(${names.join(", ")}) where not exists (
      select 1 from ${table} o where o.owner_id = $1 and o.${names[0]} = x.${names[0]} and (${names.map((n) => "o." + n).join(", ")}) is not distinct from (${names.map((n) => "x." + n).join(", ")}))) as same`, [owner, ...values]);
  return !!r?.same;
}
const gradeList = (grades: GucGrade[]) => JSON.stringify(grades.map((g) => [g.id, g.semester, g.code, g.name, g.hours, g.numeric, g.letter]));

/** The transcript's rows, replaced as a whole; left alone when they are what was there (`was`: the last snapshot's). */
export async function saveGrades(t: Db, owner: string, grades: GucGrade[], was?: GucGrade[]) {
  const rows = grades.filter((g, i) => grades.findIndex((x) => x.id === g.id) === i);
  const col = (f: (g: GucGrade) => unknown) => rows.map(f);
  if (was && gradeList(was) === gradeList(grades) && await inTable(t, owner, "guc_grades", { grade_id: "text", semester: "text", code: "text", name: "text", hours: "int", numeric_grade: "real", letter: "text" },
    [col((g) => g.id), col((g) => g.semester), col((g) => g.code), col((g) => g.name), col((g) => g.hours), col((g) => g.numeric), col((g) => g.letter)])) return;
  await t.query("delete from guc_grades where owner_id = $1", [owner]);
  await t.query("insert into guc_grades select $1::text, * from unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::int[], $7::real[], $8::text[]) on conflict do nothing",
    [owner, col((g) => g.id), col((g) => g.semester), col((g) => g.code), col((g) => g.name), col((g) => g.hours), col((g) => g.numeric), col((g) => g.letter)]);
}
