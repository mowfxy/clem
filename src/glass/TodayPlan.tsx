import type { Space } from '../../core/types';
import { dayLabel, dayOfPlans, daysBetween, type PlanTask, type SpacePlan } from '../../core/plans';
import { Icon } from '../Icons';
import { Illustration } from '../Illustrations';

/** Home's "Today's plan": the work every subject's and project's plan asks for today, a column each, ticked off right
 *  here. Quizzes and deadlines are never in it (they are in Due soon): only what the person planned to do. Work left from earlier days comes after today's. Plans with nothing today are one quiet line underneath.
 *  With no plan to follow, a drawing of a week filling up and the two ways to make one, written into the main thread's box. */
const SHOWN = 5;

/** At most SHOWN tasks, open ones first in line for a place, still in the plan's own order. */
function fit(tasks: PlanTask[]) {
  if (tasks.length <= SHOWN) return tasks;
  const keep = new Set([...tasks.filter((t) => !t.done), ...tasks.filter((t) => t.done)].slice(0, SHOWN));
  return tasks.filter((t) => keep.has(t));
}

export function TodayPlan({ plans, spaces, today, onOpen, onToggle, onMake }: {
  plans: SpacePlan[]; spaces: Space[]; today: string; onOpen: (spaceId: string) => void; onToggle: (planId: string, taskId: string) => void; onMake: (command: string) => void;
}) {
  const named = plans.flatMap((plan) => { const space = spaces.find((s) => s.id === plan.spaceId); return space ? [{ space, ...dayOfPlans(plan, today) }] : []; });
  const busy = named.filter((p) => p.tasks.length), quiet = named.filter((p) => !p.tasks.length && p.next);
  if (!busy.length && !quiet.length) return <section className="sw sw-plan" aria-label="Today's plan">
    <h2 className="sw-title"><Icon name="cmd-plan" size={15} /><span>Today’s plan</span></h2>
    <div className="tp-none">
      <Illustration scene="week" viewBox="100 94 280 206" className="tp-art" />
      <div>
        <p>Nothing planned yet</p>
        <small>Tell Clem about a course and it fits the work around the rest of your week.</small>
        <span><button type="button" onClick={() => onMake('/variable-plan ')}>Plan a whole course</button><button type="button" onClick={() => onMake('/plan ')}>Plan one quiz or project</button></span>
      </div>
    </div>
  </section>;
  const work = busy.flatMap((p) => p.tasks), done = work.filter((t) => t.done).length;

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
  return <li><button type="button" role="checkbox" aria-checked={!!task.done} className="tp-row" onClick={onToggle} title={task.notes}>
    <i aria-hidden="true">{task.done && <Icon name="check" size={11} />}</i>{text}
  </button></li>;
}
