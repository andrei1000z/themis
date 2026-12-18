// When a scheduled task is due. A task: { prompt, time: 'HH:MM', repeat: 'daily' | 'weekdays' | 'once', last }.
// `last` starts as the creation time, so a time already past today first runs tomorrow.

/**
 * The start of today's slot if the task should run now, else 0. Only today's slot counts: a task missed on
 * earlier days (app closed) runs once, not once per missed day.
 * @param {{ time: string, repeat: string, last: number }} task @param {Date} [now]
 */
export function dueSlot(task, now = new Date()) {
  const [hours, minutes] = task.time.split(':').map(Number);
  const slot = new Date(now);
  slot.setHours(hours, minutes, 0, 0);
  if (slot > now || (task.repeat === 'weekdays' && [0, 6].includes(slot.getDay()))) return 0;
  return task.last < slot.getTime() ? slot.getTime() : 0;
}
