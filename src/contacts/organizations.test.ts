import { describe, expect, it } from "vitest";
import { emptyPerson, type Person } from "./model";
import { organizationKey, organizationsOf } from "./organizations";

const p = (given: string, company: string): Person => ({ ...emptyPerson(), given, company });

describe("organizations", () => {
  const people = [p("Ana", "Fablab Brussels"), p("Ben", "FabLab  brussels"), p("Chloé", "Fablab Brussels"), p("Dan", "Atelier É"), p("Eve", "")];

  it("groups spellings that differ by case, accents or spaces, under the most used one", () => {
    const orgs = organizationsOf(people);
    expect(orgs.map((o) => [o.name, o.people.length])).toEqual([["Atelier É", 1], ["Fablab Brussels", 3]]);
    expect(orgs[1].spellings).toEqual(["Fablab Brussels", "FabLab  brussels"]);
    expect(organizationsOf(people, "size")[0].name).toBe("Fablab Brussels");
  });

  it("does not guess that different words are the same place", () => {
    expect(organizationKey("Fablab")).not.toBe(organizationKey("Fablab Brussels"));
  });
});
