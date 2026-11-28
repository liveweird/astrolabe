/**
 * Does a Gantt's page name two or more effective pools (2.0)? The Pool column is drawn only then: with one pool in play it would repeat the same
 * word on every row. The rows are the page's scheduled milestones (`effectivePoolId`: the milestone's own pool, else its project's).
 */
export function namesTwoPools(milestones: readonly { effectivePoolId: number }[]): boolean {
  const first = milestones[0]?.effectivePoolId;
  return first !== undefined && milestones.some((milestone) => milestone.effectivePoolId !== first);
}
