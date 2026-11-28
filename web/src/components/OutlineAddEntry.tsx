import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, Group, NativeSelect, TextInput } from "@mantine/core";
import type { OutlineEntryEditor } from "../hooks/useOutlineEntries";
import { OUTLINE_MAX_NAME } from "../utils/outlineEdit";

/** A new milestone for the end of the list: its name, and its team (which may follow, the apply is blocked until every new milestone has one). */
export default function OutlineAddEntry({ editor, teams }: { editor: OutlineEntryEditor; teams: readonly { id: number; name: string }[] }) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [teamId, setTeamId] = useState("");
  const submit = () => {
    if (name.trim() === "") return;
    if (editor.add(name, teamId === "" ? null : Number(teamId))) setName("");
  };
  return (
    <Group gap="xs" align="flex-end" wrap="wrap" role="group" aria-label={t("outline.entries.addAria")}>
      <TextInput
        size="xs"
        label={t("outline.entries.newName")}
        data-outline-new-entry
        value={name}
        maxLength={OUTLINE_MAX_NAME}
        onChange={(event) => setName(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            submit();
          }
        }}
      />
      <NativeSelect
        size="xs"
        label={t("outline.entries.newTeam")}
        value={teamId}
        data={[{ value: "", label: t("outline.entries.chooseTeam") }, ...teams.map((team) => ({ value: String(team.id), label: team.name }))]}
        onChange={(event) => setTeamId(event.currentTarget.value)}
      />
      <Button size="xs" variant="default" disabled={name.trim() === ""} onClick={submit}>
        {t("outline.entries.add")}
      </Button>
    </Group>
  );
}
