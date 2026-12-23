import type { Space } from '../../core/types';
import { dayLabel, dayOfPlans, daysBetween, type PlanTask, type SpacePlan } from '../../core/plans';
import { Icon } from '../Icons';

/** Home's "Today's plan": what every subject's and project's plan asks for today, a column each, ticked off right here.
 *  Work left from earlier days comes after today's. Plans with nothing today are one quiet line underneath. */
const SHOWN = 5;

/** At most SHOWN tasks, open ones first in line for a place, still in the plan's own order. */
function fit(tasks: PlanTask[]) {
  if (tasks.length <= SHOWN) return tasks;
  const keep = new Set([...tasks.filter((t) => !t.done), ...tasks.filter((t) => t.done)].slice(0, SHOWN));
  return tasks.filter((t) => keep.has(t));
}

export function TodayPlan({ plans, spaces, today, onOpen, onToggle }: {
  plans: SpacePlan[]; spaces: Space[]; today: string; onOpen: (spaceId: string) => void; onToggle: (planId: string, taskId: string) => void;
}) {
  const named = plans.flatMap((plan) => { const space = spaces.find((s) => s.id === plan.spaceId); return space ? [{ space, ...dayOfPlans(plan, today) }] : []; });
  const busy = named.filter((p) => p.tasks.length), quiet = named.filter((p) => !p.tasks.length && p.next);
  if (!busy.length && !quiet.length) return null;
  const work = busy.flatMap((p) => p.tasks.filter((t) => t.kind !== 'milestone')), done = work.filter((t) => t.done).length;

  return <section className="sw sw-plan" aria-label="Today's plan">
    <h2 className="sw-title"><Icon name="cmd-plan" size={15} /><span>Today’s plan</span>{work.length > 0 && <small className="sw-note">{done === work.length ? 'All done' : `${done} of ${work.length} done`}</small>}</h2>
    {busy.length ? <div className="tp-cols">
      {busy.map(({ plan, space, tasks }) => { const shown = fit(tasks); return <div className="tp-col" key={plan.id}>
        <button type="button" className="tp-name" onClick={() => onOpen(space.id)} title={`Open the plan for ${space.name}`}>{space.name}</button>
        <ul>{shown.map((t) => <Row key={t.id} task={t} today={today} onToggle={() => onToggle(plan.id, t.id)} />)}</ul>
        {tasks.length > shown.length && <button type="button" className="tp-more" onClick={() => onOpen(space.id)}>{tasks.length - shown.length} more</button>}
      </div>; })}
    </div> : <p className="sw-empty">Nothing planned for today.</p>}
    {quiet.length > 0 && <div className="tp-next"><span>Next up</span>
      {quiet.map(({ plan, space, next }) => <button type="button" key={plan.id} onClick={() => onOpen(space.id)} title={next!.title}><b>{space.name}</b> {next!.due ? dayLabel(next!.due, today) : 'Any time'}</button>)}
    </div>}
  </section>;
}

function Row({ task, today, onToggle }: { task: PlanTask; today: string; onToggle: () => void }) {
  const late = !task.done && !!task.due && task.due < today ? daysBetween(task.due, today) : 0;
  const side = late ? (late === 1 ? '1 day late' : `${late} days late`) : task.due === today ? task.time : undefined;
  const text = <><span className="tp-text">{task.title}</span>{side && <time data-late={late > 0 || undefined}>{side}</time>}</>;
  // A quiz or an exam happens by itself: it is marked, not ticked.
  if (task.kind === 'milestone') return <li className="tp-row tp-event"><i aria-hidden="true" />{text}</li>;
  return <li><button type="button" role="checkbox" aria-checked={!!task.done} className="tp-row" onClick={onToggle} title={task.notes}>
    <i aria-hidden="true">{task.done && <Icon name="check" size={11} />}</i>{text}
  </button></li>;
}
