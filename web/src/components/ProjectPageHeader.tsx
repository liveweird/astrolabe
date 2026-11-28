import type { Ref } from "react";
import { useTranslation } from "react-i18next";
import { Link as RouterLink } from "react-router-dom";
import { Button } from "@mantine/core";
import { IconListTree, IconPencil, IconPlus, IconTrash } from "@tabler/icons-react";
import type { ProjectView as ProjectViewDocument } from "../api/milestones";
import type { JiraMark, JiraMarks } from "../utils/jiraMarks";
import { outlinePath } from "../utils/outlineLinks";
import { ProjectJiraButton, ProjectJiraImportButton } from "./JiraChips";
import DestructiveMenuItem from "./DestructiveMenuItem";
import EntityLink from "./EntityLink";
import PageHeader from "./PageHeader";
import ProjectPicker from "./ProjectPicker";
import RowActionsMenu from "./RowActionsMenu";

type ProjectHeaderProps = {
  project: ProjectViewDocument["project"];
  marks: JiraMarks;
  /** An enabled Jira connection exists: only then is "Link to Jira…" offered (`ProjectJiraButton`). */
  canLinkJira: boolean;
  titleRef: Ref<HTMLHeadingElement>;
  onNewMilestone: () => void;
  onEdit: () => void;
  onLinkJira: () => void;
  onImportJira: () => void;
  onUnlinkJira: (mark: JiraMark) => void;
  onDelete: () => void;
};

/**
 * The project page's header: the picker above the name (1.29: it replaced the back link), the name, the program · work stream · owner line (visible `facts`; the project's own written
 * description is behind the info button), and the actions the project's own `can:{…}` offers (New
 * milestone, Outline, Edit, the Jira link/unlink, Import from Jira) and, in the operations menu, Delete (never a red button beside the primary action, as everywhere else).
 * The info button holds the project's own written description, else the page's generic words.
 */
export default function ProjectPageHeader({ project, marks, canLinkJira, titleRef, onNewMilestone, onEdit, onLinkJira, onImportJira, onUnlinkJira, onDelete }: ProjectHeaderProps) {
  const { t } = useTranslation();
  return (
    <PageHeader
      titleRef={titleRef}
      title={project.name}
      description={project.description ?? t("project.intro")}
      printDescription={project.description != null}
      facts={
        <>
          <EntityLink entity={{ kind: "program", id: project.programId }} name={project.programName} underline="always" />
          {" · "}
          <EntityLink entity={{ kind: "workStream", id: project.workStreamId }} name={project.workStreamName} underline="always" />
          {" · "}
          {t("project.ownerLabel")} <EntityLink entity={{ kind: "person", id: project.ownerPersonId }} name={project.ownerName} underline="always" />
        </>
      }
      switcher={<ProjectPicker projectId={project.id} currentName={project.name} />}
      actions={
        <>
          {project.can.createMilestone && (
            <Button leftSection={<IconPlus size={16} />} onClick={onNewMilestone}>
              {t("project.newMilestone")}
            </Button>
          )}
          <Button component={RouterLink} to={outlinePath(project.id)} variant="default" leftSection={<IconListTree size={16} />}>
            {t("outline.link")}
          </Button>
          {(project.can.edit || project.can.editTargetWindow) && (
            <Button variant="default" leftSection={<IconPencil size={16} />} onClick={onEdit}>
              {t("common.action.edit")}
            </Button>
          )}
          <ProjectJiraButton project={project} marks={marks} canLink={canLinkJira} onLink={onLinkJira} onUnlink={onUnlinkJira} />
          <ProjectJiraImportButton project={project} marks={marks} onImport={onImportJira} />
          {project.can.delete && (
            <RowActionsMenu label={t("common.table.operationsAria", { name: project.name })}>
              <DestructiveMenuItem leftSection={<IconTrash size={14} />} onClick={onDelete} aria-label={t("common.action.deleteAria", { name: project.name })}>
                {t("common.action.delete")}
              </DestructiveMenuItem>
            </RowActionsMenu>
          )}
        </>
      }
    />
  );
}
