import { useState } from "react";
import type { JiraNodeLink } from "../api/jira";
import type { PlanProgram, PlanProject, PlanView, PlanWorkStream } from "../api/plan";
import { importSourceOf, type ImportRoot, type ImportSource } from "../utils/jiraImport";
import { rootOf } from "../utils/jiraImportRoot";
import { programKey, streamKey } from "../utils/planTree";
import { useJiraPlanLinks } from "./useJiraPlanLinks";

/** Which Jira import is open: a work stream's whole-scope one (its menu), or one rooted at a linked program (1.14) or project (1.15). */
type ImportState =
  | { kind: "stream"; stream: PlanWorkStream }
  | { kind: "program"; program: PlanProgram; link: JiraNodeLink }
  | { kind: "project"; project: PlanProject; link: JiraNodeLink };

const nodeIdOf = (state: ImportState): number => (state.kind === "stream" ? state.stream.id : state.kind === "program" ? state.program.id : state.project.id);

/** The props the Plan page hands `JiraImportModal`. */
type ModalProps = { source: ImportSource; initialWorkStreamId?: number; root?: ImportRoot; onApplied: () => void; onClose: () => void };

/**
 * The Plan page's three Jira imports. ONE small read of every link and connection (`useJiraPlanLinks`, `GET /views/jira-links`: two statements, no
 * deviation computation) serves the menu entries' visibility AND every dialog's connections. A linked program's (1.14) and a linked project's (1.15) import
 * are rooted, so opening either asks for nothing more; a work stream's (1.10) asks for it at the click, if no entry already did. Otherwise it is asked only
 * while the plan view holds a program the caller may add a project to or a project the caller may add a milestone to, and a failed read just leaves the entries out. `modal` (and its `modalKey`,
 * `stream:<id>` / `program:<id>` / `project:<id>`) is null while no dialog is open.
 */
export function usePlanJiraImport(plan: PlanView | undefined, reveal: (...keys: string[]) => void) {
  const [importing, setImporting] = useState<ImportState | null>(null);
  const wantsLinks =
    plan?.workStreams.some((stream) => stream.programs.some((program) => program.can.createProject || program.projects.some((project) => project.can.createMilestone))) ?? false;
  const links = useJiraPlanLinks(wantsLinks || importing?.kind === "stream");
  const close = () => setImporting(null);
  // What an import writes lands under the node it was opened from: that node and its ancestors must be open to show it.
  const revealParents = () => {
    if (importing?.kind === "stream") reveal(streamKey(importing.stream.id));
    else if (importing?.kind === "program") reveal(streamKey(importing.program.workStreamId), programKey(importing.program.id));
    else if (importing?.kind === "project") reveal(streamKey(importing.project.workStreamId), programKey(importing.project.programId));
  };

  let modal: ModalProps | null = null;
  if (importing?.kind === "stream") modal = { source: importSourceOf(links), initialWorkStreamId: importing.stream.id, onApplied: revealParents, onClose: close };
  if (importing?.kind === "program") modal = { source: importSourceOf(links), root: rootOf("PROGRAM", importing.program, importing.link), onApplied: revealParents, onClose: close };
  if (importing?.kind === "project") modal = { source: importSourceOf(links), root: rootOf("PROJECT", importing.project, importing.link), onApplied: revealParents, onClose: close };

  // The modal's `key` follows its source, so its form state (`useState` initialisers) never carries over from one import to another.
  const modalKey = importing === null ? null : `${importing.kind}:${nodeIdOf(importing)}`;

  return {
    modal,
    modalKey,
    importFromJira: (stream: PlanWorkStream) => setImporting({ kind: "stream", stream }),
    importChildren: (program: PlanProgram) => {
      const link = links.programs.get(program.id);
      if (link !== undefined) setImporting({ kind: "program", program, link });
    },
    canImportChildren: (program: PlanProgram) => program.can.createProject && links.programs.has(program.id),
    importMilestones: (project: PlanProject) => {
      const link = links.projects.get(project.id);
      if (link !== undefined) setImporting({ kind: "project", project, link });
    },
    canImportMilestones: (project: PlanProject) => project.can.createMilestone && links.projects.has(project.id),
  };
}
