/** New-project preview only; existing drafts and explicit choices keep their saved month. */
export function newProjectBusinessMonth(created = new Date()): string {
  const previous = new Date(created.getFullYear(), created.getMonth() - 1, 1);
  return `${previous.getFullYear()}-${String(previous.getMonth() + 1).padStart(2, '0')}`;
}
