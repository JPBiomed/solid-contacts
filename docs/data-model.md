# Contacts data model

Everything lives in your pod under `<pod root>/contacts/`:

| Document | Holds |
|---|---|
| `people.ttl` | everyone, trash included |
| `settings.ttl` | `#settings`: sort order and the Google client ID |

Prefixes: `vcard:` http://www.w3.org/2006/vcard/ns#, `schema:` https://schema.org/,
`dct:` http://purl.org/dc/terms/, `rdfs:` http://www.w3.org/2000/01/rdf-schema#,
`sc:` https://w3id.org/solid-contacts/vocab# (this app's own terms, only for
what no standard vocabulary says; only ever added, never renamed).

Everyone is in one document on purpose: with 3,000 people it opens in 0.4 s,
where one file each would be 3,000 requests. The app writes one person at a
time, so two devices saving different people do not overwrite each other.

After people are saved, the app adds `people.ttl` to the pod's private type
index (`src/lib/typeIndex.ts`, [ADR 013](adr/013-type-index-says-what-is-where.md)):
class `vcard:Individual`, standard
`https://mapsofmaking.org/ns/standards/person/1`. That is how other apps find it.

## Person

A person is `people.ttl#<id>`, typed `vcard:Individual` and `schema:Person`.
Each email, phone and address is a Thing of its own at `#<id>-e0`, `-t0`,
`-a0`…, as vCard in RDF and SolidOS Contacts write them, so other Solid apps
read these people as they are.

Saving a person only replaces the fields in the table below. Anything another
app added stays, on the person and on each email, phone or address, which
keeps its Thing as long as its value does not change. So the numbers can have
gaps, and an email Thing another app made keeps that app's address. Merging
two people moves other apps' fields to the card that is kept. Deleting a
person for good deletes all of `#<id>` and `#<id>-*`, other apps' fields
included.

| Field | Predicate | Notes |
|---|---|---|
| display name | `vcard:fn` | composed from the parts when there are any |
| name parts | `vcard:honorific-prefix`, `given-name`, `additional-name`, `family-name`, `honorific-suffix` | |
| nickname | `vcard:nickname` | |
| company, job title, department | `vcard:organization-name`, `vcard:title`, `vcard:organization-unit` | plain text: organizations as records belong to the CRM |
| emails | `vcard:hasEmail` → `#<id>-eN` with `vcard:value <mailto:…>` | |
| phones | `vcard:hasTelephone` → `#<id>-tN` with `vcard:value <tel:…>` and `sc:asTyped` (as typed, spaces kept) | |
| addresses | `vcard:hasAddress` → `#<id>-aN` with `vcard:street-address`, `locality`, `region`, `postal-code`, `country-name` | |
| kind of email/phone/address | `rdf:type` `vcard:Home` / `Work` / `Cell` (mobile) / `Pref` (main) / `Fax` / `Other`; anything else as `rdfs:label` ("partner") | |
| birthday | `vcard:bday` | `YYYY-MM-DD`, or `--MM-DD` without the year |
| websites | `vcard:url` | |
| LinkedIn | `schema:sameAs` | normalized `https://www.linkedin.com/in/<slug>/` |
| Matrix ID | `sc:matrixId` | `@user:server` |
| labels | `vcard:category` | as typed. An import can prefix them with where they came from: `personal/Friends`. Someone captured from LinkedIn gets "To connect"; the CRM's LinkedIn steps come in as "To connect", "Request sent", "Connected", "Met" |
| note | `vcard:note` | an import adds what has no field here as lines: "Spouse: Ann" |
| starred | `sc:starred` true | |
| in the trash | `sc:trashedAt` (xsd:dateTime) | removed for good after 30 days, when the app opens |
| source | `dct:source` | `manual`, `google`, `linkedin`, `phone`, `file`, `crm` |
| ids elsewhere | `schema:identifier` | `google:<account>:people/c123`, `crm:<CRM contact IRI>`: an import recognises someone it brought in before |

Every person carries `dct:created` and `dct:modified`.

## Merged people

An address stays valid after a merge: other apps link to it. Whoever was merged
away keeps `people.ttl#<old id>` with only `dct:isReplacedBy` → the person kept,
who takes over what other apps had put on them. It has no `vcard:Individual` type, so it is not listed as a person.
**Apps reading people must follow `dct:isReplacedBy`.** There is only ever one
step: a later merge repoints earlier ones. The pointer goes when the person it
leads to is deleted for good.

## Organizations

Nothing is stored for them. The Organizations screen groups people by
`vcard:organization-name`, ignoring case, accents, spaces and punctuation.
Records *about* an organization (deals, notes) belong to the CRM.

## Duplicates

Two people are the same when they share a LinkedIn profile or an id elsewhere,
or an email (Gmail's dots, `+tags` and googlemail.com ignored) or phone (last
nine digits) and their names agree ("Jane" and "Jane Doe" do, "Ann" and "Bob"
on one switchboard do not). One email under two names, or the same full name
(two words or more), only makes a suggestion in Merge & fix, or a question
during an import. Merging only adds; the card with the most details is kept.

## Links into the app

Hash routes: `#/`, `#/label/<name>`, `#/person/<id>`, `#/person/<id>/edit`,
`#/new`, `#/organizations`, `#/organization/<name>`, `#/merge`, `#/import`, `#/export?ids=a,b`, `#/trash`, `#/settings`.

`#/new` takes `name`, `text` (any shared text; a LinkedIn address in it is
found), `linkedin`, `matrix`, `email`, `phone`, `company`, `role`, `note`, `label`,
`source`. Someone already in Contacts (same email, phone or LinkedIn) opens
instead. Android's share menu opens `/share-target?title=&text=&url=`, which
`main.ts` turns into that route.
