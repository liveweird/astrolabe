import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { Button, Modal, SimpleGrid, Stack, Text, Title } from "@mantine/core";
import { IconPlayerPlay } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate, useNavigationType } from "react-router-dom";
import { TutorialContext } from "./tutorialContext";
import { appTour, featureTutorials, type TutorialStep } from "../utils/tutorials";
import { activeNavPath, type NavSection } from "../utils/navigation";
import ErrorBoundary from "./ErrorBoundary";
import { InlineLoading } from "./LoadingBlock";

const TutorialRunner = lazy(() => import("./TutorialRunner"));

type Session = { kind: "library" } | {
  kind: "guide";
  steps: readonly TutorialStep[];
  route?: string;
  destination?: string;
};

export default function TutorialProvider({ children, sections }: {
  children: ReactNode;
  sections: readonly NavSection[];
}) {
  const { t } = useTranslation();
  const { pathname, key } = useLocation();
  const navigate = useNavigate();
  const navigationType = useNavigationType();
  const path = pathname.replace(/\/$/, "") || "/";
  const [session, setSession] = useState<Session | null>(null);
  const [previousLocation, setPreviousLocation] = useState({ key, path });
  const origin = useRef<HTMLElement | null>(null);
  const wasActive = useRef(false);
  const leaves = sections.flatMap((section) => section.items);
  const currentRoute = activeNavPath(path, leaves);
  const currentSteps = currentRoute ? featureTutorials[currentRoute] : undefined;

  // A library choice may carry its guide to its destination. Some pages, like Roadmap, then
  // normalize query parameters with replace. A different page or history entry ends the guide.
  if (previousLocation.key !== key) {
    setPreviousLocation({ key, path });
    if (session?.kind === "guide" && session.destination === path) {
      setSession({ ...session, destination: undefined });
    } else if (navigationType !== "REPLACE" || previousLocation.path !== path) {
      setSession(null);
    }
  } else if (session?.kind === "guide" && session.route && !leaves.some((leaf) => leaf.to === session.route)) {
    setSession(null);
  }

  const active = session !== null;
  useEffect(() => {
    const closed = wasActive.current && !active;
    wasActive.current = active;
    if (!closed) return;
    const trigger = origin.current;
    // The launcher survives shell navigation. Wait for Mantine and Joyride to release their
    // focus traps, and for the shell to apply its normal focus-on-navigation behavior.
    const frame = requestAnimationFrame(() => {
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [active]);

  function openLibrary(trigger: HTMLElement | null) {
    origin.current = trigger;
    setSession({ kind: "library" });
  }

  function startFeature(route: string) {
    const steps = featureTutorials[route];
    if (!steps || !leaves.some((leaf) => leaf.to === route)) return;
    const destination = route === path ? undefined : route;
    setSession({ kind: "guide", steps, route, destination });
    if (destination) void navigate(destination);
  }

  const close = () => setSession(null);
  const modalProps = {
    opened: true,
    onClose: close,
    closeButtonProps: { "aria-label": t("common.action.close") },
    returnFocus: false,
    centered: true,
  };
  const loading = session?.kind === "guide" && (
    <Modal {...modalProps} title={t("tutorials.label")}>
      <InlineLoading label={t("tutorials.loading")} />
    </Modal>
  );

  return (
    <TutorialContext.Provider value={{
      openLibrary,
      startCurrent: currentRoute && currentSteps ? (trigger) => {
        origin.current = trigger;
        setSession({ kind: "guide", steps: currentSteps, route: currentRoute });
      } : undefined,
      active,
    }}>
      {children}
      {session?.kind === "library" && (
        <Modal {...modalProps} title={t("tutorials.label")} size="xl">
          <Stack gap="lg">
            <Button
              data-autofocus
              style={{ alignSelf: "start" }}
              leftSection={<IconPlayerPlay size={16} aria-hidden="true" />}
              onClick={() => setSession({ kind: "guide", steps: appTour })}
            >
              {t("tutorials.quickTour")}
            </Button>
            <SimpleGrid cols={{ base: 1, xs: 2, sm: 3 }} spacing="lg">
              {sections.map(({ label, items }) => (
                <Stack key={label} gap={4}>
                  <Title order={3} size="sm" mb={4}>{t(label)}</Title>
                  {items.map((leaf) => (
                    <Button
                      key={leaf.to}
                      variant="subtle"
                      color="gray"
                      size="compact-sm"
                      justify="flex-start"
                      styles={{ root: { height: "auto", minHeight: 28 }, label: { whiteSpace: "normal", textAlign: "start" } }}
                      onClick={() => startFeature(leaf.to)}
                    >
                      {t(leaf.label)}
                    </Button>
                  ))}
                </Stack>
              ))}
            </SimpleGrid>
          </Stack>
        </Modal>
      )}
      {session?.kind === "guide" && (
        session.destination ? loading : (
          <ErrorBoundary fallback={<Modal {...modalProps} title={t("common.errorBoundary.title")}>
            <Text size="sm">{t("common.errorBoundary.message")}</Text>
          </Modal>}>
            <Suspense fallback={loading}>
              <TutorialRunner
                definitions={session.steps}
                feature={session.route !== undefined}
                pathname={pathname}
                onClose={close}
                onLibrary={() => setSession({ kind: "library" })}
                loading={loading}
              />
            </Suspense>
          </ErrorBoundary>
        )
      )}
    </TutorialContext.Provider>
  );
}
