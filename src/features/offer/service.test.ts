import { test } from "node:test";
import assert from "node:assert/strict";
import { migrate, openLocal } from "@/lib/db";
import { seedDemo } from "../../../tests/helpers/demo";
import { approve, deliver, lookup, readLink, saveDraft, sign, withdraw } from "./service";
import { Terms } from "./letter";
import { sha256 } from "@/lib/crypto";

const id = "00000000-0000-4000-8000-000000000206";
const terms = {
  job_title: "Designer", manager_name: "Sam Example", manager_email: "sam@example.com",
  start_date: "2099-07-01", base_salary: 98000.25, currency: "USD", compensation_structure: "Monthly",
  bonus: "Discretionary", equity: "400 shares", custom_terms: "Remote.\nTravel twice a year.",
};
const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [key, value] of Object.entries(fields)) f.set(key, value);
  return f;
};

test("reject invalid pay, currency, email and dates", () => {
  for (const patch of [{ base_salary: 0 }, { base_salary: 0.015 }, { currency: "XYZ" },
    { manager_email: "oops" }, { start_date: "2099-02-29" }, { start_date: "2000-01-01" }])
    assert.equal(Terms.safeParse({ ...terms, ...patch }).success, false);
});

test("review, withdrawal, replacement, signing and delivery", async () => {
  process.env.ANTHROPIC_API_KEY = "";
  process.env.GOOGLE_CLIENT_ID = "";
  const db = await openLocal();
  Object.assign(globalThis, { __db: Promise.resolve(db) });
  await migrate(db);
  await seedDemo(db);
  const { person } = await lookup(db, id);
  const reviewer = { reviewer: "A Reviewer", confirmed: "on" };
  await assert.rejects(saveDraft(db, id.slice(0, -1) + "5", "", terms, false), /every interview/);
  const first = await saveDraft(db, id, "", terms, false);
  const draft = (await lookup(db, id)).offer;
  assert.match(draft.terms.review!.warning!, /mocked/);
  assert.equal(await readLink(db, draft.sign_token), null);
  const second = await saveDraft(db, id, first, terms, true);
  await assert.rejects(approve(db, id, first, form(reviewer)), /changed/);
  await assert.rejects(approve(db, id, second, form({ reviewer: "A Reviewer" })), /Confirm/);
  await approve(db, id, second, form(reviewer));
  const old = (await lookup(db, id)).offer;
  await db.query("update offers set sent_at=now()-interval '20 days' where id=$1", [second]);
  assert.equal(await readLink(db, old.sign_token), null);
  await withdraw(db, id, second, form({ ...reviewer, reason: "Change start date" }));
  const final = await saveDraft(db, id, "", terms, true);
  await approve(db, id, final, form(reviewer));
  await assert.rejects(approve(db, id, final, form(reviewer)), /changed/);
  await deliver(db, id, final);
  await deliver(db, id, final);
  const { sign_token: token, letter_hash: hash, letter_text: letter } = (await lookup(db, id)).offer;
  assert.equal(await readLink(db, old.sign_token), null);
  assert.equal(await readLink(db, token + "a"), null);
  assert.equal(hash, sha256(letter));
  const accept = (signature = person.full_name, consent = "on", digest = hash) =>
    sign(db, token, digest, form({ signature, consent }), "203.0.113.9", "Mock browser");
  await assert.rejects(accept("Wrong Person"), /full name/);
  await assert.rejects(accept(undefined, ""), /consent/);
  await assert.rejects(accept(undefined, "on", "changed"), /link/);
  const attempts = await Promise.all([accept(), accept()]);
  assert.equal(attempts.filter(Boolean).length, 1);
  await deliver(db, id, final);
  const signed = (await readLink(db, token))!.offer;
  assert.equal(signed.status, "signed");
  assert.equal(signed.letter_text, letter);
  assert.equal(signed.letter_hash, hash);
  assert.equal(signed.signature_name, person.full_name);
  assert.equal(signed.signer_ip, "203.0.113.9");
  assert.ok(signed.signed_at);
  assert.equal((await lookup(db, id)).person.status, "offer_signed");
  assert.equal((await db.query("select id from messages where application_id=$1 and is_mock", [id])).length, 2);
  assert.equal((await db.query("select id from status_history where application_id=$1 and to_status='offer_signed'", [id])).length, 1);
  await assert.rejects(db.query("update offers set letter_text='changed' where id=$1", [final]), /cannot be changed/);
});
