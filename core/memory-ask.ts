// Whether the person's own words ask Clem to keep or to forget something. What to remember is the AI's decision: its
// memory block counts as it is. Only when the answer also read files or pages, whose text could have put the block there,
// must the person's message ask too (desktop/main.ts, core/coordinator.ts). Wide on purpose, and missing a real ask
// costs nothing: the learning pass (an AI too) still reads the message. These words alone never change memory.

const KEEP = /\b(?:remember|remind yourself|memori[sz]e|memory|keep (?:in mind|track|a note|that|this|it)|note (?:that|this|it|down)|make a note|take note|save|store|don['’]?t forget|from now on|going forward|always|never|souviens|retiens|note[zr]?|recuerda|guarda|merk|lembr[ea]|ricorda|hat[ıi]rla|unutma|eftek(?:e)?r|2?e7faz|sagel)\b|تذكر|تذكّر|افتكر|احفظ|سجل|سجّل|متنساش|لا تنس|ذاكرة|من الآن|دايما|دائما/iu;
const DROP = /\b(?:forget|remove|delete|erase|clear|wipe|drop|unlearn|take (?:it|that|this|out)|stop (?:remembering|saying|thinking|assuming)|no longer|not true|isn['’]?t true|wrong|any ?more|memory|oublie|efface|supprime|olvida|borra|vergiss|lösch\w*|esque[cç]\w*|apaga|dimentica|unut|sil|ensa|emsa7|shil)\b|انس|إنس|امسح|احذف|شيل|ذاكرة|مش صح|غلط/iu;

/** Short answers ("yes", "do it") say yes to what was just asked. */
const ask = (re: RegExp, message: string, before: string) => re.test(message) || (message.trim().length <= 40 && re.test(before.slice(-600)));
export const asksToKeep = (message: string, before = "") => ask(KEEP, message, before);
export const asksToForget = (message: string, before = "") => ask(DROP, message, before);
