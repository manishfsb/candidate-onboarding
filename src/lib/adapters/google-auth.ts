import { requestJson } from "./http";

let cached: { token: string; expires: number } | undefined;

/** Trades the saved refresh token for a one-hour access token. */
export async function googleHeaders() {
  if (!cached || cached.expires < Date.now() + 60_000) {
    const reply = await requestJson<{ access_token: string; expires_in: number }>(
      "Google sign-in",
      "https://oauth2.googleapis.com/token",
      {
        method: "POST",
        body: new URLSearchParams({
          grant_type: "refresh_token",
          client_id: process.env.GOOGLE_CLIENT_ID!,
          client_secret: process.env.GOOGLE_CLIENT_SECRET!,
          refresh_token: process.env.GOOGLE_REFRESH_TOKEN!,
        }),
      },
    );
    cached = { token: reply.access_token, expires: Date.now() + reply.expires_in * 1000 };
  }
  return { Authorization: `Bearer ${cached.token}`, "Content-Type": "application/json" };
}
