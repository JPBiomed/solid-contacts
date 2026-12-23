import { describe, expect, it } from "vitest";
import { emptyPerson } from "./model";
import { decodeContactsFile, parseContactsCsv, parseContactsFile, parseVcards, readContactsFile, toGoogleCsv, toVcards } from "./files";

const VCF = [
  "BEGIN:VCARD", "VERSION:3.0", "FN:Élodie Martin", "N:Martin;Élodie;;;",
  "EMAIL;TYPE=INTERNET;TYPE=WORK:elodie@fablab.example", "EMAIL;TYPE=INTERNET;TYPE=HOME:elodie@gmail.com",
  "TEL;TYPE=CELL:+32 475 12 34 56", "item1.TEL:02 555 00 00", "item1.X-ABLabel:Partner",
  "ADR;TYPE=WORK:;;Rue X 1;Brussels;;1000;Belgium", "ORG:Fablab Brussels;Workshop", "TITLE:Lab manager",
  "BDAY:1990-05-14", "item2.URL:https\\://www.linkedin.com/in/Elodie-Martin/",
  "IMPP:matrix:u/elodie:example.org", "NOTE:Met at the maker faire\\, 2024.", "CATEGORIES:myContacts,starred,Fix My MedTech", "END:VCARD",
  "BEGIN:VCARD", "VERSION:2.1", "N;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:Dupr=C3=A9;Jean;;;", "TEL;CELL:0475/99.88.77", "END:VCARD",
].join("\r\n");

describe("vCard in", () => {
  it("reads Google's and Apple's exports, kinds included", () => {
    const [a, b] = parseVcards(VCF);
    expect(a).toMatchObject({
      given: "Élodie", family: "Martin", company: "Fablab Brussels", department: "Workshop", title: "Lab manager",
      emails: [{ value: "elodie@fablab.example", type: "work" }, { value: "elodie@gmail.com", type: "home" }],
      phones: [{ value: "+32 475 12 34 56", type: "mobile" }, { value: "02 555 00 00", type: "partner" }],
      addresses: [{ street: "Rue X 1", city: "Brussels", postcode: "1000", country: "Belgium", type: "work" }],
      birthday: "1990-05-14", linkedin: "https://www.linkedin.com/in/elodie-martin/", websites: [], matrix: "@elodie:example.org",
      labels: ["Fix My MedTech"], starred: true, note: "Met at the maker faire, 2024.",
    });
    expect(b).toMatchObject({ given: "Jean", family: "Dupré" });
  });
});

