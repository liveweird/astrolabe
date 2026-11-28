import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Alert } from "@mantine/core";
import { ADMIN_ONLY_STATE } from "../auth";

/**
 * The note a non-admin sees on Home after opening an administrator's page (Users, Feature flags, an integration): the redirect used to say nothing. Read once from the
 * location state, then the state is dropped from the history entry (a reload or a later Back does not show it again); closing it hides it. A neutral note, not an error:
 * nothing failed, the page is simply not theirs. No request fires for the redirected caller (the pages' queries stay `enabled: isAdmin()`).
 */
export default function AdminOnlyNotice() {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const [shown, setShown] = useState(() => (location.state as typeof ADMIN_ONLY_STATE | null)?.adminOnly === true);
  const { pathname, search, hash } = location;
  useEffect(() => {
    if (shown) navigate({ pathname, search, hash }, { replace: true, state: null });
  }, [shown, navigate, pathname, search, hash]);
  if (!shown) return null;
  return (
    <Alert color="gray" variant="light" role="note" withCloseButton closeButtonLabel={t("common.action.close")} onClose={() => setShown(false)}>
      {t("common.adminOnlyNotice")}
    </Alert>
  );
}
