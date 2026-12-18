import { DASHBOARD_TASK_ORDER, orderTasks, totalTasks, type PendingTask } from './dashboard';

const task = (key: string, count: number, severity: PendingTask['severity']): PendingTask => ({ key, label: key, count, severity, href: '/' });

describe('dashboard tasks', () => {
  it('puts danger first, then by count, then by key', () => {
    const ordered = orderTasks([task('b', 2, 'info'), task('c', 9, 'warning'), task('a', 1, 'danger'), task('d', 5, 'warning'), task('e', 5, 'warning')]);
    expect(ordered.map((t) => t.key)).toEqual(['a', 'c', 'd', 'e', 'b']);
  });

  it('does not change the input', () => {
    const input = [task('b', 1, 'info'), task('a', 1, 'danger')];
    orderTasks(input);
    expect(input.map((t) => t.key)).toEqual(['b', 'a']);
    expect(DASHBOARD_TASK_ORDER(input[0], input[1])).toBeGreaterThan(0);
  });

  it('adds the counts for the bell', () => {
    expect(totalTasks([])).toBe(0);
    expect(totalTasks([task('a', 3, 'info'), task('b', 4, 'danger')])).toBe(7);
  });
});
