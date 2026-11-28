import { ApiError } from "../api/http";
import type { OutlineDoc } from "./outlineEdit";

/**
 * The outline's draft and its save loop, framework-free (`outlines-web.md` "The save loop"): the local document with a bounded undo history, and the
 * autosave that sends the WHOLE document (`PUT /projects/{id}/outline`, `expectedRevision`). The page reads it through `hooks/useOutlineDraft.ts`.
 *
 * - **Debounce:** a save starts `DEBOUNCE_MS` after the last change, at most `MAX_WAIT_MS` after the first unsaved one.
 * - **Single flight, queued edits:** a change made while a save is out is NOT refused: the document moves on, and when the save lands the newest
 *   document is saved next (one request at a time, so `expectedRevision` is always the last answer).
 * - **Stale:** a `409` stops the loop for good (`stale`); the local document is kept until the caller reloads (`reset`).
 * - **Retry:** a network failure, a `5xx` or a `429` is retried with a growing pause (`retrying`); a `400`, `403` or `404` is not retried as it stands
 *   (`failed`: the same bytes would be refused again), but a new edit or an undo leaves `failed` and tries again.
 * - **Leaving:** `dispose` saves what is unsaved at once and goes on until the draft is clean, retrying with the same pauses; the caller keeps the
 *   store alive meanwhile (`onSettled` says when it may let go) and a page that opens the same project takes the same store over.
 */
type SaveState = "saved" | "pending" | "saving" | "retrying" | "stale" | "failed";

export interface DraftSnapshot {
  doc: OutlineDoc;
  /** The revision the server holds for the last saved document. */
  revision: number;
  state: SaveState;
  /** The last failure, until a save succeeds. */
  error: unknown;
  /** The local document differs from the last saved one. */
  dirty: boolean;
  canUndo: boolean;
  canRedo: boolean;
}

/** Sends the document read at `expectedRevision`; answers the new revision. */
export type SaveFn = (doc: OutlineDoc, expectedRevision: number) => Promise<number>;

/** @public the save-loop tests advance the fake clock by it (`useOutlineDraft.test.tsx`); knip's production run sees no importer */
export const DEBOUNCE_MS = 1000;
/** @public the save-loop tests advance the fake clock by it (`useOutlineDraft.test.tsx`); knip's production run sees no importer */
export const MAX_WAIT_MS = 5000;
/** @public the save-loop tests advance the fake clock by it (`useOutlineDraft.test.tsx`); knip's production run sees no importer */
export const RETRY_MS = [2000, 5000, 15000] as const;
const HISTORY_LIMIT = 100;

const TERMINAL = new Set([400, 403, 404]);

export class OutlineDraftStore {
  private snapshot: DraftSnapshot;
  private savedDoc: OutlineDoc;
  private past: OutlineDoc[] = [];
  private future: OutlineDoc[] = [];
  private inFlight: Promise<void> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private firstChangeAt: number | null = null;
  private attempts = 0;
  private active = true;
  /** Bumped by `reset`, so the answer of a save sent before it is ignored. */
  private generation = 0;
  private readonly listeners = new Set<() => void>();
  private onSettled: (() => void) | null = null;

  /** `done` is called once a store that was left (`dispose`) has nothing more to do: clean, or stopped by a `409` or a refusal. `null` withdraws it. */
  whenSettled = (done: (() => void) | null): void => {
    this.onSettled = done;
  };

  private readonly send: SaveFn;
  private readonly onClean: () => void;

  /** `onClean` is called when a save leaves the draft clean (the caller refetches the server's verdict). */
  constructor(send: SaveFn, doc: OutlineDoc, revision: number, onClean: () => void) {
    this.send = send;
    this.onClean = onClean;
    this.savedDoc = doc;
    this.snapshot = { doc, revision, state: "saved", error: null, dirty: false, canUndo: false, canRedo: false };
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): DraftSnapshot => this.snapshot;

