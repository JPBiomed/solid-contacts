/**
 * Organizations, read from the people. Nothing is stored for them: an
 * organization is the company name its people carry, so the CRM's records
 * about organizations (deals, notes) stay in the CRM. Pure functions.
 */
import { displayName, fold, type Person } from "./model";

export interface Organization {
  /** Same for "Fablab Brussels", "FabLab  brussels" and "Fablab-Brussels". Used in links. */
  key: string;
  /** The spelling most people carry. */
  name: string;
  people: Person[];
  /** Every spelling found, most used first. */
  spellings: string[];
}

export function organizationKey(company: string): string {
  // Accents, case, spaces and punctuation only. Never the words: "Fablab" and
  // "Fablab Brussels" may be two places, and renaming is one tap away.
  return fold(company).replace(/[^\p{L}\p{N}]+/gu, " ").trim() || company.trim();
}

/** Everyone's organizations. By name, or the ones with the most people first. */
export function organizationsOf(people: Person[], sort: "name" | "size" = "name"): Organization[] {
  const byKey = new Map<string, Person[]>();
  for (const p of people) {
    const key = organizationKey(p.company);
    if (key) byKey.set(key, [...(byKey.get(key) ?? []), p]);
  }
  const orgs = [...byKey].map(([key, members]): Organization => {
    const count = new Map<string, number>();
    for (const p of members) count.set(p.company.trim(), (count.get(p.company.trim()) ?? 0) + 1);
    const spellings = [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([s]) => s);
    return { key, name: spellings[0], spellings, people: members.sort((a, b) => displayName(a).localeCompare(displayName(b))) };
  });
  const byName = (a: Organization, b: Organization) => fold(a.name).localeCompare(fold(b.name));
  return orgs.sort(sort === "size" ? (a, b) => b.people.length - a.people.length || byName(a, b) : byName);
}

export const organizationHref = (company: string) => `#/organization/${encodeURIComponent(organizationKey(company))}`;
