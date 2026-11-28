import { useTranslation } from "react-i18next";
import { Button } from "@mantine/core";
import { IconChecklist } from "@tabler/icons-react";
import type { OutlineDraft } from "../hooks/useOutlineDraft";
import { useOutlineApply } from "../hooks/useOutlineApply";
import OutlineApplyModal from "./OutlineApplyModal";

/**
 * "Apply to the plan…" and its dialog (`outlines-web.md` "Web"): shown to those who may apply (`can.apply`, the owner chain or an ADMIN), always enabled (the dialog is where
 * a blocked draft says why). Opening it saves the draft first and refuses while it cannot be saved; the opener gets the focus back.
 */
export default function OutlineApply({ projectId, draft }: { projectId: number; draft: Pick<OutlineDraft, "flush" | "reload"> }) {
  const { t } = useTranslation();
  const apply = useOutlineApply(projectId, draft);
  return (
    <>
      <Button leftSection={<IconChecklist size={16} />} onClick={apply.open} aria-haspopup="dialog">
        {t("outline.apply.button")}
      </Button>
      <OutlineApplyModal projectId={projectId} apply={apply} />
    </>
  );
}
