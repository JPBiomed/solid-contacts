/**
 * Reading and writing people in the pod.
 *
 * Layout: `<pod>/contacts/people.ttl` holds everyone, `settings.ttl` this
 * app's settings. One document for everyone because a contacts list is read
 * whole every time it opens: a few thousand people are one request, not a few
 * thousand (measured with 3,000: 0.4 s to open, about 35 s as one file each).
 * The folder is the app's own, not the CRM's: other apps (the CRM, an inbox)
 * read people from it and link to them by IRI.
 *
 * The kit's two rules hold:
 * - Screens read through `readTurtle` (ETag revalidation, ADR 007).
 * - Writes never start from what a screen showed: each reads the document
 *   fresh, changes only the people concerned, and saves the difference.
 *   Within a person, only this app's own fields change (`putPerson`).
 */
import {
  addUrl,
  buildThing,
  createSolidDataset,
  createThing,
  FetchError,
  getStringNoLocale,
  getThing,
  getThingAll,
  getUrl,
  removeThing,
  setThing,
  type SolidDataset,
  type Thing,
} from "@inrupt/solid-client";
import { authFetch } from "../lib/auth";
import { getDataset, saveDataset } from "../lib/dataset";
import { readTurtle } from "../lib/read";
import { belongsTo, carryOver, datasetToPeople, newId, putPerson, storedThings, type Person } from "./model";
import { DCT, SC } from "./vocab";

export type Doc = "people" | "settings";

export interface Settings {
  sortBy: "first" | "last";
  googleClientId: string;
}

export interface Book {
  /** Everyone, trash included; screens filter. */
  people: Person[];
  /** Addresses of people merged into someone else, and who that is now. */
  moved: Map<string, string>;
  settings: Settings;
}

/** How long someone stays in the trash, as in Google Contacts. */
export const TRASH_DAYS = 30;

const displayFetch: typeof fetch = async (input) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const res = await readTurtle(url);
  // readTurtle hands back `new Response(body)`, whose `url` is "": solid-client
  // resolves IRIs against it and would throw "Invalid base URL".
  if (!res.url) Object.defineProperty(res, "url", { value: url });
  return res;
};

function isNotFound(err: unknown): boolean {
  return err instanceof FetchError && err.statusCode === 404;
}

/** Where merged people went: old address to current one. */
export function movedPeople(ds: SolidDataset): Map<string, string> {
  const moved = new Map<string, string>();
  for (const t of getThingAll(ds)) {
    const to = getUrl(t, DCT("isReplacedBy"));
    if (to) moved.set(t.url, to);
  }
  return moved;
}

export class ContactsStore {
  /** Container URL, ending in `/`. */
  readonly root: string;
  /** Called after people are saved: `main.ts` adds them to the type index. */
  onSaved: () => void = () => undefined;

  constructor(podRoot: string, folder = "contacts/") {
    this.root = new URL(folder, podRoot).href;
  }

  docUrl(doc: Doc): string {
    return `${this.root}${doc}.ttl`;
  }

  protected async read(doc: Doc): Promise<SolidDataset> {
    try {
      return await getDataset(this.docUrl(doc), { fetch: displayFetch });
    } catch (err) {
      if (isNotFound(err)) return createSolidDataset();
      throw err;
    }
  }

  protected async readFresh(doc: Doc): Promise<SolidDataset> {
    try {
      return await getDataset(this.docUrl(doc), { fetch: authFetch });
    } catch (err) {
      if (isNotFound(err)) return createSolidDataset();
      throw err;
    }
  }

  protected async write(doc: Doc, ds: SolidDataset): Promise<void> {
    await saveDataset(this.docUrl(doc), ds, { fetch: authFetch });
  }

  async load(): Promise<Book> {
    const [people, settings] = await Promise.all([this.read("people"), this.read("settings")]);
    const s = getThing(settings, `${this.docUrl("settings")}#settings`);
    return {
      people: datasetToPeople(people),
      moved: movedPeople(people),
      settings: {
        sortBy: s && getStringNoLocale(s, SC("sortBy")) === "last" ? "last" : "first",
        googleClientId: (s && getStringNoLocale(s, SC("googleClientId"))) ?? "",
      },
    };
  }

  /** The IRI a new person gets. */
  newPersonId(): string {
    return `${this.docUrl("people")}#${newId()}`;
  }

  /** Saves one person; a person without an id gets one. Returns them as saved. */
  async save(p: Person): Promise<Person> {
    const [saved] = await this.saveMany([p]);
    return saved;
  }

