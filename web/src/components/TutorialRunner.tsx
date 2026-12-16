import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { ActionIcon, Button, Group, Paper, Stack, Text, Title } from "@mantine/core";
import { useViewportSize } from "@mantine/hooks";
import { IconX } from "@tabler/icons-react";
import { Joyride, STATUS, type Step, type TooltipRenderProps } from "react-joyride";
import { useTranslation } from "react-i18next";
import type { TutorialIllustrationKind, TutorialStep } from "../utils/tutorials";
import TutorialIllustration from "./TutorialIllustration";

const PAGE_HEADING = '[data-tour="page-heading"]';

function visibleAnchor(name: TutorialStep["target"], pathname: string, viewport: { width: number; height: number }) {
  if (!name) return undefined;
  return [...document.querySelectorAll<HTMLElement>(`[data-tour="${name}"]`)].find((element) => {
    if (name === "page-heading" && element.dataset.tourPath !== pathname) return false;
    const { top, bottom, left, right, width, height } = element.getBoundingClientRect();
    return width > 0 && height > 0 && right > 0 && left < viewport.width && bottom > 0 && top < viewport.height
      && getComputedStyle(element).visibility === "visible";
  });
}

// Account-menu launches can cross a cold lazy route. Wait for its chrome, with a
// centered fallback if the destination failed to render a header within the deadline.
function useTourReady(feature: boolean, pathname: string) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (ready) return;
    const reveal = () => setReady(true);
    const check = () => {
      if (!feature || [...document.querySelectorAll<HTMLElement>(PAGE_HEADING)].some((heading) => heading.dataset.tourPath === pathname)) reveal();
    };
    const observer = new MutationObserver(check);
    if (feature) observer.observe(document.body, { childList: true, subtree: true, attributeFilter: ["data-tour-path"] });
    const timeout = window.setTimeout(reveal, 3500);
    // Let the shell commit before measuring the mobile navbar or the new page.
    const frame = requestAnimationFrame(check);
    return () => {
      observer.disconnect();
      window.clearTimeout(timeout);
      cancelAnimationFrame(frame);
    };
  }, [feature, pathname, ready]);
  return ready;
}

type StepData = { illustration?: TutorialIllustrationKind; onLibrary: () => void };

function TutorialTooltip({ step, index, size, isLastStep, backProps, primaryProps, tooltipProps, skipProps }: TooltipRenderProps) {
  const { t } = useTranslation();
  const titleId = useId();
  const descriptionId = useId();
  const progressId = useId();
  const { illustration, onLibrary } = step.data as StepData;
  return (
    <Paper
      {...tooltipProps}
      role="dialog"
      aria-labelledby={titleId}
      aria-describedby={`${progressId} ${descriptionId}`}
      p="md"
      radius="md"
      shadow="lg"
      withBorder
      w="min(400px, calc(100vw - 24px))"
      mah="calc(100dvh - 24px)"
      style={{ overflow: "auto" }}
    >
      <Stack gap="sm">
        <Group align="flex-start" justify="space-between" wrap="nowrap" gap="xs">
          <Stack gap={4}>
            <Text id={progressId} size="xs" c="dimmed">{t("tutorials.progress", { current: index + 1, total: size })}</Text>
            <Title id={titleId} order={2} size="h4">{step.title}</Title>
          </Stack>
          <ActionIcon {...skipProps} size="md">
            <IconX size={18} aria-hidden="true" />
          </ActionIcon>
        </Group>
        <Text id={descriptionId} size="sm">{step.content}</Text>
        {illustration && <TutorialIllustration kind={illustration} />}
        <Group justify="space-between" gap="xs">
          <Button variant="subtle" color="gray" size="xs" onClick={onLibrary}>{t("tutorials.all")}</Button>
          <Group gap="xs" ms="auto">
            {index > 0 && <Button {...backProps} size="xs" variant="default">{t("tutorials.back")}</Button>}
            <Button {...primaryProps} size="xs">{t(isLastStep ? "tutorials.done" : "tutorials.next")}</Button>
          </Group>
        </Group>
      </Stack>
    </Paper>
  );
}

export default function TutorialRunner({ definitions, feature, pathname, onClose, onLibrary, loading }: {
  definitions: readonly TutorialStep[];
  feature: boolean;
  pathname: string;
  onClose: () => void;
  onLibrary: () => void;
  loading: ReactNode;
}) {
  const { t } = useTranslation();
  const viewport = useViewportSize();
  const ready = useTourReady(feature, pathname);
  useEffect(() => {
    if (!ready) return;
    // Focus can still be moving into a new spotlight when the user presses Escape.
    function handleEscape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }
    document.addEventListener("keydown", handleEscape, true);
    return () => document.removeEventListener("keydown", handleEscape, true);
  }, [ready, onClose]);
  const steps = useMemo<Step[]>(() => {
    if (!ready) return [];
    return definitions.map(({ target, title, body, illustration }) => {
      const anchor = visibleAnchor(target, pathname, viewport);
      return {
        target: anchor ?? "body",
        placement: anchor ? "auto" : "center",
        title: t(title),
        content: t(body),
        data: { illustration, onLibrary } satisfies StepData,
      };
    });
  }, [definitions, onLibrary, pathname, ready, t, viewport]);

  if (!ready) return loading;
  return (
    <Joyride
      steps={steps}
      run
      continuous
      tooltipComponent={TutorialTooltip}
      floatingOptions={{ hideArrow: true }}
      styles={{ floater: { transition: "none" } }}
      options={{
        zIndex: 10000,
        skipBeacon: true,
        skipScroll: true,
        blockTargetInteraction: true,
        overlayClickAction: false,
        dismissKeyAction: false,
      }}
      locale={{ back: t("tutorials.back"), next: t("tutorials.next"), last: t("tutorials.done"), skip: t("common.action.close") }}
      onEvent={(_, controls) => {
        const { status } = controls.info();
        if (status === STATUS.FINISHED || status === STATUS.SKIPPED) onClose();
      }}
    />
  );
}