  private publish(next: Partial<DraftSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...next };
    this.listeners.forEach((listener) => listener());
  }

  private clearTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private stopped(): boolean {
    return this.snapshot.state === "stale" || this.snapshot.state === "failed";
  }

  /** A new local document: the state follows it and a save is scheduled. A new edit (or an undo) leaves `failed`: it may be the fix. */
  private setDoc(doc: OutlineDoc): void {
    const dirty = doc !== this.savedDoc;
    let state = this.snapshot.state;
    if (state === "failed") {
      state = dirty ? "pending" : "saved";
      this.attempts = 0;
    } else if (!this.stopped()) state = this.inFlight ? "saving" : state === "retrying" && dirty ? "retrying" : dirty ? "pending" : "saved";
    this.publish({ doc, dirty, state, error: state === "pending" || state === "saved" ? null : this.snapshot.error, canUndo: this.past.length > 0, canRedo: this.future.length > 0 });
    if (!dirty) {
      // Back at the saved document: the next change starts a new burst.
      this.firstChangeAt = null;
      this.clearTimer();
      return;
    }
    if (this.stopped() || this.inFlight || state === "retrying") return;
    this.firstChangeAt ??= Date.now();
    this.schedule();
  }

  private schedule(): void {
    this.clearTimer();
    const waited = Date.now() - (this.firstChangeAt ?? Date.now());
    const delay = this.active ? Math.max(0, Math.min(DEBOUNCE_MS, MAX_WAIT_MS - waited)) : 0;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.save();
    }, delay);
  }

  /** A change the user made: the previous document goes on the undo stack. */
  commit = (doc: OutlineDoc): void => {
    if (doc === this.snapshot.doc) return;
    this.past.push(this.snapshot.doc);
    if (this.past.length > HISTORY_LIMIT) this.past.shift();
    this.future = [];
    this.setDoc(doc);
  };

  undo = (): boolean => {
    const previous = this.past.pop();
    if (previous === undefined) return false;
    this.future.push(this.snapshot.doc);
    this.setDoc(previous);
    return true;
  };

  redo = (): boolean => {
    const next = this.future.pop();
    if (next === undefined) return false;
    this.past.push(this.snapshot.doc);
    this.setDoc(next);
    return true;
  };

  /** Starts a save now (the debounce skipped); resolves when that request is over. A no-op when clean, stopped or already out. */
  saveNow = (): Promise<void> => this.save();

  private save(): Promise<void> {
    if (this.inFlight) return this.inFlight;
    const doc = this.snapshot.doc;
    if (doc === this.savedDoc || this.stopped()) return Promise.resolve();
    this.clearTimer();
    this.firstChangeAt = null;
    const generation = this.generation;
    this.publish({ state: "saving" });
    const run = this.send(doc, this.snapshot.revision).then(
      (revision) => {
        if (generation !== this.generation) return;
        this.inFlight = null;
        this.attempts = 0;
        this.savedDoc = doc;
        const dirty = this.snapshot.doc !== doc;
        this.publish({ revision, error: null, dirty, state: dirty ? "pending" : "saved" });
        if (dirty) {
          this.firstChangeAt = Date.now();
          this.schedule();
        } else this.onClean();
        this.settle();
      },
      (error: unknown) => {
        if (generation !== this.generation) return;
        this.inFlight = null;
        if (error instanceof ApiError && (error.status === 409 || TERMINAL.has(error.status))) {
          this.publish({ state: error.status === 409 ? "stale" : "failed", error });
          return this.settle();
        }
        this.attempts += 1;
        this.publish({ state: "retrying", error });
        this.timer = setTimeout(() => {
          this.timer = null;
          void this.save();
        }, RETRY_MS[Math.min(this.attempts, RETRY_MS.length) - 1]);
      },
    );
    this.inFlight = run;
    return run;
  }

  /** Saves until the draft is clean. Resolves true when it is; false when the loop stopped (stale, failed) or a save failed (it retries on its own). */
  flush = async (): Promise<boolean> => {
    for (;;) {
      this.clearTimer();
      if (this.inFlight) await this.inFlight;
      else if (this.stopped()) return false;
      else if (this.snapshot.doc === this.savedDoc) return true;
      else {
        await this.save();
        if (this.snapshot.state === "retrying") return false;
      }
    }
  };

  /** A store that was left has nothing more to do: it is clean, or stopped. */
  private settle(): void {
    if (!this.active && (!this.snapshot.dirty || this.stopped())) this.onSettled?.();
  }

  /** Whether a store that was left still has unsaved work it is working on. */
  isWorking = (): boolean => this.snapshot.dirty && !this.stopped();

  /** Stops every timer and ignores any answer in flight (a test's, or the end of the app). */
  abandon = (): void => {
    this.generation += 1;
    this.clearTimer();
    this.inFlight = null;
    this.onSettled = null;
  };

  /** Adopts the server's document (a reload after `stale`, or a newer revision read while clean): the history starts over. */
  reset = (doc: OutlineDoc, revision: number): void => {
    this.generation += 1;
    this.clearTimer();
    this.inFlight = null;
    this.firstChangeAt = null;
    this.attempts = 0;
    this.past = [];
    this.future = [];
    this.savedDoc = doc;
    this.publish({ doc, revision, state: "saved", error: null, dirty: false, canUndo: false, canRedo: false });
  };

  activate = (): void => {
    this.active = true;
  };

  /** The page is leaving: whatever is unsaved is sent now (and again, if edits landed during that save), retrying until clean or refused. */
  dispose = (): void => {
    this.active = false;
    this.clearTimer();
    void this.save();
    this.settle();
  };
}
