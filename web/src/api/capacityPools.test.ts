import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { jsonResponse } from "../test/http";
import { ApiError } from "./http";
import {
  capacityPoolUsage,
  createCapacityPool,
  deleteCapacityPool,
  isCapacityPoolDefault,
  isCapacityPoolInUse,
  isCapacityPoolLimit,
  isCapacityPoolNameTaken,
  listCapacityPools,
  makeCapacityPoolDefault,
  updateCapacityPool,
} from "./capacityPools";

type FetchMock = ReturnType<typeof vi.fn>;

const conflict = (type: string, detail = "x") => new ApiError(409, { type, detail, title: "Conflict", status: 409 });

describe("capacity pool API wrappers", () => {
  let mockFetch: FetchMock;

  beforeEach(() => {
    mockFetch = vi.fn();
    vi.stubGlobal("fetch", mockFetch);
    localStorage.setItem("astrolabe.auth.token", "fake-token");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  const lastCall = () => mockFetch.mock.calls.at(-1) as [string, RequestInit];

  test("listCapacityPools GETs the registry and unwraps its items", async () => {
    const pool = { id: 1, name: "General", description: null, isDefault: true, createdAt: 1, updatedAt: 1 };
    mockFetch.mockResolvedValue(jsonResponse(200, { items: [pool] }));
    expect(await listCapacityPools()).toEqual([pool]);
    expect(lastCall()[0]).toBe("/api/v1/capacity-pools");
  });

  test("createCapacityPool POSTs the body and answers the pool", async () => {
    mockFetch.mockResolvedValue(jsonResponse(201, { id: 2, name: "Maintenance", description: null, isDefault: false, createdAt: 1, updatedAt: 1 }));
    expect((await createCapacityPool({ name: "Maintenance", description: null })).id).toBe(2);
    const [url, init] = lastCall();
    expect(url).toBe("/api/v1/capacity-pools");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ name: "Maintenance", description: null });
  });

  test("updateCapacityPool PUTs the full body, deleteCapacityPool DELETEs and makeCapacityPoolDefault PUTs the default route, all by id", async () => {
    mockFetch.mockResolvedValue(new Response(null, { status: 204 }));
    await updateCapacityPool(3, { name: "Run", description: "Keep the lights on" });
    expect(lastCall()[0]).toBe("/api/v1/capacity-pools/3");
    expect(lastCall()[1].method).toBe("PUT");
    expect(JSON.parse(lastCall()[1].body as string)).toEqual({ name: "Run", description: "Keep the lights on" });
    await deleteCapacityPool(3);
    expect(lastCall()[0]).toBe("/api/v1/capacity-pools/3");
    expect(lastCall()[1].method).toBe("DELETE");
    await makeCapacityPoolDefault(3);
    expect(lastCall()[0]).toBe("/api/v1/capacity-pools/3/default");
    expect(lastCall()[1].method).toBe("PUT");
  });

  test("the four 409s are told apart by the problem type, and only on a 409", () => {
    expect(isCapacityPoolNameTaken(conflict("urn:astrolabe:problem:capacity-pool-name-taken"))).toBe(true);
    expect(isCapacityPoolLimit(conflict("urn:astrolabe:problem:capacity-pool-limit"))).toBe(true);
    expect(isCapacityPoolInUse(conflict("urn:astrolabe:problem:capacity-pool-in-use"))).toBe(true);
    expect(isCapacityPoolDefault(conflict("urn:astrolabe:problem:capacity-pool-default"))).toBe(true);
    expect(isCapacityPoolNameTaken(conflict("urn:astrolabe:problem:capacity-pool-limit"))).toBe(false);
    expect(isCapacityPoolInUse(new ApiError(400, { type: "urn:astrolabe:problem:capacity-pool-in-use" }))).toBe(false);
    expect(isCapacityPoolDefault(new Error("x"))).toBe(false);
  });

  test("capacityPoolUsage reads the three counts out of the in-use sentence, and is null for anything else", () => {
    const inUse = "urn:astrolabe:problem:capacity-pool-in-use";
    expect(capacityPoolUsage(conflict(inUse, "Capacity pool is still in use by 3 project(s), 1 milestone override(s) and 0 capacity period(s)"))).toEqual({
      projects: 3,
      milestones: 1,
      periods: 0,
    });
    expect(capacityPoolUsage(conflict(inUse, "something else"))).toBeNull();
    expect(capacityPoolUsage(conflict("urn:astrolabe:problem:capacity-pool-default", "in use by 1 project(s), 1 milestone override(s) and 1 capacity period(s)"))).toBeNull();
  });
});
