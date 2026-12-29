import { isLive } from "../config";
import { sha256 } from "../crypto";
import { deliverTo } from "../demo-inbox";
import { requestJson } from "./http";

/** Slack says why it refused in `code`, such as "name_taken". */
export class SlackError extends Error {
  constructor(method: string, public code: string, needed?: string) {
    super(`Slack refused ${method}: ${code}${needed ? ` (needs ${needed})` : ""}`);
  }
}

/** Sends the values in the body, so an email address never appears in a web address. */
export async function slackApi<T = object>(method: string, values: Record<string, string>): Promise<T> {
  const reply = await requestJson<{ ok: boolean; error?: string; needed?: string } & T>("Slack", `https://slack.com/api/${method}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.SLACK_BOT_TOKEN}` },
    body: new URLSearchParams(values),
  });
  // Slack reports most errors inside a successful reply.
  if (!reply.ok) throw new SlackError(method, reply.error ?? "unknown error", reply.needed);
  return reply;
}

/** Without this, text such as <!channel> in someone's name would notify everyone. */
export const escapeSlack = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const mockId = (kind: string, value: string) => `mock-${kind}-${sha256(value.toLowerCase()).slice(0, 10)}`;

/** `changedAt` is the last change to the account. Slack does not say when an account was made, only that it was not later than this. */
export interface SlackAccount { id: string; changedAt: Date }

/** The person's Slack account, or null if nobody active in the workspace has this address. */
export async function findSlackAccount(email: string): Promise<SlackAccount | null> {
  if (!isLive.slack()) return { id: mockId("user", email), changedAt: new Date() };
  try {
    const { user } = await slackApi<{ user: { id: string; deleted?: boolean; updated?: number } }>("users.lookupByEmail", { email: deliverTo(email) });
    return user.deleted ? null : { id: user.id, changedAt: new Date((user.updated ?? 0) * 1000) };
  } catch (error) {
    if (error instanceof SlackError && error.code === "users_not_found") return null;
    throw error;
  }
}

export const findSlackUser = async (email: string) => (await findSlackAccount(email))?.id ?? null;

interface Channel { id: string; name: string; is_private: boolean }

/** Returns the private channel with this name, and creates it if needed. Needs groups:write and groups:read. */
export async function privateChannel(name: string): Promise<string> {
  if (!isLive.slack()) return mockId("channel", name);
  try {
    const { channel } = await slackApi<{ channel: Channel }>("conversations.create", { name, is_private: "true" });
    if (!channel.is_private) throw new Error(`Slack made #${name} public`);
    return channel.id;
  } catch (error) {
    if (!(error instanceof SlackError && error.code === "name_taken")) throw error;
  }
  let cursor = "";
  do {
    const page = await slackApi<{ channels: Channel[]; response_metadata?: { next_cursor?: string } }>("conversations.list", {
      types: "private_channel", exclude_archived: "true", limit: "200", ...(cursor && { cursor }),
    });
    const found = page.channels.find((channel) => channel.name === name && channel.is_private);
    if (found) return found.id;
    cursor = page.response_metadata?.next_cursor ?? "";
  } while (cursor);
  // Never fall back to a public channel: anyone who has only just signed could read it.
  throw new Error(`#${name} already exists, but it is public, archived or closed to the app. Rename it, or make it private and add the app.`);
}

/** Adds one person. Safe to repeat. */
export async function addToChannel(channelId: string, userId: string): Promise<void> {
  if (!isLive.slack()) return;
  try {
    await slackApi("conversations.invite", { channel: channelId, users: userId });
  } catch (error) {
    if (!(error instanceof SlackError && error.code === "already_in_channel")) throw error;
  }
}
