import { ActionButton } from "@/features/scheduling/forms";
import type { Interview } from "@/features/scheduling/store";
import { getDb } from "@/lib/db";
import { chooseRecording } from "./actions";
import { stepsOf } from "./steps";

/** On the candidate's booking page. Refusing works by itself: the notetaker is then never sent. */
export async function RecordingNotice({ interview: i }: { interview: Interview }) {
  const refused = Boolean((await stepsOf(await getDb(), i.id)).no_recording);
  return (
    <div>
      <p>
        {refused
          ? "Your interview will not be recorded."
          : "An AI notetaker, Fireflies, joins the call to write a transcript. You can say no, and it does not affect your application."}
      </p>
      <ActionButton action={chooseRecording.bind(null, i.candidate_token, refused)} label={refused ? "Allow the notetaker" : "Do not record my interview"} />
    </div>
  );
}
