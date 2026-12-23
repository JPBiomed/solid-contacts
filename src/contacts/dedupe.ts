/**
 * Finding the same person twice, and merging them.
 *
 * Two people are the same when they share a LinkedIn profile or an id from an
 * import, or an email (Gmail's dots and +tags ignored) or phone number (its
 * last nine digits) *and* their names agree. The names matter: colleagues share
 * a switchboard and couples a landline, and a real address book is full of
 * both; matching on the number alone made them one person. An email shared
 * under two names, or a name alone, is only enough to *suggest* a merge.
 *
 * Merging only adds: whatever either side has is kept, and where both have a
 * single value (a company, a birthday) the one kept is the target's.
 */
import { composeName, displayName, fold, type Labeled, type Person } from "./model";

const GMAIL = /^(gmail|googlemail)\.com$/;

/** `Jane.Doe+news@GoogleMail.com` → `janedoe@gmail.com`; other domains only lower-cased. */
export function emailKey(email: string): string {
  const e = email.trim().toLowerCase();
  const at = e.lastIndexOf("@");
  if (at < 1) return e;
  const local = e.slice(0, at);
  const domain = e.slice(at + 1);
  if (GMAIL.test(domain)) return `${local.split("+")[0].replace(/\./g, "")}@gmail.com`;
  return e;
}

/**
 * The last nine digits: `+32 475 12 34 56`, `0032475123456` and `0475/12.34.56`
 * are the same Belgian mobile. Under six digits is not a phone number.
 */
export function phoneKey(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return digits.length < 6 ? "" : digits.slice(-9);
}

/** "Doe, Jane" and "jane doe" → "doe jane". */
export function nameKey(name: string): string {
  return fold(name).replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean).sort().join(" ");
}

/** Every key that says "this is the same person". */
export function keysOf(p: Person): string[] {
  return [
    ...p.emails.map((e) => `e:${emailKey(e.value)}`),
    ...p.phones.map((t) => phoneKey(t.value)).filter(Boolean).map((k) => `p:${k}`),
    ...(p.linkedin ? [`l:${p.linkedin}`] : []),
    ...p.externalIds.map((x) => `x:${x}`),
  ];
}

/** The words of someone's own name; none when all we have is a company, an email or a number. */
function nameWords(p: Person): string[] {
  const own = composeName(p) || (p.name.includes("@") || !/\p{L}/u.test(p.name) ? "" : p.name);
  return nameKey(own).split(" ").filter(Boolean);
}

/** Could be the same name: "Jane" and "Jane Doe", "J. Doe" and "Jane Doe". No name fits any. */
export function namesAgree(a: Person, b: Person): boolean {
  const [short, long] = [nameWords(a), nameWords(b)].sort((x, y) => x.length - y.length);
  const left = [...long];
  return short.every((w) => {
    const i = left.findIndex((x) => x === w || (w.length === 1 && x.startsWith(w)) || (x.length === 1 && w.startsWith(x)));
    if (i >= 0) left.splice(i, 1);
    return i >= 0;
  });
}

const isShared = (key: string) => /^[ep]:/.test(key);

export interface GroupOptions {
  /** Also the same full name. For suggestions. */
  byName?: boolean;
  /** Also one email under different names (Bob, Robert). For suggestions a person looks at. */
  loose?: boolean;
}

/** True when nobody in the group has a name that contradicts another's. */
export function groupAgrees(group: Person[]): boolean {
  return group.every((a, i) => group.slice(i + 1).every((b) => namesAgree(a, b)));
}

/** Groups people that are the same, transitively. Singletons are left out. */
export function duplicateGroups(people: Person[], { byName = true, loose = false }: GroupOptions = {}): Person[][] {
  const parent = people.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const members = people.map((p) => [p]);
  const owners = new Map<string, number[]>();
  const join = (i: number, j: number, always: boolean) => {
    const a = find(i);
    const b = find(j);
    if (a === b) return;
    // Everyone on both sides, not just these two: a nameless card with the
    // office number would otherwise chain two colleagues together.
    if (!always && !members[a].every((x) => members[b].every((y) => namesAgree(x, y)))) return;
    parent[a] = b;
    members[b].push(...members[a]);
  };
  people.forEach((p, i) => {
    const keys = keysOf(p);
    // A full name (two words or more) joins too; one word ("Marc") is too common.
    const n = nameKey(displayName(p));
    if (byName && n.includes(" ")) keys.push(`n:${n}`);
    for (const k of keys) {
      const always = !isShared(k) || (loose && k.startsWith("e:"));
      const known = owners.get(k) ?? [];
      for (const j of known) join(i, j, always);
      owners.set(k, [...known, i]);
    }
  });
  const groups = new Map<number, Person[]>();
  people.forEach((p, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), p]));
  return [...groups.values()].filter((g) => g.length > 1);
}

function addValues(into: Labeled[], from: Labeled[], key: (v: string) => string): Labeled[] {
  const out = [...into];
  const seen = new Set(out.map((x) => key(x.value) || x.value));
  for (const x of from) {
    const k = key(x.value) || x.value;
    if (x.value.trim() && !seen.has(k)) {
      seen.add(k);
      out.push(x);
    }
  }
  return out;
}

function addStrings(into: string[], from: string[], key: (v: string) => string = (v) => v.toLowerCase()): string[] {
  const out = [...into];
  const seen = new Set(out.map(key));
  for (const v of from) {
    if (v.trim() && !seen.has(key(v))) {
      seen.add(key(v));
      out.push(v);
    }
  }
  return out;
}

