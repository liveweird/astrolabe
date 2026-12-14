import { Box } from "@mantine/core";
import { useTranslation } from "react-i18next";
import type { TeamDrivenProject } from "../api/teams";
import { drivesLine, drivesSentence } from "../utils/drives";
import { SecondLine, TwoLineName } from "./PlanProjectCells";
import SlackCell from "./SlackCell";

/**
 * The Slack cell with the driven ends (2.5.0, page-neutral since 2.6.0): the shared `SlackCell` as it is (the figure toward the milestone's OWN project's end), and - for a milestone
 * that drives the end of other projects (`drives`, from the view's `criticalChain.drivenProjects`) - a second dimmed line, "drives Z" or "drives 3 projects", with every name in the `title`.
 * The line is plain text (never a link: one stop per cell, no new roving tab stop); without `drives` the cell IS the `SlackCell`, nothing around it. `absent` (a project
 * page's ghost row the server's upstream list does not name) is the `SlackCell`'s "—": a ghost row
 * on the way toward a driven project's end (2.9.0) may be one, and still says what it drives.
 */
export default function DrivesSlackCell({ slackDays, critical, drives, absent }: { slackDays: number | null; critical: boolean; drives: readonly TeamDrivenProject[]; absent?: boolean }) {
  const { t } = useTranslation();
  const figure = <SlackCell slackDays={slackDays} critical={critical} absent={absent} />;
  if (drives.length === 0) return figure;
  return (
    <Box data-drives={drives.length} title={drivesSentence(t, drives)} style={{ minWidth: 0 }}>
      <TwoLineName first={figure} second={<SecondLine>{drivesLine(t, drives)}</SecondLine>} />
    </Box>
  );
}
