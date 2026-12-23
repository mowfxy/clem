import { blockPrint } from "./chat-sessions.ts";
import type { Part } from "../core/message-parts.ts";

/** One named part of a message's own context (a paragraph of the folder note, a tool guide, one figure recipe). `group`:
 *  the heading it stands under with others like it, one line each; it is written once above those that are sent. */
export type Block = Part & { group?: string };
export function renderBlocks(blocks: Block[]) {
  let out = "", group: string | undefined;
  for (const b of blocks) {
    if (b.group && b.group === group) out += "\n" + b.text;
    else out += (out ? "\n\n" : "") + (b.group ? b.group + "\n" : "") + b.text;
    group = b.group;
  }
  return out;
}
/** A block's fingerprint: by its name, so a kept session holds the version it last received and going back to an earlier
 *  one sends that again. */
export const contextPrint = (b: Block) => `context:${b.part.replace(/:/g, ";")}:` + blockPrint(b.text);
