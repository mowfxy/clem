import type { Plan } from "./types";
export type WorkflowCheckpoint = {
  signature: string;
  tasks: Plan["tasks"];
  updatedAt: number;
};
export async function workflowSignature(plan: Plan, context: string) {
  const definitions = plan.tasks.map(
    ({ id, title, instructions, output, model, reasoning, dependsOn }) => ({
      id,
      title,
      instructions,
      output,
      model,
      reasoning,
      dependsOn,
    }),
  );
  const bytes = new TextEncoder().encode(
    JSON.stringify({ goal: plan.goal, definitions, context }),
  );
  return Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    (v) => v.toString(16).padStart(2, "0"),
  ).join("");
}
export function resumeWorkflow(
  plan: Plan,
  signature: string,
  checkpoint?: WorkflowCheckpoint,
): Plan {
  const reusable = checkpoint?.signature === signature;
  const saved = new Map(
    (reusable ? checkpoint.tasks : [])
      .filter((t) => t.status === "complete" && t.result)
      .map((t) => [t.id, t.result]),
  );
  // A finished step counts once everything it depends on does, whatever order the plan lists them in.
  const completed = new Set<string>();
  for (let more = true; more; ) {
    more = false;
    for (const task of plan.tasks)
      if (
        !completed.has(task.id) &&
        saved.has(task.id) &&
        task.dependsOn.every((id) => completed.has(id))
      ) {
        completed.add(task.id);
        more = true;
      }
  }
  return {
    ...plan,
    tasks: plan.tasks.map((task) =>
      completed.has(task.id)
        ? { ...task, status: "complete", result: saved.get(task.id) }
        : { ...task, status: "pending", result: undefined },
    ),
  };
}
