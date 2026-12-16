import { useContext } from "react";
import { useNavigate, Link as RouterLink } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import {
  Avatar,
  Badge,
  Box,
  Group,
  Indicator,
  Menu,
  Text,
  UnstyledButton,
  useMantineColorScheme,
  VisuallyHidden,
} from "@mantine/core";
import { IconActivity, IconCheck, IconChevronDown, IconHelpCircle, IconHistory, IconKey, IconLogout } from "@tabler/icons-react";
import { logout } from "../api/auth";
import { getUserId } from "../api/session";
import { getUser, setUserLanguage } from "../api/users";
import { flagSignedOut, useAdmin } from "../auth";
import { asSupportedLanguage, NATIVE_LANGUAGE_NAMES, SUPPORTED_LANGUAGES } from "../i18n";
import { useMenuTabExit } from "../hooks/useMenuTabExit";
import { useChangelogUnseen } from "../hooks/useChangelogSeen";
import { setTelemetryPanelOpen, useTelemetryPanelOpen } from "../hooks/useTelemetryPanel";
import { TutorialContext } from "./tutorialContext";
import { menuTriggerOf } from "../utils/menuOpener";
import DestructiveMenuItem from "./DestructiveMenuItem";

const IDENTITY_STALE_MS = 5 * 60_000;

const THEMES = [
  { value: "light", label: "appShell.userMenu.themeLight" },
  { value: "dark", label: "appShell.userMenu.themeDark" },
  { value: "auto", label: "appShell.userMenu.themeAuto" },
] as const;

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

/**
 * The header account menu (v1.19.0): the signed-in user's identity, and every account-scoped
 * control that used to be scattered over the shell — the language switcher, the colour
 * scheme, Change password, the Changelog (with the what's-new marker), Sign out.
 *
 * Identity comes from `GET /users/{id}` (self-or-admin; the session stores no name/email),
 * under the `["user", id]` key an admin's own edit invalidates. The menu never depends on
 * that fetch — Sign out works while it loads or fails. Language: the languages' NATIVE names
 * (readable before switching); a pick switches the UI and fire-and-forgets the server-side
 * user language (one synced language — it drives every email sent to the user). Theme: the
 * three real states (light / dark / system — the provider mounts `defaultColorScheme="auto"`),
 * as items with `closeMenuOnClick={false}` so the menu stays open (not a SegmentedControl: a radiogroup is not allowed inside `role="menu"`, axe
 * `aria-required-children`). The what's-new dot rides
 * the TRIGGER (`title` = the accessible "What's new" e2e looks for) and the Changelog item
 * carries a text badge instead of a second title — two titled nodes would trip strict-mode
 * locators while the menu is open.
 */
