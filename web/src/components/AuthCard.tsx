import { type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Center, Group, Paper, Stack, Title } from "@mantine/core";
import { usePageTitle } from "../hooks/usePageTitle";
import BrandLogo from "./BrandLogo";
import UpdateBanner from "./UpdateBanner";
import VersionStamp from "./VersionStamp";

interface Props {
  /** The dimmed sub-heading under the brand block (e.g. "Sign in"). */
  title: string;
  children: ReactNode;
}

/**
 * The shared scaffold of the unauthenticated pages (Login): a soft brand-tinted canvas
 * (scheme-aware — a faint radial cyan wash) holding a lifted card with the brand lockup,
 * a dimmed page title, and the VersionStamp underneath. The deploy notice (UpdateBanner) sits above the card, as wide
 * as it, so a tab left open on a public page learns of a new build too. The card is 384 px wide at most and
 * shrinks with the viewport, so the canvas keeps its 16 px gutter at 390 px. The child structure and all text are pinned by tests; only the frame is decorative.
 */
export default function AuthCard({ title, children }: Props) {
  const { t } = useTranslation();
  usePageTitle(title);

  return (
    <Center
      h="100vh"
      p="md"
      style={{
        background:
          "radial-gradient(80rem 40rem at 50% -10%, " +
          "light-dark(var(--mantine-color-astrolabe-0), rgba(59, 201, 219, 0.06)) 0%, " +
          "light-dark(var(--mantine-color-gray-0), var(--mantine-color-dark-8)) 70%)",
      }}
    >
      <Stack gap="sm" w="100%" maw={384}>
        <UpdateBanner />
        <Paper shadow="lg" p="xl" radius="lg" withBorder>
          <Stack>
            <Stack align="center" gap="xs">
              <BrandLogo size={48} />
              <Title order={2}>{t("appShell.brand")}</Title>
            </Stack>
            <Title order={3} ta="center" c="dimmed" fw={500} size="h4">
              {title}
            </Title>
            {children}
          </Stack>
        </Paper>
        <Group justify="center">
          <VersionStamp ta="center" />
        </Group>
      </Stack>
    </Center>
  );
}
