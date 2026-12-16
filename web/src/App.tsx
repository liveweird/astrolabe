import { lazy, Suspense } from "react";
import { ActionIcon, AppShell, Box, Burger, Divider, Group, NavLink, ScrollArea, Text, Tooltip } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { IconLayoutSidebarLeftCollapse, IconLayoutSidebarLeftExpand } from "@tabler/icons-react";
import { Link as RouterLink, Outlet, Route, Routes, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { RedirectIfAuthed, RequireAdmin, RequireAuth, useAdmin } from "./auth";
import BrandLogo from "./components/BrandLogo";
import CommandPalette from "./components/CommandPalette";
import LegacyDependenciesRedirect from "./components/LegacyDependenciesRedirect";
import LegacyMilestonesRedirect from "./components/LegacyMilestonesRedirect";
import LegacyRedirect from "./components/LegacyRedirect";
import LegacySavedProposalRedirect from "./components/LegacySavedProposalRedirect";
import LoadingBlock from "./components/LoadingBlock";
import TelemetryPanelCrash from "./components/TelemetryPanelCrash";
import TutorialButton from "./components/TutorialButton";
import TutorialProvider from "./components/TutorialProvider";
import UpdateBanner from "./components/UpdateBanner";
import UserMenu from "./components/UserMenu";
import VersionStamp from "./components/VersionStamp";
import ErrorBoundary, { RouteErrorBoundary } from "./components/ErrorBoundary";
import { activeNavPath, visibleSections, type NavLeaf, type NavSection } from "./utils/navigation";
import { roadmapPath } from "./utils/planLinks";
import { teamsPath } from "./utils/teamLinks";
import { useFocusMainOnNavigation } from "./hooks/useFocusMainOnNavigation";
import { usePrintLifecycle } from "./hooks/usePrintLifecycle";
import { isBoolean, useStoredState } from "./hooks/useStoredState";
import { setTelemetryPanelOpen, useTelemetryPanelOpen } from "./hooks/useTelemetryPanel";
import classes from "./theme.module.css";

// The ADMIN telemetry panel: a lazy chunk a non-admin never downloads (it is only mounted for an ADMIN with the panel open).
const TelemetryPanel = lazy(() => import("./components/TelemetryPanel"));
const Login = lazy(() => import("./pages/Login"));
const SsoCallback = lazy(() => import("./pages/SsoCallback"));
const Home = lazy(() => import("./pages/Home"));
const People = lazy(() => import("./pages/People"));
const FlowConnectionDetails = lazy(() => import("./pages/FlowConnectionDetails"));
const FlowConnections = lazy(() => import("./pages/FlowConnections"));
const JiraConnectionDetails = lazy(() => import("./pages/JiraConnectionDetails"));
const JiraConnections = lazy(() => import("./pages/JiraConnections"));
const CapacityPools = lazy(() => import("./pages/CapacityPools"));
const PublicHolidays = lazy(() => import("./pages/PublicHolidays"));
const PersonDetails = lazy(() => import("./pages/PersonDetails"));
const Plan = lazy(() => import("./pages/Plan"));
const ProjectView = lazy(() => import("./pages/ProjectView"));
const ProjectOutline = lazy(() => import("./pages/ProjectOutline"));
const OutlineVersion = lazy(() => import("./pages/OutlineVersion"));
const RoadmapModes = lazy(() => import("./pages/RoadmapModes"));
const Baselines = lazy(() => import("./pages/Baselines"));
const Deviations = lazy(() => import("./pages/Deviations"));
const BaselineCompare = lazy(() => import("./pages/BaselineCompare"));
const Teams = lazy(() => import("./pages/Teams"));
const TeamDetails = lazy(() => import("./pages/TeamDetails"));
const ResetPassword = lazy(() => import("./pages/ResetPassword"));
const ConfirmPasswordReset = lazy(() => import("./pages/ConfirmPasswordReset"));
const Users = lazy(() => import("./pages/Users"));
const UserFeatures = lazy(() => import("./pages/UserFeatures"));
const UserPermissions = lazy(() => import("./pages/UserPermissions"));
const FeatureFlags = lazy(() => import("./pages/FeatureFlags"));
const CreateUser = lazy(() => import("./pages/CreateUser"));
const EditUser = lazy(() => import("./pages/EditUser"));
const ChangePassword = lazy(() => import("./pages/ChangePassword"));
const Changelog = lazy(() => import("./pages/Changelog"));
const NotFound = lazy(() => import("./pages/NotFound"));

function RouteFallback() {
  return (
    <LoadingBlock mih={200} />
  );
}

const SHELL_HEADER_HEIGHT = 56;

function Shell() {
  const admin = useAdmin();
  // The sidebar and tutorial library share the same ordered, permission-filtered sections.
  const sections = visibleSections(admin);
  return (
    <TutorialProvider sections={sections}>
      <ShellLayout admin={admin} sections={sections} />
    </TutorialProvider>
  );
}

function ShellLayout({ admin, sections }: { admin: boolean; sections: readonly NavSection[] }) {
  const { t } = useTranslation();
  const [opened, { toggle, close }] = useDisclosure();
  const { pathname } = useLocation();
  // Every page prints in the light scheme (the print-aware provider in main.tsx reads what this reports).
  usePrintLifecycle();
  // A route change hands the focus to the main area (skipped on the first render; a page that owns the focus keeps it).
  useFocusMainOnNavigation();
  // Desktop navbar collapse — device-level, persisted like the other view settings; the
  // mobile overlay keeps its own `opened` disclosure above and always shows full labels.
  const [navCollapsed, setNavCollapsed] = useStoredState("appShell.navCollapsed", false, isBoolean);
  const rail = navCollapsed && !opened;
  // The telemetry panel: the stored flag is device-level, but a stored `true` shows nothing to a non-admin.
  const panelStored = useTelemetryPanelOpen();
  const showPanel = admin && panelStored;
  const closePanel = () => setTelemetryPanelOpen(false);

  const activeTo = activeNavPath(
    pathname,
    sections.flatMap((section) => section.items),
  );

  const renderLeaf = (leaf: NavLeaf) => {
    const active = leaf.to === activeTo;
    const Icon = leaf.icon;
    const label = t(leaf.label);
    if (rail) {
      // Icon-only: the accessible NAME stays the label (aria-label), so every locator that
      // finds the link by name works in both modes.
      return (
        <Tooltip key={leaf.to} label={label} position="right" withinPortal>
          <NavLink
            component={RouterLink}
            to={leaf.to}
            active={active}
            aria-current={active ? "page" : undefined}
            aria-label={label}
            leftSection={<Icon size={20} stroke={1.5} />}
            className={classes.railLink}
            onClick={close}
          />
        </Tooltip>
      );
    }
    return (
      <NavLink
        key={leaf.to}
        component={RouterLink}
        to={leaf.to}
        active={active}
        aria-current={active ? "page" : undefined}
        label={label}
        leftSection={<Icon size={18} stroke={1.5} />}
        onClick={close}
      />
    );
  };

  return (
    <AppShell
      header={{ height: SHELL_HEADER_HEIGHT }}
      navbar={{ width: { base: 248, sm: rail ? 64 : 232 }, breakpoint: "sm", collapsed: { mobile: !opened } }}
      // 420 px beside the page from `lg` up (the content gives way: at 1200 px the 232 px navbar and the panel still leave ~540 px; the navbar is 248 px on mobile);
      // below it the panel covers the page edge to edge, since a pushed 420 px next to the navbar would leave a sliver.
      aside={{ width: 420, breakpoint: "lg", collapsed: { desktop: !showPanel, mobile: !showPanel } }}
      padding={{ base: "md", md: "lg" }}
    >
      <AppShell.Header>
        <a href="#main-content" className="skip-link">
          {t("appShell.skipToContent")}
        </a>
        <Group h={SHELL_HEADER_HEIGHT} px={{ base: 8, sm: "md" }} justify="space-between" wrap="nowrap" gap={8}>
          <Group gap={8} wrap="nowrap" miw={0}>
            <Burger
              opened={opened}
              onClick={toggle}
              hiddenFrom="sm"
              size="sm"
              aria-label={t("appShell.toggleMobileNav")}
              aria-expanded={opened}
              aria-controls="primary-navigation"
              data-tour="navigation"
            />
            {/* Sits beside the Burger, where the nav it toggles lives. */}
            <Tooltip label={t("appShell.toggleNav")} position="right" withinPortal>
              <ActionIcon
                visibleFrom="sm"
                onClick={() => setNavCollapsed(!navCollapsed)}
                aria-label={t("appShell.toggleNav")}
                data-expanded={!navCollapsed || undefined}
              >
                {navCollapsed ? (
                  <IconLayoutSidebarLeftExpand size={18} />
                ) : (
                  <IconLayoutSidebarLeftCollapse size={18} />
                )}
              </ActionIcon>
            </Tooltip>
            <BrandLogo />
            <Text fw={600} size="md" truncate className={classes.brandText}>
              {t("appShell.brand")}
            </Text>
          </Group>
          <Group gap={8} wrap="nowrap" style={{ flexShrink: 0 }}>
            <TutorialButton />
            <CommandPalette />
            <UserMenu />
          </Group>
        </Group>
      </AppShell.Header>

      <AppShell.Navbar id="primary-navigation" p="xs" data-tour="navigation">
        {/* The link list scrolls when it outgrows the viewport; the version stamp stays pinned. */}
        <AppShell.Section grow component={ScrollArea} type="hover" scrollbarSize={6} offsetScrollbars>
          {sections.map((section, index) => (
            // A labelled, always-open block — never a toggle, so every leaf stays in the DOM
            // for tests and deep links.
            <Box key={section.label} role="group" aria-label={t(section.label)}>
              {rail ? (
                index > 0 && <Divider my={4} mx={8} />
              ) : (
                <Text component="div" className={classes.navSectionLabel}>
                  {t(section.label)}
                </Text>
              )}
              {section.items.map(renderLeaf)}
            </Box>
          ))}
        </AppShell.Section>
        <AppShell.Section pt="xs" style={{ borderTop: "1px solid var(--mantine-color-default-border)" }}>
          <VersionStamp to="/changelog" ta="center" pt={4} compact={rail} />
        </AppShell.Section>
      </AppShell.Navbar>

      <AppShell.Main id="main-content" tabIndex={-1}>
        {/* The deploy notice: above the page and outside the route boundary, so it survives navigation and a page crash. */}
        <UpdateBanner />
        {/* A page crash stays inside the main area — header/nav keep working, and navigating
            anywhere remounts the boundary (see components/ErrorBoundary.tsx). The inner
            Suspense keeps the shell mounted while a lazy page chunk loads. */}
        <RouteErrorBoundary>
          <Suspense fallback={<RouteFallback />}>
            <Outlet />
          </Suspense>
        </RouteErrorBoundary>
      </AppShell.Main>

      {showPanel && (
        <AppShell.Aside aria-label={t("telemetry.title")}>
          {/* Outside every route boundary: its own, with a way to close it (the open flag survives a reload). */}
          <ErrorBoundary fallback={<TelemetryPanelCrash onClose={closePanel} />}>
            <Suspense fallback={<LoadingBlock />}>
              <TelemetryPanel onClose={closePanel} />
            </Suspense>
          </ErrorBoundary>
        </AppShell.Aside>
      )}
    </AppShell>
  );
}

export default function App() {
  return (
    <Suspense fallback={<RouteFallback />}>
      <Routes>
        <Route
          path="/login"
          element={
            <RedirectIfAuthed>
              <Login />
            </RedirectIfAuthed>
          }
        />
        {/* The callback exchanges a one-time fragment even if this browser already has a session. */}
        <Route path="/login/sso" element={<SsoCallback />} />
        <Route
          path="/reset-password"
          element={
            <RedirectIfAuthed>
              <ResetPassword />
            </RedirectIfAuthed>
          }
        />
        {/* Not behind RedirectIfAuthed: a signed-in device may finish a reset (the page clears its local session on success). */}
        <Route path="/reset-password/confirm" element={<ConfirmPasswordReset />} />
        <Route element={<RequireAuth />}>
          <Route element={<Shell />}>
            <Route index element={<Home />} />
            <Route path="plan" element={<Plan />} />
            {/* One page for both: `projects` (no project picked yet) and `projects/:id`. */}
            <Route path="projects" element={<ProjectView />} />
            <Route path="projects/:id" element={<ProjectView />} />
            <Route path="projects/:id/outline" element={<ProjectOutline />} />
            <Route path="projects/:id/outline/versions/:versionId" element={<OutlineVersion />} />
            <Route path="roadmap" element={<RoadmapModes />} />
            {/* 1.29: the Programs page is the Roadmap's overview mode; an old link or bookmark keeps its program pick. */}
            <Route path="programs" element={<LegacyRedirect to={roadmapPath} params={{ mode: "overview" }} />} />
            {/* 1.29: the Milestones page is gone (a project's milestones are its table, a team's its page); an old link goes to the closest of them. */}
            <Route path="milestones" element={<LegacyMilestonesRedirect />} />
            {/* 1.29: the Dependencies page is the Roadmap's dependency panel; an old link or bookmark opens it with its filters. */}
            <Route path="dependencies" element={<LegacyDependenciesRedirect />} />
            {/* 1.32: Team load is folded into the Teams page; an old link or bookmark keeps its ?warning= filter (an old ?past= is ignored since 1.36). */}
            <Route path="team-load" element={<LegacyRedirect to={teamsPath} />} />
            <Route path="baselines" element={<Baselines />} />
            <Route path="baselines/:id" element={<BaselineCompare />} />
            {/* 1.33: the Schedule proposals page is the Roadmap overview's Propose (and its Saved proposals panel); old addresses lead there, a saved one opens its run. */}
            <Route path="schedule-proposals" element={<LegacyRedirect to={roadmapPath} params={{ mode: "overview" }} carry={false} />} />
            <Route path="schedule-proposals/saved/:id" element={<LegacySavedProposalRedirect />} />
            <Route path="deviations" element={<Deviations />} />
            <Route path="people" element={<People />} />
            <Route path="people/:id" element={<PersonDetails />} />
            <Route path="capacity-pools" element={<CapacityPools />} />
            <Route path="public-holidays" element={<PublicHolidays />} />
            <Route path="teams" element={<Teams />} />
            <Route path="teams/:id" element={<TeamDetails />} />
            {/* The management surface — ADMIN only, guarded once here (the pages no longer redirect themselves). */}
            <Route element={<RequireAdmin />}>
              <Route path="users" element={<Users />} />
              <Route path="users/new" element={<CreateUser />} />
              <Route path="users/:id/edit" element={<EditUser />} />
              <Route path="users/:id/features" element={<UserFeatures />} />
              <Route path="users/:id/permissions" element={<UserPermissions />} />
              <Route path="feature-flags" element={<FeatureFlags />} />
              <Route path="integrations/jira" element={<JiraConnections />} />
              <Route path="integrations/jira/:id" element={<JiraConnectionDetails />} />
              <Route path="integrations/flow" element={<FlowConnections />} />
              <Route path="integrations/flow/:id" element={<FlowConnectionDetails />} />
            </Route>
            <Route path="change-password" element={<ChangePassword />} />
            <Route path="changelog" element={<Changelog />} />
            {/* The authenticated catch-all — LAST child, never feature-gated. */}
            <Route path="*" element={<NotFound />} />
          </Route>
        </Route>
      </Routes>
    </Suspense>
  );
}