export default function UserMenu() {
  const { t, i18n } = useTranslation();
  const admin = useAdmin();
  const navigate = useNavigate();
  const { colorScheme, setColorScheme } = useMantineColorScheme();
  const changelogUnseen = useChangelogUnseen();
  const telemetryOpen = useTelemetryPanelOpen();
  const userId = getUserId();
  const tabExit = useMenuTabExit();
  const current = asSupportedLanguage(i18n.resolvedLanguage);
  const tutorials = useContext(TutorialContext);

  const identity = useQuery({
    queryKey: ["user", userId],
    queryFn: () => getUser(userId!),
    enabled: userId !== null,
    staleTime: IDENTITY_STALE_MS,
  });
  const name = identity.data?.name ?? "";

  function pickLanguage(lng: string) {
    void i18n.changeLanguage(lng);
    if (userId !== null) {
      setUserLanguage(userId, lng).catch((e: unknown) => console.error("Language sync failed", e));
    }
  }

  async function handleSignOut() {
    const revocation = logout();
    flagSignedOut();
    // The explicit navigation commits the cleared session and /login together. Broadcasting the
    // clear here can rerender RequireAuth on the old protected URL and save it as a login return.
    navigate("/login", { replace: true });
    await revocation;
  }

  return (
    <Menu width={260} {...tabExit.menu}>
      {/* The Indicator wraps the TARGET, not the other way round: Menu.Target clones its child
          with aria-expanded/aria-controls, which are only allowed on the button. */}
      <Indicator
        color="red"
        size={8}
        offset={4}
        disabled={!changelogUnseen}
        title={changelogUnseen ? t("changelog.whatsNew") : undefined}
      >
        <Menu.Target>
          {/* No aria-label: the name is the visible name plus a visually hidden "Account menu" (WCAG 2.5.3 Label in Name — a label
              that replaces the visible words fails axe's label-content-name-mismatch). The initials are decoration for the name beside them. */}
          <UnstyledButton px={4} py={2} data-tour="user-menu">
            <Group gap={6} wrap="nowrap">
              <Avatar size={28} radius="xl" color="astrolabe" variant="light" aria-hidden>
                {initials(name)}
              </Avatar>
              {name && (
                <Text size="sm" fw={500} visibleFrom="md" truncate maw={160}>
                  {name}
                </Text>
              )}
              <IconChevronDown size={14} />
              <VisuallyHidden>{t("appShell.userMenu.open")}</VisuallyHidden>
            </Group>
          </UnstyledButton>
        </Menu.Target>
      </Indicator>
      <Menu.Dropdown {...tabExit.dropdown}>
        <Box px="sm" py="xs">
          <Text size="sm" fw={500} truncate>
            {name || "—"}
          </Text>
          <Group gap="xs" wrap="nowrap">
            <Text size="xs" c="dimmed" truncate>
              {identity.data?.email ?? "—"}
            </Text>
            {admin && (
              <Badge size="xs" variant="outline" color="gray">
                {t("common.role.ADMIN")}
              </Badge>
            )}
          </Group>
        </Box>
        <Menu.Divider />
        <Menu.Label>{t("appShell.userMenu.language")}</Menu.Label>
        {SUPPORTED_LANGUAGES.map((lng, index) => (
          <Menu.Item
            key={lng}
            // The menu opens on its first item, like every menu.
            data-autofocus={index === 0 ? true : undefined}
            onClick={() => pickLanguage(lng)}
            // Mantine fixes the item's role to "menuitem" (not overridable), so the chosen language is carried by the global aria-current.
            aria-current={lng === current ? "true" : undefined}
            leftSection={lng === current ? <IconCheck size={14} /> : <Box w={14} />}
          >
            {NATIVE_LANGUAGE_NAMES[lng]}
          </Menu.Item>
        ))}
        <Menu.Label>{t("appShell.userMenu.theme")}</Menu.Label>
        {THEMES.map(({ value, label }) => (
          <Menu.Item
            key={value}
            closeMenuOnClick={false}
            onClick={() => setColorScheme(value)}
            // The language items' idiom: Mantine fixes the role to "menuitem", so the chosen theme is carried by aria-current.
            aria-current={value === colorScheme ? "true" : undefined}
            leftSection={value === colorScheme ? <IconCheck size={14} /> : <Box w={14} />}
          >
            {t(label)}
          </Menu.Item>
        ))}
        <Menu.Divider />
        {/* An account linked to single sign-on has no password to change (the server answers 409), so the item is not offered. */}
        {!identity.data?.ssoLinked && (
          <Menu.Item component={RouterLink} to="/change-password" leftSection={<IconKey size={14} />}>
            {t("appShell.nav.changePassword")}
          </Menu.Item>
        )}
        <Menu.Item
          component={RouterLink}
          to="/changelog"
          leftSection={<IconHistory size={14} />}
          rightSection={
            changelogUnseen ? (
              <Badge size="xs" color="gray">
                {t("changelog.newBadge")}
              </Badge>
            ) : undefined
          }
        >
          {t("appShell.nav.changelog")}
        </Menu.Item>
        {tutorials && (
          <Menu.Item
            leftSection={<IconHelpCircle size={14} aria-hidden="true" />}
            onClick={(event) => tutorials.openLibrary(menuTriggerOf(event.currentTarget))}
          >
            {t("tutorials.label")}
          </Menu.Item>
        )}
        {admin && (
          // ADMIN only. A toggle: the check mark says it is on (aria-current, the language items' idiom: Mantine fixes the role).
          <Menu.Item
            leftSection={<IconActivity size={14} />}
            rightSection={telemetryOpen ? <IconCheck size={14} /> : undefined}
            aria-current={telemetryOpen ? "true" : undefined}
            onClick={() => setTelemetryPanelOpen(!telemetryOpen)}
          >
            {t("telemetry.menuItem")}
          </Menu.Item>
        )}
        <Menu.Divider />
        <DestructiveMenuItem leftSection={<IconLogout size={14} />} onClick={() => void handleSignOut()}>
          {t("appShell.userMenu.signOut")}
        </DestructiveMenuItem>
      </Menu.Dropdown>
    </Menu>
  );
}
