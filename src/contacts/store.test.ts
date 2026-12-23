import { addStringNoLocale, addUrl, getStringNoLocaleAll, getThing, getUrl, getUrlAll, setThing, type SolidDataset } from "@inrupt/solid-client";
import { describe, expect, it, vi } from "vitest";
import { emptyPerson, type Person } from "./model";
import { DemoStore, type Doc } from "./store";
import { DCT, SCHEMA } from "./vocab";

vi.mock("../lib/auth", () => ({ authFetch: vi.fn() }));

/** The real store's logic over memory, with a way in for "another app". */
class TestStore extends DemoStore {
  peek = (doc: Doc = "people") => this.readFresh(doc);
  poke = (ds: SolidDataset) => this.write("people", ds);
}
const p = (over: Partial<Person>): Person => ({ ...emptyPerson(), ...over });
const DEAL = "https://other.example/vocab#deal";

describe("sharing people with other apps", () => {
  async function withForeignData() {
    const store = new TestStore();
    const [ana, twin] = await store.saveMany([p({ given: "Ana", linkedin: "https://www.linkedin.com/in/ana/" }), p({ given: "Ana", family: "Example" })]);
    let ds = await store.peek();
    for (const [person, deal] of [[ana, "one"], [twin, "two"]] as const) {
      let t = addStringNoLocale(getThing(ds, person.id)!, DEAL, deal);
      t = addUrl(t, SCHEMA("sameAs"), "https://ana.example/#me");
      ds = setThing(ds, t);
    }
    await store.poke(ds);
    return { store, ana, twin };
  }

  it("keeps what another app added when a person is saved", async () => {
    const { store, ana } = await withForeignData();
    await store.save({ ...ana, linkedin: "", company: "Guild" });
    const t = getThing(await store.peek(), ana.id)!;
    expect(getStringNoLocaleAll(t, DEAL)).toEqual(["one"]);
    expect(getUrlAll(t, SCHEMA("sameAs"))).toEqual(["https://ana.example/#me"]);
  });

  it("leaves a pointer where a merged person was, through later merges, and undoes cleanly", async () => {
    const { store, ana, twin } = await withForeignData();
    const [third] = await store.saveMany([p({ given: "Ana E" })]);
    await store.mergeMany([{ kept: twin, removed: [ana.id] }]);
    await store.mergeMany([{ kept: third, removed: [twin.id] }]);
    const book = await store.load();
    expect(book.people.map((x) => x.id)).toEqual([third.id]);
    expect(book.moved.get(ana.id)).toBe(third.id);
    expect(book.moved.get(twin.id)).toBe(third.id);
    expect(getStringNoLocaleAll(getThing(await store.peek(), third.id)!, DEAL).sort()).toEqual(["one", "two"]);

    await store.saveMany([ana]);
    const back = getThing(await store.peek(), ana.id)!;
    expect(getUrl(back, DCT("isReplacedBy"))).toBeNull();
    expect(getStringNoLocaleAll(back, DEAL)).toEqual(["one"]);
    expect((await store.load()).moved.has(ana.id)).toBe(false);
  });
});
