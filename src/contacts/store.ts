/**
 * Reading and writing people in the pod.
 *
 * Layout: `<pod>/contacts/people.ttl` holds everyone, `settings.ttl` this
 * app's settings. One document for everyone because a contacts list is read
 * whole every time it opens: a few thousand people are one request, not a few
 * thousand. The folder is the app's own, not the CRM's: other apps (the CRM,
 * an inbox) read people from it and link to them by IRI.
 *
 * The kit's two rules hold:
 * - Screens read through `readTurtle` (ETag revalidation, ADR 007).
 * - Writes never start from what a screen showed: each reads the document
 *   fresh, changes only the people concerned, and saves the difference.
 */
import {
  addUrl,
  buildThing,
  createSolidDataset,
  createThing,
  FetchError,
  getSolidDataset,
  getStringNoLocale,
  getThing,
  getThingAll,
  getUrl,
  removeAll,
  removeThing,
  saveSolidDatasetAt,
  setThing,
  type SolidDataset,
  type Thing,
} from "@inrupt/solid-client";
import { authFetch } from "../lib/auth";
import { readTurtle } from "../lib/read";
import { addForeign, belongsTo, datasetToPeople, foreignPart, newId, personToThings, type Person } from "./model";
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

  constructor(podRoot: string, folder = "contacts/") {
    this.root = new URL(folder, podRoot).href;
  }

  docUrl(doc: Doc): string {
    return `${this.root}${doc}.ttl`;
  }

  protected async read(doc: Doc): Promise<SolidDataset> {
    try {
      return await getSolidDataset(this.docUrl(doc), { fetch: displayFetch });
    } catch (err) {
      if (isNotFound(err)) return createSolidDataset();
      throw err;
    }
  }

  protected async readFresh(doc: Doc): Promise<SolidDataset> {
    try {
      return await getSolidDataset(this.docUrl(doc), { fetch: authFetch });
    } catch (err) {
      if (isNotFound(err)) return createSolidDataset();
      throw err;
    }
  }

  protected async write(doc: Doc, ds: SolidDataset): Promise<void> {
    await saveSolidDatasetAt(this.docUrl(doc), ds, { fetch: authFetch });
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

  /**
   * Puts people in place of what the document has under their ids. The parts
   * already there are looked up once for all of them, not once per person: a
   * first import is thousands of people.
   */
  private static put(ds: SolidDataset, people: Person[]): SolidDataset {
    const ids = new Set(people.map((p) => p.id));
    const parts = getThingAll(ds).filter((t) => ids.has(t.url.replace(/-[eta]\d+$/, "")) && !ids.has(t.url));
    for (const t of parts) ds = removeThing(ds, t);
    const now = new Date();
    for (const p of people) for (const t of personToThings(p, now, getThing(ds, p.id))) ds = setThing(ds, t);
    return ds;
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
      ds = ContactsStore.put(ds, saved.slice(i, i + chunk));
      await this.write("people", ds);
      onProgress?.(Math.min(i + chunk, saved.length));
    }
    return saved;
  }

  /**
   * Saves merged people. Whoever was merged away keeps their address as a
   * pointer to the one kept: deals and conversations in other apps link to it,
   * and deleting it broke those links. One write, so a merge never half-happens.
   */
  async mergeMany(merges: { kept: Person; removed: string[] }[]): Promise<void> {
    let ds = await this.readFresh("people");
    for (const { kept, removed } of merges) {
      const gone = removed.map((id) => getThing(ds, id)).filter((t): t is Thing => !!t);
      ds = ContactsStore.put(ds, [kept]);
      let k = getThing(ds, kept.id)!;
      for (const t of gone) k = addForeign(k, t);
      ds = setThing(ds, k);
      for (const t of getThingAll(ds)) {
        if (removed.some((id) => belongsTo(t.url, id))) ds = removeThing(ds, t);
        // Someone merged into them earlier now leads straight to the one kept.
        else if (removed.includes(getUrl(t, DCT("isReplacedBy")) ?? "")) ds = setThing(ds, addUrl(removeAll(t, DCT("isReplacedBy")), DCT("isReplacedBy"), kept.id));
      }
      // Their other-app data stays on the pointer too, so undoing a merge brings it back.
      for (const t of gone) ds = setThing(ds, addUrl(foreignPart(t), DCT("isReplacedBy"), kept.id));
    }
    await this.write("people", ds);
  }

  /** Removes people for good (emptying the trash). */
  async removeMany(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    let ds = await this.readFresh("people");
    for (const t of getThingAll(ds)) if (ids.some((id) => belongsTo(t.url, id) || getUrl(t, DCT("isReplacedBy")) === id)) ds = removeThing(ds, t);
    await this.write("people", ds);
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
