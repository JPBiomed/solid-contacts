/** Contacts on a real Solid server: what a person does, and what is in the pod afterwards. */
import { expect, test } from "@playwright/test";
import { podOf, webIdOf } from "./accounts.mjs";
import { expectPrivate, listPod, readPod, signIn } from "./pod-helpers.mjs";

const VCARD = "http://www.w3.org/2006/vcard/ns#";
const SC = "https://w3id.org/solid-contacts/vocab#";
const PEOPLE = "contacts/people.ttl";

/** Every value of a property in people.ttl, whoever it is about. */
const all = async (predicate) => (await readPod("lab", PEOPLE)).store.getObjects(null, predicate, null).map((o) => o.value);

// Each test goes on from what the one before left in the pod: after a failure the rest is skipped.
test.describe.configure({ mode: "serial" });

test("a new contact is in the pod as well as on the screen", async ({ page, request }) => {
  await page.goto("/");
  await signIn(page, "lab");
  await page.getByRole("link", { name: "Create contact" }).first().click();
  await page.getByLabel("First name").fill("Ada");
  await page.getByLabel("Last name").fill("Lovelace");
  await page.getByLabel("Company").fill("Analytical Engines");
  await page.getByLabel("Email", { exact: true }).fill("ada@example.org");
  await page.getByLabel("Phone", { exact: true }).fill("+32 470 12 34 56");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("heading", { name: "Ada Lovelace", level: 2 })).toBeVisible();

  expect(await all(`${VCARD}fn`)).toEqual(["Ada Lovelace"]);
  expect(await all(`${VCARD}organization-name`)).toEqual(["Analytical Engines"]);
  expect(await all(`${VCARD}value`)).toEqual(expect.arrayContaining(["mailto:ada@example.org", "tel:+32470123456"]));

  // The app never sets access: people stay closed to everyone else.
  await expectPrivate(request, podOf("lab") + PEOPLE);
});

test("an edit is saved, and still there after a reload", async ({ page }) => {
  await page.goto("/");
  await signIn(page, "lab");
  await page.getByRole("link", { name: /Ada Lovelace/ }).first().click();
  await page.getByRole("link", { name: "Edit" }).click();
  await page.getByLabel("Job title").fill("Programmer");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Programmer, Analytical Engines")).toBeVisible();
  expect(await all(`${VCARD}title`)).toEqual(["Programmer"]);
  expect(await all(`${VCARD}fn`)).toEqual(["Ada Lovelace"]);

  // The session comes back by itself.
  await page.reload();
  await expect(page.getByText("Programmer, Analytical Engines")).toBeVisible();
});

test("signing in with a WebID works too, and one account never sees another's people", async ({ page }) => {
  await page.goto("/");
  await signIn(page, "visitor", webIdOf("visitor"));
  await expect(page.getByRole("link", { name: "Create contact" }).first()).toBeVisible();
  await expect(page.getByText("Ada Lovelace")).toHaveCount(0);
  expect(await listPod("visitor", "contacts")).toEqual([]);
});

test("a deleted contact goes to the trash, and can come back", async ({ page }) => {
  await page.goto("/");
  await signIn(page, "lab");
  await page.getByRole("link", { name: /Ada Lovelace/ }).first().click();
  const card = page.url();
  await page.getByLabel("More", { exact: true }).click();
  await page.getByRole("button", { name: "Delete" }).click();
  await expect.poll(() => all(`${SC}trashedAt`)).toHaveLength(1);

  await page.goto(card);
  await page.getByRole("button", { name: "Restore" }).click();
  await expect(page.getByRole("button", { name: "Restore" })).toHaveCount(0);
  expect(await all(`${SC}trashedAt`)).toEqual([]);
  expect(await all(`${VCARD}fn`)).toEqual(["Ada Lovelace"]);
});
