import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { isLive } from "../config";

const BUCKET = "resumes";
const localPath = (key: string) => path.join(process.cwd(), ".data", "files", key);
const bucket = () =>
  createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, {
    auth: { persistSession: false },
  }).storage;

/** Build keys from ids we generate, never from the candidate's file name. */
function checkKey(key: string) {
  if (!/^[a-z0-9-]+(\/[a-z0-9-]+)*\.(pdf|docx)$/.test(key)) throw new Error("Invalid file key");
}

/** Creates the private bucket if it is missing. */
export async function prepareStorage() {
  if (!isLive.storage()) return;
  const { data } = await bucket().getBucket(BUCKET);
  if (data) return;
  const { error } = await bucket().createBucket(BUCKET, { public: false });
  if (error) throw new Error(`Could not create file storage: ${error.message}`);
}

export async function saveFile(key: string, content: Buffer, mime: string) {
  checkKey(key);
  if (!isLive.storage()) {
    await mkdir(path.dirname(localPath(key)), { recursive: true });
    return writeFile(localPath(key), content);
  }
  const { error } = await bucket().from(BUCKET).upload(key, content, { contentType: mime, upsert: true });
  if (error) throw new Error(`Could not save the file: ${error.message}`);
}

export async function readStoredFile(key: string): Promise<Buffer> {
  checkKey(key);
  if (!isLive.storage()) return readFile(localPath(key));
  const { data, error } = await bucket().from(BUCKET).download(key);
  if (error) throw new Error(`Could not read the file: ${error.message}`);
  return Buffer.from(await data.arrayBuffer());
}
