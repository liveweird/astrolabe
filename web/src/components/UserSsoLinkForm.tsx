import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, Group, Paper, Stack, Text, TextInput, Title } from "@mantine/core";
import { useForm } from "@mantine/form";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getUserSso, setUserSso, ssoLinkConflictKey } from "../api/users";
import ErrorAlert from "./ErrorAlert";
import FormErrorAlert from "./FormErrorAlert";
import { saveErrorMessage } from "../utils/saveError";
import { showSuccessToast } from "../utils/toast";
import { FORM_MAX_WIDTH } from "../utils/layout";

/** [isAdmin]: an administrator's stored binding is never in effect (only regular users sign in through single sign-on). */
export default function UserSsoLinkForm({ userId, isAdmin = false }: { userId: number; isAdmin?: boolean }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const query = useQuery({
    queryKey: ["userSso", userId],
    queryFn: () => getUserSso(userId),
    retry: false,
  });
  const form = useForm({
    initialValues: { subject: "" },
    validate: {
      subject: (value) => {
        if (value === "") return t("users.ssoSubjectRequired");
        if (value.length > 255) return t("users.ssoSubjectTooLong");
        return /^[\x21-\x7e]+$/.test(value) ? null : t("users.ssoSubjectAscii");
      },
    },
  });

  if (query.data && !form.initialized) form.initialize({ subject: query.data.subject ?? "" });
  // Nothing to show until the binding is known (or its read failed): an empty card never flashes while the query is pending.
  if (!query.data && !query.isError) return null;
  if (query.data && !query.data.configuredIssuer && !query.data.subject) return null;
  // A binding at another issuer than the configured one (the provider changed): the same subject can be re-linked to the configured one
  // without being edited, so the form need not be dirty.
  const issuerChanged = !!query.data?.subject && !!query.data.configuredIssuer && query.data.linkedIssuer !== query.data.configuredIssuer;

  // A stored binding that does not close the password door (the password door is closed exactly while the Okta door is open).
  const inert = !!query.data?.subject && (!query.data.configuredIssuer || issuerChanged || isAdmin);

  async function save(subject: string | null) {
    setError(null);
    setSubmitting(true);
    try {
      await setUserSso(userId, subject);
      form.setFieldValue("subject", subject ?? "");
      form.resetDirty({ subject: subject ?? "" });
      await queryClient.invalidateQueries({ queryKey: ["userSso", userId] });
      showSuccessToast(t(subject === null ? "users.toast.ssoUnlinked" : "users.toast.ssoLinked"));
    } catch (reason) {
      setError(saveErrorMessage(reason, t, {
        notFound: "users.userGone",
        conflict: ssoLinkConflictKey(reason),
        failedStatus: "common.error.saveFailedStatus",
        failed: "common.error.saveFailedNetwork",
      }));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Paper withBorder p="xl" maw={FORM_MAX_WIDTH}>
      <Stack>
        <Title order={3}>{t("users.ssoTitle")}</Title>
        {query.isError ? <ErrorAlert error={query.error} /> : query.data && (
          <>
            <Text size="sm" c="dimmed">{t("users.ssoIntro")}</Text>
            <Text size="sm" c="dimmed">{t("users.ssoLinkEffect")}</Text>
            {inert && <Text size="sm">{t("users.ssoLinkInert")}</Text>}
            {query.data.configuredIssuer && (
              <Text size="sm">{t("users.ssoConfiguredIssuer")}: {query.data.configuredIssuer}</Text>
            )}
            {query.data.linkedIssuer && (
              <Text size="sm">{t("users.ssoLinkedIssuer")}: {query.data.linkedIssuer}</Text>
            )}
            <form onSubmit={form.onSubmit((values) => save(values.subject))} noValidate>
              <Stack>
                <TextInput
                  label={t("users.ssoSubject")}
                  description={query.data.configuredIssuer ? t("users.ssoSubjectHint") : t("users.ssoDisabledHint")}
                  maxLength={255}
                  disabled={!query.data.configuredIssuer}
                  {...form.getInputProps("subject")}
                />
                {error && <FormErrorAlert>{error}</FormErrorAlert>}
                <Group justify="flex-end">
                  {query.data.subject && (
                    <Button type="button" variant="default" color="red" loading={submitting} onClick={() => void save(null)}>
                      {t("users.ssoUnlink")}
                    </Button>
                  )}
                  {query.data.configuredIssuer && (
                    <Button type="submit" loading={submitting} disabled={!form.isDirty() && !issuerChanged}>
                      {t("users.ssoSave")}
                    </Button>
                  )}
                </Group>
              </Stack>
            </form>
          </>
        )}
      </Stack>
    </Paper>
  );
}
