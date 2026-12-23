// Turns speech into text in a process of its own (desktop/speech.ts), so the 2 GB model leaves memory when it ends and a
// graphics driver that crashes takes this down, never Clem. Messages: { id, op: "load" } and { id, op: "text", audio }.
import { TranscribeModel } from "transcribe-cpp";

const [file, backend] = process.argv.slice(2);
let model;
const load = () => (model ??= TranscribeModel.load(file, { backend }));

process.on("message", async ({ id, op, audio }) => {
  try {
    const ready = await load();
    if (op !== "text") return process.send({ id, ok: true });
    // No language is named: the model hears which one it is, also when two are mixed. "clean" leaves out "uh" and repeats.
    const { text } = await ready.transcribe(audio, { transcriptStyle: "clean", timestamps: "none" });
    process.send({ id, ok: true, text: text.trim() });
  } catch (error) {
    process.send({ id, ok: false, error: String(error?.message || error).slice(0, 500) });
  }
});
process.on("disconnect", () => process.exit(0));
