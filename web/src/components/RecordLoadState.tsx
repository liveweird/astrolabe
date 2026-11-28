import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Stack } from "@mantine/core";
import { loadErrorMessage } from "../utils/saveError";
import FormErrorAlert from "./FormErrorAlert";
import LoadingBlock from "./LoadingBlock";
import PageHeader from "./PageHeader";

/** The records a detail page can fail to show: each has `common.record.<kind>.{heading,notFound,loadFailed}` in both languages. */
export type RecordKind = "project" | "outline" | "outlineVersion" | "team" | "person" | "baseline" | "user" | "jiraConnection" | "flowConnection";

/**
 * The ONE not-found / load-failed state of a detail page (2.2.0). The heading is the record's kind ("Team", "Outline version"; never the list's name), the way out is the
 * header's "← Back to …" link above it, and the alert says one of two things: the record no longer exists (`notFound`, one wording per kind), or the read failed (a titled
 * alert, "Could not load the team", with the status-mapped `loadErrorMessage` of `error`). While `isLoading` it is the spinner under the same heading, so a screen reader
 * always finds an h2.
 *
 * Without `backTo` the page already has its own header (the user edit pages: a card under "Edit user" and its back link): only the loader or the alert renders.
 * `switcher` is the header's control slot (the project page's picker).
 */
export default function RecordLoadState({
  kind,
  isLoading,
  notFound,
  error,
  backTo,
  switcher,
}: {
  kind: RecordKind;
  isLoading: boolean;
  notFound: boolean;
  error?: unknown;
  backTo?: { to: string; label: string };
  switcher?: ReactNode;
}) {
  const { t } = useTranslation();
  const state = isLoading ? (
    <LoadingBlock />
  ) : notFound ? (
    <FormErrorAlert>{t(`common.record.${kind}.notFound`)}</FormErrorAlert>
  ) : (
    <FormErrorAlert title={t(`common.record.${kind}.loadFailed`)}>{loadErrorMessage(error, t)}</FormErrorAlert>
  );
  if (backTo === undefined) return state;
  return (
    <Stack gap="md">
      <PageHeader title={t(`common.record.${kind}.heading`)} backTo={backTo} switcher={switcher} />
      {state}
    </Stack>
  );
}
