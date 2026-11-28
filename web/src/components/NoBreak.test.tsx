import { describe, expect, test } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithProviders } from "../test/render";
import EntitySentence from "./EntitySentence";
import NoBreak from "./NoBreak";

describe("NoBreak", () => {
  test("keeps its figure in one span that never wraps, inside a sentence", () => {
    renderWithProviders(
      <p>
        <EntitySentence text={(marks) => `Total: ${marks.total}, then more words`} slots={{ total: <NoBreak>33.5 man-days</NoBreak> }} />
      </p>,
    );
    const figure = screen.getByText("33.5 man-days");
    expect(figure.tagName).toBe("SPAN");
    expect(figure.className).toContain("noBreak");
    expect(figure.parentElement?.textContent).toBe("Total: 33.5 man-days, then more words");
  });
});
