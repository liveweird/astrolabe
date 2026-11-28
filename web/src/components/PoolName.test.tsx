import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { screen } from "@testing-library/react";
import { jsonResponse, routeFetch } from "../test/http";
import { renderWithProviders } from "../test/render";
import PoolName from "./PoolName";

const pool = { id: 1, name: "Product", description: null, isDefault: true, createdAt: 1, updatedAt: 1 };

describe("PoolName", () => {
  beforeEach(() => {
    localStorage.setItem("astrolabe.auth.token", "fake-token");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  test("names a pool of the registry as plain text", async () => {
    vi.stubGlobal("fetch", routeFetch({ "GET /api/v1/capacity-pools": { items: [pool] } }));
    renderWithProviders(<PoolName poolId={1} />);
    expect(await screen.findByText("Product")).toBeInTheDocument();
  });

  test("a pool the registry lacks is read for once more, then reads as a neutral deleted pool", async () => {
    const fetch = routeFetch({ "GET /api/v1/capacity-pools": { items: [pool] } });
    vi.stubGlobal("fetch", fetch);
    renderWithProviders(<PoolName poolId={9} />);
    expect(await screen.findByText("Deleted pool")).toBeInTheDocument();
    // The first read, and the one re-read for this id: no more, however often it renders.
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  test("a pool another session created meanwhile is named after the re-read, and never called deleted", async () => {
    let reads = 0;
    vi.stubGlobal(
      "fetch",
      routeFetch({
        "GET /api/v1/capacity-pools": () => ({ items: ++reads === 1 ? [pool] : [pool, { ...pool, id: 9, name: "Maintenance", isDefault: false }] }),
      }),
    );
    renderWithProviders(<PoolName poolId={9} />);
    expect(await screen.findByText("Maintenance")).toBeInTheDocument();
    expect(screen.queryByText("Deleted pool")).not.toBeInTheDocument();
  });

  test("when the re-read fails the id is said, not a deletion", async () => {
    let reads = 0;
    vi.stubGlobal(
      "fetch",
      routeFetch({ "GET /api/v1/capacity-pools": () => (++reads === 1 ? { items: [pool] } : jsonResponse(500, { title: "x", status: 500 })) }),
    );
    renderWithProviders(<PoolName poolId={9} />);
    expect(await screen.findByText("Pool 9")).toBeInTheDocument();
    expect(screen.queryByText("Deleted pool")).not.toBeInTheDocument();
  });

  test("while the registry is unread nothing is said, and when it could not be read the id is", async () => {
    vi.stubGlobal("fetch", routeFetch({ "GET /api/v1/capacity-pools": jsonResponse(500, { title: "x", status: 500 }) }));
    renderWithProviders(<PoolName poolId={9} />);
    expect(screen.queryByText(/pool/i)).not.toBeInTheDocument();
    expect(await screen.findByText("Pool 9")).toBeInTheDocument();
    expect(screen.queryByText("Deleted pool")).not.toBeInTheDocument();
  });
});
