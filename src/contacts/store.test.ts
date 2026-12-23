import {
  addStringNoLocale, addUrl, createSolidDataset, createThing, getStringNoLocale, getThing, getThingAll, getUrlAll, setThing,
  type SolidDataset,
} from "@inrupt/solid-client";
import { describe, expect, it } from "vitest";
import { emptyPerson, PART_PREDICATES, PERSON_PREDICATES, personToThings, type Person } from "./model";
import { ContactsStore } from "./store";
import { RDF_TYPE, RDFS_LABEL, SCHEMA, VCARD } from "./vocab";

/** A pod held in memory, which another app can write to between saves. */
class MemoryStore extends ContactsStore {
  ds: SolidDataset = createSolidDataset();
  constructor() {
    super("https://pod.example/");
  }
  protected async read(): Promise<SolidDataset> {
    return this.ds;
  }
  protected async readFresh(): Promise<SolidDataset> {
    return this.ds;
  }
  protected async write(_doc: string, ds: SolidDataset): Promise<void> {
    this.ds = ds;
  }
  /** Another app adds a field to a Thing. */
  tag(url: string, value: string): void {
    this.ds = setThing(this.ds, addStringNoLocale(getThing(this.ds, url)!, THEIRS, value));
  }
  field(url: string): string | null {
    const t = getThing(this.ds, url);
    return t && getStringNoLocale(t, THEIRS);
  }
}

const THEIRS = "https://other.example/ns#field";
const email = (value: string, type = "home") => ({ value, type });
const ana = (): Person => ({ ...emptyPerson(), given: "Ana", emails: [email("a@x.org"), email("b@x.org", "work")] });
const people = async (s: ContactsStore) => (await s.load()).people;

describe("saving keeps what other apps added", () => {
  it("on the person, while this app's fields change and clear", async () => {
    const s = new MemoryStore();
    const saved = await s.save({ ...ana(), note: "hi" });
    s.tag(saved.id, "theirs");
    s.ds = setThing(s.ds, addUrl(addUrl(getThing(s.ds, saved.id)!, RDF_TYPE, "https://other.example/Donor"), SCHEMA("sameAs"), "https://orcid.org/1"));
    await s.save({ ...saved, given: "Anna", note: "" });
    const [back] = await people(s);
    expect(back).toMatchObject({ given: "Anna", name: "Anna", note: "" });
    expect(s.field(saved.id)).toBe("theirs");
    const t = getThing(s.ds, saved.id)!;
    expect(getUrlAll(t, RDF_TYPE)).toContain("https://other.example/Donor");
    expect(getUrlAll(t, SCHEMA("sameAs"))).toEqual(["https://orcid.org/1"]);
  });

  it("on the right email, when another one is removed and one is added", async () => {
    const s = new MemoryStore();
    const saved = await s.save(ana());
    s.tag(`${saved.id}-e0`, "about a");
    s.tag(`${saved.id}-e1`, "about b");
    await s.save({ ...saved, emails: [email("b@x.org", "home"), email("c@x.org")] });
    const [back] = await people(s);
    expect([...back.emails].sort((x, y) => x.value.localeCompare(y.value))).toEqual([email("b@x.org"), email("c@x.org")]);
    expect(s.field(`${saved.id}-e1`)).toBe("about b");
    expect(getThingAll(s.ds).filter((t) => getStringNoLocale(t, THEIRS) === "about a")).toEqual([]);
    expect(getThingAll(s.ds)).toHaveLength(3);
  });

  it("and an email Thing another app made, or one that can't be read", async () => {
    const s = new MemoryStore();
    const saved = await s.save({ ...ana(), emails: [] });
    const theirs = "https://pod.example/contacts/people.ttl#id123";
    const elsewhere = "https://other.example/card#mail";
    s.ds = setThing(s.ds, addUrl(createThing({ url: theirs }), VCARD("value"), "mailto:z@x.org"));
    s.tag(theirs, "z");
    const t = getThing(s.ds, saved.id)!;
    s.ds = setThing(s.ds, addUrl(addUrl(t, VCARD("hasEmail"), theirs), VCARD("hasEmail"), elsewhere));
    const [shown] = await people(s);
    await s.save({ ...shown, given: "Anna" });
    expect(getUrlAll(getThing(s.ds, saved.id)!, VCARD("hasEmail")).sort()).toEqual([elsewhere, theirs].sort());
    expect(s.field(theirs)).toBe("z");
    expect((await people(s))[0].emails.map((e) => e.value)).toEqual(["z@x.org"]);
  });
});

describe("merging", () => {
  it("moves other apps' fields to the card kept, and undo puts everything back", async () => {
    const s = new MemoryStore();
    const [a, b] = await s.saveMany([ana(), { ...ana(), emails: [email("a@x.org")] }]);
    s.tag(b.id, "on b");
    s.tag(`${b.id}-e0`, "on b's email");
    const before = await people(s);
    const undo = await s.merge([{ kept: a, removed: [b.id] }]);
    expect(await people(s)).toHaveLength(1);
    expect(s.field(a.id)).toBe("on b");
    expect(s.field(`${a.id}-e0`)).toBe("on b's email");
    await undo();
    expect(s.field(a.id)).toBeNull();
    expect(s.field(b.id)).toBe("on b");
    expect(s.field(`${b.id}-e0`)).toBe("on b's email");
    const byId = (x: Person, y: Person) => x.id.localeCompare(y.id);
    expect((await people(s)).sort(byId)).toEqual([...before].sort(byId));
  });
});

describe("a merged person's address", () => {
  it("leads to who was kept, through later merges, until undone or deleted for good", async () => {
    const s = new MemoryStore();
    const [a, b, c] = await s.saveMany([ana(), ana(), ana()]);
    await s.merge([{ kept: b, removed: [a.id] }]);
    const undo = await s.merge([{ kept: c, removed: [b.id] }]);
    expect((await people(s)).map((p) => p.id)).toEqual([c.id]);
    expect(Object.fromEntries((await s.load()).moved)).toEqual({ [a.id]: c.id, [b.id]: c.id });
    await undo();
    expect((await people(s)).map((p) => p.id).sort()).toEqual([b.id, c.id].sort());
    expect(Object.fromEntries((await s.load()).moved)).toEqual({ [a.id]: b.id });
    await s.removeMany([b.id]);
    expect((await s.load()).moved.size).toBe(0);
  });
});

describe("the lists of predicates this app owns", () => {
  it("hold everything it writes: one left out could never be cleared", () => {
    const full: Person = {
      ...emptyPerson(), id: "https://pod.example/p#x", prefix: "a", given: "a", middle: "a", family: "a", suffix: "a",
      nickname: "a", company: "a", title: "a", department: "a", birthday: "2000-01-01", note: "a", source: "a",
      emails: [email("a@x.org")], phones: [{ value: "+32 1", type: "partner" }],
      addresses: [{ street: "a", city: "a", region: "a", postcode: "a", country: "a", type: "home" }],
      websites: ["https://a.example/"], linkedin: "https://www.linkedin.com/in/a/", matrix: "@a:b.example", labels: ["a"], externalIds: ["a"],
      starred: true, trashedAt: new Date(),
    };
    const [person, ...parts] = personToThings(full);
    const written = (ts: typeof parts) => [...new Set(ts.flatMap((t) => Object.keys(t.predicates)))].sort();
    expect(written([person])).toEqual([...PERSON_PREDICATES, RDF_TYPE].sort());
    expect(written(parts)).toEqual([...PART_PREDICATES, RDF_TYPE, RDFS_LABEL].sort());
  });
});
