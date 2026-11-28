import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { jsonResponse } from "../test/http";
import { POOLS_QUERY_KEY, usePools } from "./usePools";

function clientAndWrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return { client, wrapper };
}

const pool = (id: number, name: string, isDefault = false) => ({ id, name, description: null, isDefault, createdAt: 1, updatedAt: 1 });

describe("usePools", () => {
  beforeEach(() => {
    localStorage.setItem("astrolabe.auth.token", "fake-token");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  test("is unsettled until the read answers, then exposes byId, the default's id and whether the registry holds two or more pools", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(jsonResponse(200, { items: [pool(1, "Product", true), pool(2, "Maintenance")] }))));
    const { client, wrapper } = clientAndWrapper();
    const { result } = renderHook(() => usePools(), { wrapper });
    expect(result.current).toMatchObject({ pools: [], defaultId: null, multiple: false, settled: false, failed: false });
    await waitFor(() => expect(result.current.settled).toBe(true));
    expect(result.current.defaultId).toBe(1);
    expect(result.current.multiple).toBe(true);
    expect(result.current.byId.get(2)?.name).toBe("Maintenance");
    expect(client.getQueryData(POOLS_QUERY_KEY)).toHaveLength(2);
  });

  test("one pool is not multiple", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(jsonResponse(200, { items: [pool(1, "General", true)] }))));
    const { wrapper } = clientAndWrapper();
    const { result } = renderHook(() => usePools(), { wrapper });
    await waitFor(() => expect(result.current.settled).toBe(true));
    expect(result.current.multiple).toBe(false);
    expect(result.current.defaultId).toBe(1);
  });

  test("a failed read is failed, not settled, and says nothing is multiple", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(jsonResponse(500, { title: "x", status: 500 }))));
    const { wrapper } = clientAndWrapper();
    const { result } = renderHook(() => usePools(), { wrapper });
    await waitFor(() => expect(result.current.failed).toBe(true));
    expect(result.current).toMatchObject({ settled: false, multiple: false, defaultId: null });
  });
});