/** Only the lines `into` lacks, so importing the same file again leaves a note you edited alone. */
function mergeNotes(into: string, from: string): string {
  const has = new Set(into.split("\n").map((l) => l.trim()));
  const extra = from.split("\n").filter((l) => l.trim() && !has.has(l.trim())).join("\n");
  if (!extra) return into;
  return into.trim() ? `${into}\n\n${extra}` : from;
}

const pick = (a: string, b: string) => (a.trim() ? a : b);

/** `into` with everything `from` has that it lacks. Keeps `into`'s id. */
export function mergePeople(into: Person, from: Person): Person {
  const hasParts = Boolean(composeName(into));
  const merged: Person = {
    ...into,
    prefix: hasParts ? into.prefix : from.prefix,
    given: hasParts ? into.given : from.given,
    middle: hasParts ? into.middle : from.middle,
    family: hasParts ? into.family : from.family,
    suffix: hasParts ? into.suffix : from.suffix,
    // A real name beats an email address standing in for one.
    name: into.name.trim() && !into.name.includes("@") ? into.name : from.name.trim() && !from.name.includes("@") ? from.name : into.name || from.name,
    nickname: pick(into.nickname, from.nickname),
    company: pick(into.company, from.company),
    title: pick(into.title, from.title),
    department: pick(into.department, from.department),
    emails: addValues(into.emails, from.emails, emailKey),
    phones: addValues(into.phones, from.phones, phoneKey),
    addresses: [...into.addresses, ...from.addresses.filter((a) => !into.addresses.some((b) => fold(b.street) === fold(a.street) && fold(b.city) === fold(a.city)))],
    birthday: pick(into.birthday, from.birthday),
    websites: addStrings(into.websites, from.websites),
    linkedin: pick(into.linkedin, from.linkedin),
    matrix: pick(into.matrix, from.matrix),
    labels: addStrings(into.labels, from.labels),
    note: mergeNotes(into.note, from.note),
    starred: into.starred || from.starred,
    trashedAt: into.trashedAt && from.trashedAt ? into.trashedAt : null,
    source: pick(into.source, from.source),
    externalIds: addStrings(into.externalIds, from.externalIds, (v) => v),
  };
  return merged;
}

/** What merging `from` into `into` would add, in words: "2 emails", "a phone"… Empty when nothing. */
export function whatMergeAdds(into: Person, from: Person): string[] {
  const m = mergePeople(into, from);
  const out: string[] = [];
  const n = (a: unknown[], b: unknown[], one: string, many: string) => {
    const d = a.length - b.length;
    if (d > 0) out.push(d === 1 ? one : `${d} ${many}`);
  };
  if (!displayName(into) || displayName(into) === "(no name)") if (displayName(m) !== "(no name)") out.push("the name");
  n(m.emails, into.emails, "an email", "emails");
  n(m.phones, into.phones, "a phone", "phones");
  n(m.addresses, into.addresses, "an address", "addresses");
  n(m.websites, into.websites, "a website", "websites");
  n(m.labels, into.labels, "a label", "labels");
  if (m.company !== into.company) out.push("the company");
  if (m.title !== into.title) out.push("the job title");
  if (m.birthday !== into.birthday) out.push("the birthday");
  if (m.linkedin !== into.linkedin) out.push("LinkedIn");
  if (m.matrix !== into.matrix) out.push("the Matrix ID");
  if (m.note !== into.note) out.push("a note");
  return out;
}

export interface Match {
  person: Person;
  /** False when it is only worth asking about. */
  sure: boolean;
  why: "same" | "email" | "name";
}

/** An index of people by every key, to match imports against. */
export class PeopleIndex {
  private byKey = new Map<string, Person[]>();
  private byName = new Map<string, Person>();

  constructor(people: Person[]) {
    for (const p of people) {
      for (const k of keysOf(p)) this.byKey.set(k, [...(this.byKey.get(k) ?? []), p]);
      const n = nameKey(displayName(p));
      if (n.includes(" ") && !this.byName.has(n)) this.byName.set(n, p);
    }
  }

  /**
   * Who `p` already is: by an import id, LinkedIn, or an email or phone whose
   * owner's name agrees. Else a suggestion: the same email under another name,
   * or the same full name. A phone under another name is a shared line: nobody.
   */
  match(p: Person): Match | null {
    const ordered = [
      ...p.externalIds.map((x) => `x:${x}`),
      ...(p.linkedin ? [`l:${p.linkedin}`] : []),
      ...p.emails.map((e) => `e:${emailKey(e.value)}`),
      ...p.phones.map((t) => phoneKey(t.value)).filter(Boolean).map((k) => `p:${k}`),
    ];
    for (const k of ordered) {
      const agreeing = (this.byKey.get(k) ?? []).filter((x) => !isShared(k) || namesAgree(x, p));
      // Several fit (a colleague saved with only the office number): the same name wins.
      const person = agreeing.find((x) => nameKey(displayName(x)) === nameKey(displayName(p))) ?? agreeing[0];
      if (person) return { person, sure: true, why: "same" };
    }
    const named = this.byName.get(nameKey(displayName(p)));
    if (named) return { person: named, sure: false, why: "name" };
    const mailed = ordered.filter((k) => k.startsWith("e:")).flatMap((k) => this.byKey.get(k) ?? [])[0];
    return mailed ? { person: mailed, sure: false, why: "email" } : null;
  }
}
