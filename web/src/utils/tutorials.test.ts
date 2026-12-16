import { expect, test } from "vitest";
import { visibleSections } from "./navigation";
import { appTour, featureTutorials } from "./tutorials";

// A new sidebar leaf needs a guide, and a removed leaf must not leave a stranded guide.
test("every sidebar route has a walkthrough starting at its page heading", () => {
  const routes = visibleSections(true).flatMap(({ items }) => items.map(({ to }) => to));
  expect(Object.keys(featureTutorials).sort()).toEqual(routes.sort());
  for (const route of routes) {
    const steps = featureTutorials[route];
    expect(steps?.length).toBeGreaterThan(1);
    expect(steps?.[0].target).toBe("page-heading");
  }
});

test("the quick tour covers navigation, search and the account menu", () => {
  expect(appTour.map(({ target }) => target)).toEqual([undefined, "navigation", "search", "user-menu"]);
});
