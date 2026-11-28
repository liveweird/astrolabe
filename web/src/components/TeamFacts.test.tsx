import { describe, expect, test } from "vitest";
import { screen } from "@testing-library/react";
import TeamFacts from "./TeamFacts";
import type { TeamView, WeekLoad } from "../api/teams";
import { renderWithProviders } from "../test/render";

const week = (weekStart: string, over: Partial<WeekLoad> = {}): WeekLoad => ({ weekStart, load: 8, capacity: 10, overloaded: false, overloadMd: null, maxWip: 1, wipExceeded: false, ...over });

/** The facts line reads only the weeks, the two milestone lists, the dependencies, the idle gaps, the order and the team id. */
const viewOf = (weeks: WeekLoad[]) => ({ team: { id: 7 }, weeks, scheduled: [], unscheduled: [], dependencies: [], idleGaps: [], order: { custom: false } }) as unknown as TeamView;

describe("TeamFacts: the overloaded-weeks badge", () => {
  test("counts a week over in a pool (the total fine) like the Teams table and Home do, and a week over in total once", () => {
    renderWithProviders(
      <TeamFacts
        view={viewOf([
          week("2027-02-01", { poolOverloaded: true }),
          week("2027-02-08", { overloaded: true, overloadMd: 1, poolOverloaded: true }),
          week("2027-02-15"),
        ])}
      />,
    );
    expect(screen.getByText("2 weeks overloaded")).toBeInTheDocument();
  });

  test("says nothing for weeks that are fine, and a poolOverloaded of false or absent counts for nothing", () => {
    renderWithProviders(<TeamFacts view={viewOf([week("2027-02-01"), week("2027-02-08", { poolOverloaded: false })])} />);
    expect(screen.queryByText(/overloaded/)).toBeNull();
  });
});
