import type { ProjectView as ProjectViewDocument } from "../api/milestones";
import type { useJiraPlanLinks } from "../hooks/useJiraPlanLinks";
import { importSourceOf } from "../utils/jiraImport";
import { rootOf } from "../utils/jiraImportRoot";
import { isJiraEditor, type Editor } from "../utils/projectEditor";
import DependencyEditorModal from "./DependencyEditorModal";
import JiraBindDialog from "./JiraBindDialog";
import JiraImportModal from "./JiraImportModal";
import MilestoneEditorModal from "./MilestoneEditorModal";
import ProjectEditorModal from "./ProjectEditorModal";

type ProjectEditorsProps = {
  editor: Editor | null;
  view: ProjectViewDocument;
  links: ReturnType<typeof useJiraPlanLinks>;
  onClose: () => void;
  /** A plan write was saved: the page closes the dialog and refreshes the plan and the roadmap. */
  onSaved: () => Promise<void>;
  /** A Jira link was made: the page closes the dialog and re-reads the Jira queries and the timeline views. */
  onBound: () => Promise<void>;
};

/** The dialogs the project page mounts for its open `editor` (at most one): milestone, project, dependency, Jira bind or the import rooted at the project. */
export default function ProjectEditors({ editor, view, links, onClose, onSaved, onBound }: ProjectEditorsProps) {
  const { project } = view;
  // The owner is the project's own (the modal sends it, it asks for none); null while the view holds no link.
  const root = editor?.kind === "jiraImport" && project.jira !== null ? rootOf("PROJECT", project, project.jira) : null;
  return (
    <>
      {editor?.kind === "create" && <MilestoneEditorModal project={project} target={null} onClose={onClose} onSaved={onSaved} />}
      {editor?.kind === "edit" && <MilestoneEditorModal project={project} target={editor.milestone} onClose={onClose} onSaved={onSaved} />}
      {editor?.kind === "project" && (
        <ProjectEditorModal program={{ id: project.programId, name: project.programName }} target={project} onClose={onClose} onSaved={onSaved} />
      )}
      {(editor?.kind === "dependency" || editor?.kind === "editDependency") && (
        <DependencyEditorModal
          project={project}
          milestones={[...view.scheduled, ...view.unscheduled]}
          successor={editor.kind === "dependency" ? editor.successor : null}
          target={editor.kind === "editDependency" ? editor.dependency : null}
          onClose={onClose}
          onSaved={onSaved}
        />
      )}
      {isJiraEditor(editor) && <JiraBindDialog source={links} target={editor.target} onClose={onClose} onBound={onBound} />}
      {root !== null && <JiraImportModal key={`project:${project.id}`} source={importSourceOf(links)} root={root} onClose={onClose} />}
    </>
  );
}