  /**
   * Saves several people in writes of `chunk`: a first import of a few
   * thousand is a handful of PATCHes instead of one a server may refuse.
   */
  async saveMany(people: Person[], onProgress?: (done: number) => void, chunk = 250): Promise<Person[]> {
    const saved = people.map((p) => ({ ...p, id: p.id || this.newPersonId() }));
    for (let i = 0; i < saved.length; i += chunk) {
      let ds = await this.readFresh("people");
      for (const p of saved.slice(i, i + chunk)) ds = putPerson(ds, p);
      await this.write("people", ds);
      this.onSaved();
      onProgress?.(Math.min(i + chunk, saved.length));
    }
    return saved;
  }

  /**
   * Saves each `kept` person and removes the ones merged into them, whose
   * fields from other apps move to `kept`. Their address stays, as a pointer to
   * `kept`: deals and conversations in other apps link to it. Returns the undo, which puts back
   * the stored records themselves: saving the people again would leave the
   * other apps' fields on the wrong card.
   */
  async merge(groups: { kept: Person; removed: string[] }[], chunk = 100): Promise<() => Promise<void>> {
    const before: { ids: string[]; things: Thing[] }[] = [];
    for (let i = 0; i < groups.length; i += chunk) {
      let ds = await this.readFresh("people");
      const part = groups.slice(i, i + chunk);
      const keptBy = new Map(part.flatMap((g) => g.removed.map((id) => [id, g.kept.id] as const)));
      // Someone merged into them earlier: led straight to the one kept from now on.
      const earlier = [...movedPeople(ds)].filter(([, to]) => keptBy.has(to));
      const ids = [...part.flatMap((g) => [g.kept.id, ...g.removed]), ...earlier.map(([from]) => from)];
      before.push({ ids, things: ids.flatMap((id) => storedThings(ds, id)) });
      for (const g of part) {
        ds = putPerson(ds, g.kept);
        for (const id of g.removed) ds = carryOver(ds, id, g.kept.id);
      }
      const pointers = new Map([...keptBy, ...earlier.map(([from, to]) => [from, keptBy.get(to)!] as const)]);
      ds = ContactsStore.without(ds, [...pointers.keys()]);
      for (const [from, to] of pointers) ds = setThing(ds, addUrl(createThing({ url: from }), DCT("isReplacedBy"), to));
      await this.write("people", ds);
    }
    return async () => {
      for (const { ids, things } of before) {
        let ds = ContactsStore.without(await this.readFresh("people"), ids);
        for (const t of things) ds = setThing(ds, t);
        await this.write("people", ds);
      }
    };
  }

  private static without(ds: SolidDataset, ids: string[]): SolidDataset {
    for (const t of getThingAll(ds)) if (ids.some((id) => belongsTo(t.url, id))) ds = removeThing(ds, t);
    return ds;
  }

  /** Removes people for good (emptying the trash), and the pointers that led to them. */
  async removeMany(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const ds = await this.readFresh("people");
    const pointers = [...movedPeople(ds)].filter(([, to]) => ids.includes(to)).map(([from]) => from);
    await this.write("people", ContactsStore.without(ds, [...ids, ...pointers]));
  }

  async saveSettings(settings: Settings): Promise<void> {
    let ds = await this.readFresh("settings");
    const t = buildThing(createThing({ url: `${this.docUrl("settings")}#settings` }))
      .addStringNoLocale(SC("sortBy"), settings.sortBy)
      .addStringNoLocale(SC("googleClientId"), settings.googleClientId.trim())
      .build();
    ds = setThing(ds, t);
    await this.write("settings", ds);
  }

  /** Empties people trashed more than TRASH_DAYS ago. Returns how many. */
  async purgeTrash(people: Person[], now = new Date()): Promise<number> {
    const cutoff = now.getTime() - TRASH_DAYS * 86_400_000;
    const old = people.filter((p) => p.trashedAt && p.trashedAt.getTime() < cutoff).map((p) => p.id);
    await this.removeMany(old);
    return old.length;
  }
}

/** The same app with nothing leaving the tab: `?demo`. Gone on reload. */
export class DemoStore extends ContactsStore {
  private docs = new Map<Doc, SolidDataset>();

  constructor() {
    super("https://demo.invalid/");
  }

  protected async read(doc: Doc): Promise<SolidDataset> {
    return this.docs.get(doc) ?? createSolidDataset();
  }

  protected async readFresh(doc: Doc): Promise<SolidDataset> {
    return this.read(doc);
  }

  protected async write(doc: Doc, ds: SolidDataset): Promise<void> {
    this.docs.set(doc, ds);
  }
}
