/**
 * Organizations: everyone grouped by where they work, and one organization
 * with its people. They come from the company on each contact, so there is
 * nothing to create or keep up to date separately.
 */
import { displayName, fold } from "../model";
import { organizationHref, organizationKey, organizationsOf, type Organization } from "../organizations";
import { registerRoute, type Ctx } from "../routes";
import { ICON } from "../icons";
import { $, active, busy, esc, renderFrame, toast } from "../ui";
import { personRow } from "./list";

function orgRow(o: Organization): string {
  const names = o.people.slice(0, 3).map(displayName).join(", ");
  const more = o.people.length - 3;
  return `
    <li class="org-row">
      <a class="org-link" href="${esc(organizationHref(o.name))}">
        <span class="org-icon">${ICON.work}</span>
        <span class="person-text">
          <span class="person-name">${esc(o.name)}</span>
          <span class="person-sub">${esc(names)}${more > 0 ? ` and ${more} more` : ""}</span>
        </span>
        <span class="org-count">${o.people.length} ${o.people.length === 1 ? "person" : "people"}</span>
      </a>
    </li>`;
}

function renderOrganizations(ctx: Ctx): void {
  const people = active(ctx.data.people);
  const sort = ctx.query.get("sort") === "size" ? "size" : "name";
  const orgs = organizationsOf(people, sort);
  const without = people.filter((p) => !organizationKey(p.company)).length;
  const rows = (filter: string) => {
    const f = fold(filter.trim());
    const shown = f ? orgs.filter((o) => fold(o.spellings.join(" ")).includes(f)) : orgs;
    return shown.length ? `<ul class="people">${shown.map(orgRow).join("")}</ul>` : `<p class="hint">No organization matches “${esc(filter.trim())}”.</p>`;
  };
  renderFrame(ctx, {
    title: "Organizations",
    section: "organizations",
    fab: true,
    body: orgs.length
      ? `
      <form class="import-filter" role="search" id="org-filter">
        <input type="search" name="q" placeholder="Find an organization" aria-label="Find an organization" autocomplete="off" />
        <select name="sort" aria-label="Sort by">
          <option value="name"${sort === "name" ? " selected" : ""}>A to Z</option>
          <option value="size"${sort === "size" ? " selected" : ""}>Most people first</option>
        </select>
      </form>
      <p class="hint">${orgs.length} ${orgs.length === 1 ? "organization" : "organizations"}.${without ? ` ${without} ${without === 1 ? "person has" : "people have"} no company filled in.` : ""}</p>
      <div id="org-rows">${rows("")}</div>`
      : `<div class="empty-state stack"><h2>No organizations yet</h2><p class="lead">Fill in Company on a contact and they appear here, grouped by where they work.</p></div>`,
  });
  const form = ctx.app.querySelector<HTMLFormElement>("#org-filter");
  form?.addEventListener("submit", (e) => e.preventDefault());
  form?.querySelector("input")?.addEventListener("input", (e) => ($(ctx.app, "#org-rows").innerHTML = rows((e.target as HTMLInputElement).value)));
  form?.querySelector("select")?.addEventListener("change", (e) => ctx.go(`/organizations${(e.target as HTMLSelectElement).value === "size" ? "?sort=size" : ""}`));
}

function renderOrganization(ctx: Ctx): void {
  const org = organizationsOf(active(ctx.data.people)).find((o) => o.key === ctx.params.key);
  if (!org) {
    renderFrame(ctx, { title: "Organization", section: "organizations", back: "#/organizations", body: `<p class="lead">Nobody here works at this organization any more.</p>` });
    return;
  }
  const emails = org.people.map((p) => p.emails.find((e) => e.type === "work")?.value ?? p.emails[0]?.value).filter(Boolean);
  renderFrame(ctx, {
    title: org.name,
    section: "organizations",
    back: "#/organizations",
    actions: `
      ${emails.length ? `<a class="button-link ghost small" href="mailto:?bcc=${esc(emails.map((e) => encodeURIComponent(e!)).join(","))}">${ICON.mail}<span>Email everyone</span></a>` : ""}
      <a class="button-link ghost small" href="#/new?company=${encodeURIComponent(org.name)}">${ICON.plus}<span>Add person</span></a>
      <button type="button" class="ghost small" id="org-rename">${ICON.edit}<span>Rename</span></button>`,
    body: `
      <p class="hint">${org.people.length} ${org.people.length === 1 ? "person" : "people"}.${org.spellings.length > 1 ? ` Also written: ${esc(org.spellings.slice(1).join(", "))}. Rename gives everyone one spelling.` : ""}</p>
      <ul class="people">${org.people.map((p) => personRow(p)).join("")}</ul>
      <dialog class="sheet" id="org-dialog">
        <form method="dialog" class="stack">
          <h2>Rename organization</h2>
          <div class="field"><label for="org-name">Name</label><input id="org-name" name="name" value="${esc(org.name)}" required /></div>
          <p class="hint">Changes the company on all ${org.people.length}. Type the name of another organization to join the two.</p>
          <div class="sheet-actions"><button type="button" class="ghost" data-close>Cancel</button><button type="submit">Rename</button></div>
        </form>
      </dialog>`,
  });
  const dialog = $(ctx.app, "#org-dialog") as HTMLDialogElement;
  $(ctx.app, "#org-rename").addEventListener("click", () => dialog.showModal());
  dialog.querySelector("[data-close]")?.addEventListener("click", () => dialog.close());
  dialog.querySelector("form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const name = String(new FormData(e.target as HTMLFormElement).get("name") ?? "").trim();
    dialog.close();
    if (!name) return;
    const before = org.people.filter((p) => p.company !== name);
    if (before.length === 0) return;
    void busy(null, async () => {
      await ctx.store.saveMany(before.map((p) => ({ ...p, company: name })));
      toast(`Renamed to ${name}.`, {
        undo: () => void busy(null, () => ctx.store.saveMany(before).then(() => ctx.go(organizationHref(org.name).slice(1)))),
      });
      // The same address when only the spelling changed, which `go` would not reload.
      if (organizationKey(name) === org.key) await ctx.refresh();
      else ctx.go(organizationHref(name).slice(1));
    });
  });
}

registerRoute({ pattern: "/organizations", render: renderOrganizations });
registerRoute({ pattern: "/organization/:key", render: renderOrganization });
