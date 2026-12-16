import type { ParseKeys } from "i18next";
import type { en } from "../i18n";
import { baselinesPath } from "./baselineLinks";
import { publicHolidaysPath } from "./calendarLinks";
import { capacityPoolsPath } from "./capacityPoolLinks";
import { deviationsPath } from "./deviationLinks";
import { flowConnectionsPath } from "./flowLinks";
import { jiraConnectionsPath } from "./jiraLinks";
import { peoplePath } from "./peopleLinks";
import { planPath, projectsPath, roadmapPath } from "./planLinks";
import { teamsPath } from "./teamLinks";
import { usersPath } from "./userLinks";

export type TutorialIllustrationKind = "plan" | "roadmap" | "baselines" | "capacityPools" | "deviations";

type TutorialAnchor = "page-heading" | "navigation" | "search" | "user-menu";
type Feature = keyof typeof en.tutorials.features;
type StepKey = `tutorials.features.${Feature}.s${1 | 2 | 3}` | `tutorials.quick.s${1 | 2 | 3 | 4}`;

export type TutorialStep = {
  title: ParseKeys;
  body: ParseKeys;
  target?: TutorialAnchor;
  illustration?: TutorialIllustrationKind;
};

function step(key: StepKey, options: Pick<TutorialStep, "target" | "illustration"> = {}): TutorialStep {
  return { title: `${key}.title`, body: `${key}.body`, ...options };
}

function guide(feature: Feature, illustration?: TutorialIllustrationKind): readonly TutorialStep[] {
  return [
    step(`tutorials.features.${feature}.s1`, { target: "page-heading" }),
    step(`tutorials.features.${feature}.s2`, { illustration }),
    step(`tutorials.features.${feature}.s3`),
  ];
}

export const appTour = [
  step("tutorials.quick.s1"),
  step("tutorials.quick.s2", { target: "navigation" }),
  step("tutorials.quick.s3", { target: "search" }),
  step("tutorials.quick.s4", { target: "user-menu" }),
];

// The library takes its grouping, labels and access rules from visibleSections. This maps its
// landing routes to authored steps, with tutorials.test.ts guarding against drift in either direction.
export const featureTutorials: Readonly<Record<string, readonly TutorialStep[] | undefined>> = {
  "/": guide("home"),
  [planPath]: guide("plan", "plan"),
  [roadmapPath]: guide("roadmap", "roadmap"),
  [projectsPath]: guide("projects"),
  [baselinesPath]: guide("baselines", "baselines"),
  [teamsPath]: guide("teams"),
  [capacityPoolsPath]: guide("capacityPools", "capacityPools"),
  [peoplePath]: guide("people"),
  [publicHolidaysPath]: guide("publicHolidays"),
  [deviationsPath]: guide("deviations", "deviations"),
  [jiraConnectionsPath]: guide("jira"),
  [flowConnectionsPath]: guide("flow"),
  [usersPath]: guide("users"),
  "/feature-flags": guide("featureFlags"),
};