describe("CSV in", () => {
  it("reads Google's CSV with labels, kinds and several values per cell", () => {
    const csv = [
      "First Name,Last Name,Organization Name,Organization Title,Labels,E-mail 1 - Label,E-mail 1 - Value,Phone 1 - Label,Phone 1 - Value,Address 1 - Label,Address 1 - City,Address 1 - Country,Birthday,Notes",
      'Ben,Sample,Guild,Lead,* myContacts ::: Makers ::: * starred,* Work,ben@guild.example ::: ben@home.example,Mobile,+32 2 555 00 00,Home,Gent,Belgium,--03-02,"Hi, there"',
    ].join("\n");
    const [p] = parseContactsCsv(csv);
    expect(p).toMatchObject({
      given: "Ben", family: "Sample", company: "Guild", title: "Lead", labels: ["Makers"], starred: true,
      emails: [{ value: "ben@guild.example", type: "work" }, { value: "ben@home.example", type: "work" }],
      phones: [{ value: "+32 2 555 00 00", type: "mobile" }],
      addresses: [{ city: "Gent", country: "Belgium", type: "home" }], birthday: "--03-02", note: "Hi, there",
    });
  });

  // The full column list of a contacts.google.com export (invented people).
  const GOOGLE = [
    "First Name,Middle Name,Last Name,Phonetic First Name,Phonetic Middle Name,Phonetic Last Name,Name Prefix,Name Suffix,Nickname,File As,Organization Name,Organization Title,Organization Department,Birthday,Notes,Photo,Labels," +
      "E-mail 1 - Label,E-mail 1 - Value,E-mail 2 - Label,E-mail 2 - Value,Phone 1 - Label,Phone 1 - Value,Address 1 - Label,Address 1 - Formatted,Address 1 - Street,Address 1 - City,Address 1 - PO Box,Address 1 - Region,Address 1 - Postal Code,Address 1 - Country,Address 1 - Extended Address," +
      "Relation 1 - Label,Relation 1 - Value,Website 1 - Label,Website 1 - Value,Event 1 - Label,Event 1 - Value,Custom Field 1 - Label,Custom Field 1 - Value",
    'Ana,,Example,,,,,,,,Fablab Example,Lab manager,,1990-05-14,Met in Paris,https://lh3.example/photo,Makers ::: * myContacts ::: * starred,* Work,ana@example.org,Home,ana@home.example,Mobile,+32 470 00 00 01,Work,"Rue X 1\nBrussels 1000\nBE",Rue X 1,Brussels,PB 12,,1000,BE,,Spouse,Ben Sample,LinkedIn,https://www.linkedin.com/in/ana-example,Anniversary,2015-06-01,Matrix,@ana:example.org',
    ',,,,,,,,,Example Desk,,,,,,,* myContacts,,,,,Work,02 555 00 00,Home,"Somewhere 5\nGent",,,,,,,,,,,,,,,',
    ",,,,,,,,,,,,,,only a note,,* myContacts,,,,,,,,,,,,,,,,,,,,,,",
  ].join("\n");

  it("reads every column of Google's export, and says what it left out", () => {
    const { people, unread, skipped } = readContactsFile(GOOGLE);
    expect(people[0]).toMatchObject({
      given: "Ana", family: "Example", company: "Fablab Example", birthday: "1990-05-14", labels: ["Makers"], starred: true,
      addresses: [{ street: "Rue X 1, PB 12", city: "Brussels", postcode: "1000", country: "BE", type: "work" }],
      linkedin: "https://www.linkedin.com/in/ana-example/", matrix: "@ana:example.org",
      note: "Met in Paris\nSpouse: Ben Sample\nAnniversary: 2015-06-01",
    });
    expect(people[1]).toMatchObject({ name: "Example Desk", addresses: [{ street: "Somewhere 5, Gent" }] });
    expect(unread).toEqual(["Photo"]);
    expect(skipped).toBe(1);
  });

  it("reads Google's older layout, where kinds are in Type columns", () => {
    const csv = "Name,Given Name,Family Name,Group Membership,E-mail 1 - Type,E-mail 1 - Value,Phone 1 - Type,Phone 1 - Value,Organization 1 - Name\nBen Sample,Ben,Sample,* myContacts ::: Makers,* Work,ben@x.example,Work,02 555 00 00,Guild";
    expect(parseContactsCsv(csv)[0]).toMatchObject({ emails: [{ type: "work" }], phones: [{ type: "work" }], company: "Guild", labels: ["Makers"] });
  });

  it("survives a spreadsheet: semicolons, another encoding, and phone numbers it destroyed", () => {
    const csv = "First Name;Last Name;Phone 1 - Label;Phone 1 - Value\nElodie;Dupr\u00e9;Mobile;3,24751E+10";
    const latin1 = Uint8Array.from(csv, (c) => c.charCodeAt(0)).buffer;
    const { people, mangled } = readContactsFile(decodeContactsFile(latin1));
    expect(people[0]).toMatchObject({ given: "Elodie", family: "Dupré", phones: [] });
    expect(mangled).toBe(1);
  });

  it("reads Outlook's CSV", () => {
    const outlook = "First Name,Last Name,E-mail Address,Company,Job Title,Mobile Phone,Business Phone\nDan,Out,dan@o.example,Acme,CTO,0470 00 00 00,02 000 00 00";
    expect(parseContactsCsv(outlook)[0]).toMatchObject({ given: "Dan", emails: [{ value: "dan@o.example" }], company: "Acme", phones: [{ type: "mobile" }, { type: "work" }] });
  });
});

describe("export", () => {
  const people = parseVcards(VCF);
  it("writes vCards that read back the same", () => {
    const back = parseContactsFile(toVcards(people));
    expect(back.map(({ source, ...p }) => p)).toEqual(people.map(({ source, ...p }) => p));
  });

  it("writes Google CSV that reads back the same", () => {
    const back = parseContactsFile(toGoogleCsv(people));
    expect(back[0]).toMatchObject({ given: "Élodie", family: "Martin", labels: ["Fix My MedTech"], starred: true, emails: people[0].emails, birthday: "1990-05-14" });
  });

  it("keeps commas and line breaks in a CSV cell", () => {
    const csv = toGoogleCsv([{ ...emptyPerson(), given: "A", note: 'line 1\nline "2", end' }]);
    expect(parseContactsCsv(csv)[0].note).toBe('line 1\nline "2", end');
  });
});
