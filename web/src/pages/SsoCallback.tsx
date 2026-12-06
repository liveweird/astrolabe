import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Anchor, Stack } from "@mantine/core";
import { Link as RouterLink, useLocation, useNavigate } from "react-router-dom";
import { ApiError } from "../api/http";
import { exchangeSsoCode, ssoReturnState } from "../api/auth";
import { getSessionSnapshot, isSessionCurrent, persistSession } from "../api/session";
import { internalReturnLocation, notifyAuthChange } from "../auth";
import AuthCard from "../components/AuthCard";
import FormErrorAlert from "../components/FormErrorAlert";
import LoadingBlock from "../components/LoadingBlock";

type Props = {
  /** Test seam; production deliberately performs a full-document replacement after publishing the session. */
  replaceLocation?: (destination: string) => void;
};

const replaceBrowserLocation = (destination: string) => window.location.replace(destination);

/** What went wrong, kept as a key so the words are translated at render and follow a language switch. */
type CallbackError = "missingCode" | "invalidCode" | "throttled" | "exchangeFailed";

const ERROR_KEYS: Record<CallbackError, "auth.ssoMissingCode" | "auth.ssoInvalidCode" | "auth.ssoThrottled" | "auth.ssoExchangeFailed"> = {
  missingCode: "auth.ssoMissingCode",
  invalidCode: "auth.ssoInvalidCode",
  throttled: "auth.ssoThrottled",
  exchangeFailed: "auth.ssoExchangeFailed",
};

export default function SsoCallback({ replaceLocation = replaceBrowserLocation }: Props = {}) {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const started = useRef(false);
  const mounted = useRef(false);
  // BrowserRouter may still expose its pre-replacement fragment during a synchronous
  // SessionBoundary remount. The browser address bar is the only credential source: once its
  // fragment is scrubbed, no remounted callback can exchange the code a second time.
  const [code] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get("code") ?? "");
  const [error, setError] = useState<CallbackError | null>(() => code ? null : "missingCode");
  const [requestSession] = useState(getSessionSnapshot);

  useEffect(() => {
    mounted.current = true;
    if (started.current) return () => { mounted.current = false; };
    started.current = true;
    // The code must leave the address bar before the exchange, but a router navigation here can
    // remount this lazy route. That strands the successful request on the unmounted instance and
    // the replacement sees no code. A same-document history replacement removes only the fragment,
    // preserves React Router's state/key, and deliberately emits no navigation event.
    if (window.location.pathname === location.pathname) {
      window.history.replaceState(window.history.state, "", `${location.pathname}${location.search}`);
    }
    if (!code) {
      return () => { mounted.current = false; };
    }
    void exchangeSsoCode(code).then(
      (session) => {
        if (!mounted.current) return;
        // Ownership is checked at the last possible moment. Persisting synchronously changes the
        // SessionBoundary key and unmounts this callback, so finish the publish + navigation as one
        // uninterrupted sequence and do not consult `mounted` again after persistSession.
        if (!isSessionCurrent(requestSession)) {
          navigate("/login", { replace: true });
          return;
        }
        const returnState = ssoReturnState(true);
        persistSession(session);
        notifyAuthChange();
        replaceLocation(internalReturnLocation(returnState));
      },
      (reason: unknown) => {
        if (!mounted.current) return;
        if (reason instanceof ApiError && reason.status === 401) {
          setError("invalidCode");
        } else if (reason instanceof ApiError && reason.status === 429) {
          setError("throttled");
        } else {
          setError("exchangeFailed");
        }
      },
    );
    return () => { mounted.current = false; };
  }, [code, location.pathname, location.search, navigate, replaceLocation, requestSession]);

  return (
    <AuthCard title={t("auth.ssoCompletingTitle")}>
      {error ? (
        <Stack>
          <FormErrorAlert>{t(ERROR_KEYS[error])}</FormErrorAlert>
          <Anchor component={RouterLink} to="/login" ta="center" underline="always">
            {t("auth.backToSignIn")}
          </Anchor>
        </Stack>
      ) : <LoadingBlock mih={100} />}
    </AuthCard>
  );
}
