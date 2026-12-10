import { z } from "zod";

const item = z.object({
  question: z.string().trim().min(1).max(2000),
  answer: z.string().trim().min(1).max(4000),
  choices: z.array(z.string().min(1).max(1000)).min(2).max(6).optional(),
  correct: z.number().int().min(0).max(5).optional(),
});

export const studySchema = z.object({
  title: z.string().trim().min(1).max(150),
  items: z.array(item).min(1).max(30),
});

/** A set as it is kept, shared and archived. What the AI writes at once is short (above); an imported Anki or Quizlet deck
 *  isn't (core/flashcard-import.ts MAX_CARDS, MAX_SIDE), and must be archived and shared like any other. */
export const MAX_STORED_ITEMS = 20_000;
export const storedStudySchema = z.object({
  title: z.string().trim().min(1).max(150),
  items: z.array(item.extend({ question: z.string().trim().min(1).max(8_000), answer: z.string().trim().min(1).max(8_000) })).min(1).max(MAX_STORED_ITEMS),
});

export function parseStudy(raw: string, kind: "quiz" | "flashcards") {
  const result = studySchema.parse(
    JSON.parse(
      raw
        .trim()
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/\s*```$/, ""),
    ),
  );

  if (
    kind === "quiz" &&
    result.items.some(
      (x) =>
        !x.choices || x.correct === undefined || x.correct >= x.choices.length,
    )
  )
    throw Error(
      "The model returned an incomplete quiz. Try generating it again.",
    );

  return result;
}

export { studyRequest, studyInstructions } from "./study-request.ts";
