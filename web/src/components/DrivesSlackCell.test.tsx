import { describe, expect, test } from "vitest";
import { cleanup, screen } from "@testing-library/react";
import DrivesSlackCell from "./DrivesSlackCell";
import type { TeamDrivenProject } from "../api/teams";
import { renderWithProviders } from "../test/render";

const driven = (projectId: number, projectName: string): TeamDrivenProject => ({ projectId, projectName, milestoneIds: [1] });

describe("DrivesSlackCell", () => {
  test("a milestone that drives nothing is the shared SlackCell alone: no wrapper, no second line, no attribute", () => {
    const { container } = renderWithProviders(<DrivesSlackCell slackDays={4} critical={false} drives={[]} />);
    expect(container.querySelector("span")?.outerHTML).toBe("<span>4 working days</span>");
    expect(container.querySelectorAll("span")).toHaveLength(1);
    expect(container.querySelector("[data-drives]")).toBeNull();
  });

  test("one driven project: the figure stays the milestone's own, a dimmed second line says 'drives Z', as plain text", () => {
    const { container } = renderWithProviders(<DrivesSlackCell slackDays={4} critical={false} drives={[driven(20, "Zeta")]} />);
    const cell = container.querySelector("[data-drives]");
    expect(cell).toHaveAttribute("data-drives", "1");
    expect(cell).toHaveAttribute("title", "drives the end of Zeta");
    expect(cell).toHaveTextContent("4 working days drives Zeta");
    expect(screen.getByText("drives Zeta")).toBeInTheDocument();
    // nothing to tab to or click: the line is not a link
    expect(container.querySelector("a, button, [tabindex]")).toBeNull();
  });

  test("a critical figure keeps its '0 critical path'; several projects read 'drives 3 projects' and every name is in the title", () => {
    const { container } = renderWithProviders(<DrivesSlackCell slackDays={0} critical drives={[driven(20, "Zeta"), driven(21, "Eta"), driven(22, "Theta")]} />);
    const cell = container.querySelector("[data-drives]");
    expect(cell).toHaveAttribute("data-drives", "3");
    expect(cell).toHaveAttribute("title", "drives the end of 3 projects: Zeta; Eta; Theta");
    expect(screen.getByText("drives 3 projects")).toBeInTheDocument();
    expect(cell).toHaveTextContent("0 critical path");
  });

  test("absent (a ghost row the upstream list does not name): the '—' figure with its hidden words, and the drives line beside it; without drives it is the shared '—' alone", () => {
    const { container } = renderWithProviders(<DrivesSlackCell slackDays={null} critical={false} absent drives={[driven(20, "Zeta")]} />);
    expect(container.querySelector("[data-drives]")).toHaveTextContent("—not upstream of this project's end drives Zeta");
    cleanup();
    const plain = renderWithProviders(<DrivesSlackCell slackDays={null} critical={false} absent drives={[]} />);
    expect(plain.container.querySelector("[data-drives]")).toBeNull();
    expect(plain.container).toHaveTextContent("—");
  });
});
