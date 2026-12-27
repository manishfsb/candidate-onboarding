import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sendSlack } from "@/lib/adapters/messages";
import { addToChannel, findSlackUser, privateChannel } from "@/lib/adapters/slack";
import { migrate, openLocal, type Db } from "@/lib/db";

let db: Db;
beforeAll(async () => {
  vi.stubEnv("DATABASE_URL", "");
  db = await openLocal();
  await migrate(db);
  (globalThis as unknown as { __db: Promise<Db> }).__db = Promise.resolve(db);
});

/** Answers each Slack method with the next reply in its list, and records what was sent. */
function slack(replies: Record<string, object[]>) {
  const calls: { method: string; url: string; values: Record<string, string> }[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const method = url.split("/").pop()!;
    calls.push({ method, url, values: Object.fromEntries(init.body as URLSearchParams) });
    const reply = replies[method]?.shift();
    if (!reply) throw new Error(`Unexpected call to ${method}`);
    return Response.json(reply);
  });
  return calls;
}
const refused = (error: string, more = {}) => ({ ok: false, error, ...more });
const channel = (id: string, name: string, is_private = true) => ({ id, name, is_private });

beforeEach(() => {
  vi.stubEnv("SLACK_BOT_TOKEN", "test");
  vi.stubEnv("DEMO_INBOX", "");
});
afterEach(() => vi.unstubAllGlobals());

describe("Slack people", () => {
  it("finds someone by email without putting the address in the link", async () => {
    vi.stubEnv("DEMO_INBOX", "me@gmail.com");
    const calls = slack({ "users.lookupByEmail": [{ ok: true, user: { id: "U1" } }] });
    expect(await findSlackUser("marcus.lee@example.com")).toBe("U1");
    expect(calls[0].values).toEqual({ email: "me+marcus.lee@gmail.com" });
    expect(calls[0].url).toBe("https://slack.com/api/users.lookupByEmail");
  });

  it("returns null only when nobody has the address", async () => {
    slack({ "users.lookupByEmail": [refused("users_not_found"), refused("missing_scope", { needed: "users:read.email" })] });
    expect(await findSlackUser("nobody@niural.test")).toBeNull();
    await expect(findSlackUser("nobody@niural.test")).rejects.toThrow("missing_scope (needs users:read.email)");
  });
});

describe("private channels", () => {
  it("creates a private channel", async () => {
    const calls = slack({ "conversations.create": [{ ok: true, channel: channel("C1", "team-product") }] });
    expect(await privateChannel("team-product")).toBe("C1");
    expect(calls[0].values).toEqual({ name: "team-product", is_private: "true" });
  });

  it("reuses an existing private channel, also from a later page", async () => {
    const calls = slack({
      "conversations.create": [refused("name_taken")],
      "conversations.list": [
        { ok: true, channels: [channel("C1", "team-product-old")], response_metadata: { next_cursor: "next" } },
        { ok: true, channels: [channel("C2", "team-product")], response_metadata: { next_cursor: "" } },
      ],
    });
    expect(await privateChannel("team-product")).toBe("C2");
    expect(calls[1].values).toMatchObject({ types: "private_channel" });
    expect(calls[2].values.cursor).toBe("next");
  });

  it("never uses a public channel", async () => {
    slack({
      "conversations.create": [refused("name_taken"), { ok: true, channel: channel("C1", "team-product", false) }],
      "conversations.list": [{ ok: true, channels: [channel("C1", "team-product", false)] }],
    });
    await expect(privateChannel("team-product")).rejects.toThrow(/already exists, but it is public/);
    await expect(privateChannel("team-product")).rejects.toThrow(/made #team-product public/);
  });

  it("can add the same person twice, and reports other problems", async () => {
    slack({ "conversations.invite": [{ ok: true }, refused("already_in_channel"), refused("not_in_channel")] });
    await addToChannel("C1", "U1");
    await addToChannel("C1", "U1");
    await expect(addToChannel("C1", "U1")).rejects.toThrow(/not_in_channel/);
  });
});

describe("Slack messages", () => {
  it("cannot notify a whole channel through someone's name", async () => {
    const calls = slack({ "chat.postMessage": [{ ok: true }] });
    await sendSlack({ to: "C1", text: "<!channel> & co joined", dedupeKey: "s1" });
    expect(calls[0].values).toEqual({ channel: "C1", text: "&lt;!channel&gt; &amp; co joined" });
  });

  it("saves a refusal and can be sent again", async () => {
    slack({ "chat.postMessage": [refused("channel_not_found"), { ok: true }] });
    const message = { to: "C1", text: "Hello", dedupeKey: "s2" };
    await expect(sendSlack(message)).rejects.toThrow(/channel_not_found/);
    expect(await sendSlack(message)).toBe("sent");
    expect(await sendSlack(message)).toBe("duplicate");
  });
});

it("works without a token and never calls Slack", async () => {
  vi.stubEnv("SLACK_BOT_TOKEN", "");
  const calls = slack({});
  const id = await privateChannel("team-product");
  expect(id).toMatch(/^mock-channel-/);
  expect(await privateChannel("team-product")).toBe(id);
  expect(await findSlackUser("a@example.com")).toMatch(/^mock-user-/);
  await addToChannel(id, "mock-user-1");
  expect(calls).toEqual([]);
});
