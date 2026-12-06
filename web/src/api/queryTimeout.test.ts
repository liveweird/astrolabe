import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { jsonRequest, shouldRetryQuery } from "./http";

const DEADLINE_MS = 30_000;

/** A fetch the browser abandons at its 30 s deadline, as `timeoutSignal()` does for a frozen database or network. */
const hungFetch = () =>
  vi.fn(
    () =>
      new Promise<Response>((_resolve, reject) => {
        setTimeout(() => reject(new DOMException("The operation timed out.", "TimeoutError")), DEADLINE_MS);
      }),
  );

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.setItem("astrolabe.auth.token", "fake-token");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});

test("a read the browser abandons after 30 s fails once, with no retry on top of the deadline", async () => {
  const fetchMock = hungFetch();
  vi.stubGlobal("fetch", fetchMock);
  const client = new QueryClient();
  const read = client.fetchQuery({ queryKey: ["frozen"], queryFn: () => jsonRequest("/api/v1/views/home"), retry: shouldRetryQuery });
  const outcome = read.then(
    () => "ok",
    (err: unknown) => (err instanceof DOMException ? err.name : "other"),
  );

  await vi.advanceTimersByTimeAsync(DEADLINE_MS);

  expect(await outcome).toBe("TimeoutError");
  expect(fetchMock).toHaveBeenCalledTimes(1);
  // No retry timer is left waiting: nothing more is requested however long the page waits.
  await vi.advanceTimersByTimeAsync(3 * DEADLINE_MS);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test("a read that fails with a network error is still retried, twice at most", async () => {
  const fetchMock = vi.fn(() => Promise.reject(new TypeError("Failed to fetch")));
  vi.stubGlobal("fetch", fetchMock);
  const client = new QueryClient();
  const outcome = client
    .fetchQuery({ queryKey: ["blip"], queryFn: () => jsonRequest("/api/v1/views/home"), retry: shouldRetryQuery })
    .then(
      () => "ok",
      () => "failed",
    );

  await vi.advanceTimersByTimeAsync(10_000);

  expect(await outcome).toBe("failed");
  expect(fetchMock).toHaveBeenCalledTimes(3);
});
