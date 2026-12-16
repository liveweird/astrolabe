import { useContext } from "react";
import { ActionIcon, Tooltip } from "@mantine/core";
import { IconHelpCircle } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { TutorialContext } from "./tutorialContext";

export default function TutorialButton() {
  const { t } = useTranslation();
  const tutorials = useContext(TutorialContext);
  if (!tutorials) return null;

  const label = t(tutorials.startCurrent ? "tutorials.launch" : "tutorials.label");
  const launch = tutorials.startCurrent ?? tutorials.openLibrary;
  return (
    <Tooltip label={label} events={{ hover: true, focus: true, touch: false }}>
      <ActionIcon
        size={44}
        aria-label={label}
        aria-haspopup="dialog"
        onClick={(event) => launch(event.currentTarget)}
      >
        <IconHelpCircle size={18} aria-hidden="true" />
      </ActionIcon>
    </Tooltip>
  );
}
