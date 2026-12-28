/**
 * What a CLI's tool call is doing, in a few words for the chat's status line ("Reading Week 3.pdf…"), so the person
 * sees which of their files the AI is opening, searching or writing instead of "Using a tool…". Names are Claude
 * Code's (Read, Grep…), Grok's (read_file, search…) and the Kinetra tool's; null when there is nothing better to say.
 */
const KINETRA: Record<string, string> = {
  call: "Working it out with Kinetra…", pdf: "Typesetting the PDF…", docx: "Writing the Word document…", pptx: "Building the slides…",
  xlsx: "Building the spreadsheet…", file: "Saving the file…", image: "Drawing the figure…", figure: "Adjusting the figure…", look: "Looking at the page…",
  crop: "Cropping a figure…", regions: "Finding the figures…", editpdf: "Editing the PDF…", read: "Reading a file…",
  search: "Searching your files…", files: "Listing your files…", find: "Finding the file…", recipes: "Checking figure recipes…",
  batch: "Running several Kinetra requests…",
  "guc.schedule": "Checking your GUC schedule…", "guc.deadlines": "Checking your deadlines…", "guc.announcements": "Reading CMS announcements…",
  "guc.materials": "Listing the course's CMS files…", "guc.read": "Reading a CMS file…", "guc.search": "Searching CMS…", "guc.grades": "Checking your grades…", "guc.grading": "Finding how your courses are graded…", "guc.planner": "Working out your grades…", "guc.evaluate": "Checking your GUC evaluations…",
  "guc.settings": "Changing the subject's GUC settings…", "guc.help": "Checking the GUC tools…", "clem.watch": "Setting up a watch…", "clem.unwatch": "Stopping a watch…", "clem.watches": "Checking what Clem watches for…", "clem.mute": "Muting that kind of news…", "clem.unmute": "Unmuting…", "clem.mutes": "Checking what is muted…", "clem.undo": "Undoing that…", "clem.calendar": "Checking your schedule…", "clem.remind": "Setting a reminder…", "clem.reminders": "Checking your reminders…", "clem.unremind": "Cancelling a reminder…", "clem.study": "Finding time to study…", "clem.prefs": "Saving your preferences…", "clem.routine": "Setting up a routine…", "clem.routines": "Checking your routines…", "clem.unroutine": "Stopping a routine…", "clem.run_routine": "Running a routine…",
  "clem.handoff": "Opening a chat for it…", "clem.threads": "Looking at the threads…", "clem.toMain": "Sending it to your main thread…", "clem.editOpen": "Editing the open file…", "clem.studySet": "Saving the study set…", "telegram.sendFile": "Sending the file to Telegram…", "telegram.pair": "Getting Telegram ready…",
};

/** The last two parts of a path ("Lectures/Week 3.pdf"), without Clem's own folders in front. */
export function shortPath(path: unknown) {
  const parts = String(path || "").replace(/\\/g, "/").split("/").filter(Boolean);
  const tail = parts.slice(-2);
  if (tail.length === 2 && /^(Files|Attachments|Made|_text|Drafts|Outputs|chat-[0-9a-f]{8})$/.test(tail[0])) tail.shift();
  // _text/Week 3.pdf.txt is Clem's reading of Week 3.pdf: name the document.
  const text = tail.join("/").replace(/\.(pdf|docx?|pptx?|xlsx?)\.txt$/i, ".$1");
  return text.length > 60 ? "…" + text.slice(-58) : text;
}

const quoted = (text: unknown) => { const t = String(text || "").trim().replace(/\s+/g, " "); return t ? `“${t.length > 50 ? t.slice(0, 48) + "…" : t}”` : ""; };

export function describeTool(name: string, input: any): string | null {
  const n = String(name || ""), i = input && typeof input === "object" ? input : {};
  // Grok reaches MCP tools through use_tool {tool_name, tool_input}.
  if (n === "use_tool" && typeof i.tool_name === "string") return describeTool(i.tool_name, i.tool_input);
  const path = i.file_path ?? i.path ?? i.target_file ?? i.filename ?? i.file;
  if (/kinetra/i.test(n)) {
    const request = typeof i.action === "string" ? i : (Object.values(i)[0] as any) || {};
    const action = String(request.action || "");
    if (action === "pdf" && request.title) return `Typesetting “${String(request.title).slice(0, 50)}”…`;
    if ((action === "read" || action === "look") && (request.file || request.path || request.name)) return `${action === "look" ? "Looking at" : "Reading"} ${shortPath(request.file || request.path || request.name)}…`;
    return KINETRA[action] || "Working with Kinetra…";
  }
  // A page picture Kinetra handed Grok as a file (desktop/grok.ts picturesAsFiles).
  if (/^(Read|read_file|view|open_file)$/i.test(n) && /(^|[\\/])\.kinetra-[^\\/]+[\\/][^\\/]+$/.test(String(path || ""))) return "Looking at the page…";
  if (/^(Read|read_file|view|open_file)$/i.test(n)) return path ?`Reading ${shortPath(path)}…` : "Reading a file…";
  if (/^(Write|write|write_file|create_file)$/i.test(n)) return path ? `Writing ${shortPath(path)}…` : "Writing a file…";
  if (/^(Edit|MultiEdit|edit|edit_file|str_replace|NotebookEdit)$/i.test(n)) return path ? `Editing ${shortPath(path)}…` : "Editing a file…";
  if (/^(Grep|grep|search|search_files|ripgrep)$/i.test(n)) return i.pattern || i.query ? `Searching the files for ${quoted(i.pattern ?? i.query)}…` : "Searching the files…";
  if (/^(Glob|glob|list_dir|list_directory|ls|find_files)$/i.test(n)) return i.path ? `Looking through ${shortPath(i.path)}…` : "Looking through the folder…";
  if (/^(Task|Agent)$/.test(n)) return i.description ? `Handing off: ${String(i.description).slice(0, 60)}…` : "Handing part of the work to a helper…";
  if (/^(TodoWrite|TaskCreate|TaskUpdate|TaskList|TaskGet)$/.test(n)) return "Planning the steps…";
  if (/^(WebFetch|web_fetch|fetch)$/i.test(n)) { try { return `Reading ${new URL(String(i.url)).hostname.replace(/^www\./, "")}…`; } catch { return "Reading a web page…"; } }
  if (/web_?search|search_web/i.test(n)) return i.query ? `Searching the web for ${quoted(i.query)}…` : "Searching the web…";
  return null;
}

/**
 * How a CLI used its turns: model steps that asked for tools, and the tool calls in them. Every step re-reads the
 * whole conversation, so calls per step is the number that says whether the model batches. Counted the same way for
 * every CLI from its own stream: Claude Code and Grok send each step's tool calls under one message id; Codex marks
 * each new model output (its reasoning or a message) before the calls it makes.
 */
export class StepCounter {
  steps = 0;
  calls = 0;
  private step = "";
  private seen = new Set<string>();
  /** One tool call in step `step`; `call` (its id) keeps a call sent twice in the stream from counting twice. */
  add(step: string, call?: string) {
    if (call) { if (this.seen.has(call)) return; this.seen.add(call); }
    if (step !== this.step) { this.step = step; this.steps++; }
    this.calls++;
  }
  /** Claude Code's and Grok's stream: tool calls in a top-level assistant message (a subagent's are its own work). */
  read(event: any) {
    if (event?.type !== "assistant" || event.parent_tool_use_id) return;
    const id = String(event.message?.id || "");
    for (const part of event.message?.content || []) if (part?.type === "tool_use" || part?.type === "server_tool_use") this.add(id || String(part.id), part.id);
  }
}
