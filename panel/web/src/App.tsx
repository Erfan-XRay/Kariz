import { useCallback, useEffect, useMemo, useState } from "react";
import { ApiError, api, setCsrf } from "./api";
import type { ServerInfo, SessionInfo } from "./api";
import { Login, loginError, tokenIn } from "./Login";
import { MapPage, ServersPage, SETTINGS, SettingsPage } from "./pages";
import { LogsPage } from "./Logs";
import { NetworksPage } from "./Networks";
import { PAGES, Shell } from "./Shell";
import type { Live, PageId } from "./Shell";
import { TunnelsPage } from "./Tunnels";
import { ServersDialog, UpdateDialog, UpdatePill, UpdatesSection, useUpdate } from "./Update";
import { DonateDialog, DonateSection, GoalCard, GoalSums, useDonate, useGoalAfterUpdate } from "./Donate";
import { pairTunnels, withMeta } from "./derive";
import { useApp } from "./store";
import { QanatLoader } from "./ui";

type Screen = "boot" | "login" | "app";

// A login link in the address (`#t=...`) is read once, when the page loads, and taken out of
// the address at once: it must not stay in the history, and it works only once anyway.
const bootLink = tokenIn(location.hash);
if (bootLink) history.replaceState(null, "", location.pathname + location.search);

export interface Route {
  page: PageId;
  /** A tunnel's own page, under Tunnels. */
  tunnel?: string;
  /** A part of the settings. */
  section?: string;
}

/** `#/tunnels/main` as a route; anything else is the map. */
function readRoute(): Route {
  const [, page, sub] = location.hash.split("/");
  const name = sub ? decodeURIComponent(sub) : undefined;
  if (!(PAGES as string[]).includes(page)) return { page: "map" };
  return { page: page as PageId, tunnel: page === "tunnels" ? name : undefined, section: page === "settings" ? name : undefined };
}

function Boot({ note }: { note: string }) {
  const { t } = useApp();
  return (
    <section id="boot" className="screen is-on" aria-label={t("a11y.loading")} aria-busy="true">
      <div className="boot-inner">
        <QanatLoader />
        <p className="boot-note" role="status">
          {note}
        </p>
      </div>
    </section>
  );
}

export function App() {
  const { t, num, toast } = useApp();
  const [screen, setScreen] = useState<Screen>("boot");
  const [bootNote, setBootNote] = useState("");
  const [info, setInfo] = useState<SessionInfo | null>(null);
  const [loginError0, setLoginError0] = useState("");
  const [route, setRoute] = useState<Route>(readRoute);
  const [servers, setServers] = useState<ServerInfo[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [live, setLive] = useState<Live>({ state: "ok", at: 0 });
  const [agentsOn, setAgentsOn] = useState(false);
  const [reload, setReload] = useState(0);
  const [updating, setUpdating] = useState(false);
  const [updatingServers, setUpdatingServers] = useState(false);
  const [donating, setDonating] = useState(false);
  const update = useUpdate(screen === "app");
  const donate = useDonate(screen === "app");
  const donateUrl = donate?.url ?? null;
  const goal = donateUrl ? (donate?.goal ?? null) : null;
  useGoalAfterUpdate(update.status?.current, donate ? goal : undefined);
  const openDonate = useCallback(() => setDonating(true), []);
  const [rising, setRising] = useState(false);
  const [loginKey, setLoginKey] = useState(0);

  // The address follows the page, so Back works and a reload keeps it.
  const navigate = useCallback((to: Route, replace = false) => {
    const sub = to.tunnel ?? to.section;
    const hash = `#/${to.page}${sub ? `/${encodeURIComponent(sub)}` : ""}`;
    if (location.hash !== hash) history[replace ? "replaceState" : "pushState"](null, "", hash);
    setRoute(to);
  }, []);

  useEffect(() => {
    const onPop = () => setRoute(readRoute());
    addEventListener("popstate", onPop);
    return () => removeEventListener("popstate", onPop);
  }, []);

  const enter = useCallback((csrf: string | undefined) => {
    setCsrf(csrf);
    setRising(true);
    setScreen("app");
  }, []);

  // The logo shows only if the session takes a moment to look up. A link in the address signs in
  // right here, without showing the sign-in form at all; only if it fails does the form come,
  // with the reason.
  useEffect(() => {
    let cancelled = false;
    const wait = new Promise((r) => setTimeout(r, 120));
    void (async () => {
      const s = await api.session().catch(() => ({ authenticated: false, has_password: false }) as SessionInfo);
      if (cancelled) return;
      setInfo(s);
      if (bootLink) {
        setBootNote(t("login.checking"));
        try {
          const { csrf } = await api.loginWithLink(bootLink);
          const kept = await api.session().then((x) => x.authenticated, () => false);
          await wait;
          if (cancelled) return;
          if (!kept) {
            setLoginError0(t("login.noCookie"));
            setScreen("login");
            return;
          }
          void api.session().then(setInfo).catch(() => {});
          enter(csrf);
          setTimeout(() => toast(t("welcome"), "ok"), 500);
        } catch (e) {
          await wait;
          if (cancelled) return;
          setLoginError0(loginError(e, true, t, num));
          setScreen("login");
        }
        return;
      }
      await wait;
      if (cancelled) return;
      if (s.authenticated) enter(s.csrf);
      else setScreen("login");
    })();
    return () => {
      cancelled = true;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const signOut = useCallback(() => {
    setCsrf(undefined);
    setServers([]);
    setLoaded(false);
    setLoginError0("");
    void api.session().then(setInfo).catch(() => {});
    setLoginKey((k) => k + 1);
    setScreen("login");
  }, []);

  // The servers, kept fresh while the dashboard is open. A session that ended (a revoked
  // one, a new password elsewhere) takes the panel back to the sign-in page; a panel that
  // does not answer is said so at the top, and the page keeps the last numbers it had.
  useEffect(() => {
    if (screen !== "app") return;
    let alive = true;
    let misses = 0;
    const load = () =>
      api
        .servers()
        .then((r) => {
          if (!alive) return;
          misses = 0;
          setServers(withMeta(r.servers, r.tunnel_meta));
          setAgentsOn(r.agents);
          setLoaded(true);
          setLive({ state: "ok", at: Date.now() });
        })
        .catch((e) => {
          if (!alive) return;
          if (e instanceof ApiError && e.status === 401) return signOut();
          misses++;
          if (misses >= 2) setLive((l) => ({ ...l, state: "lost" }));
        });
    void load();
    const id = setInterval(load, 2500);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [screen, signOut, reload]);

  const tunnels = useMemo(() => pairTunnels(servers), [servers]);
  const tunnelTitles = useMemo(() => tunnels.map((x) => [x.name, x.title] as const), [tunnels]);
  // What needs a look, as a number on its page's name in the menu.
  const attention = { servers: servers.filter((s) => !s.online).length, tunnels: tunnels.filter((x) => x.state === "down").length };
  const tunnelCount = tunnelTitles.length;
  const items = useMemo(
    () => [
      ...tunnelTitles.map(([name, title]) => ({ label: t("pal.openTunnel", { name: title }), icon: "tunnels", run: () => navigate({ page: "tunnels", tunnel: name }) })),
      ...SETTINGS.map(([section, label, icon]) => ({ label: `${t("page.settings")}: ${t(label)}`, icon, run: () => navigate({ page: "settings", section }) })),
    ],
    [tunnelTitles.join(), t, navigate], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const tunnelTitle = tunnelTitles.find(([name]) => name === route.tunnel)?.[1];
  // Nothing is counted before the first reading: "0 tunnels" would be a lie.
  const waiting = !loaded && ["map", "servers", "tunnels"].includes(route.page);
  const subtitle = waiting
    ? "…"
    : route.page === "map"
      ? t("page.mapSub", { s: num(servers.length), t: num(tunnelCount) })
      : route.page === "servers"
        ? t("srv.sub", { n: num(servers.length) })
        : route.page === "tunnels"
          ? t("tun.sub", { n: num(tunnelCount) })
          : route.page === "networks"
            ? t("net.sub")
            : route.page === "logs"
              ? t("logs.sub")
              : t("set.sub");
  const changed = () => setReload((n) => n + 1);

  return (
    <>
      {screen === "boot" && <Boot note={bootNote} />}
      {screen === "login" && info && (
        <Login
          key={loginKey}
          hasPassword={info.has_password}
          initialError={loginError0}
          onSignedIn={(csrf) => {
            void api.session().then(setInfo).catch(() => {});
            enter(csrf);
          }}
        />
      )}
      {screen === "app" && (
        <Shell
          route={route}
          tunnelTitle={tunnelTitle}
          navigate={navigate}
          subtitle={subtitle}
          rising={rising}
          live={live}
          items={items}
          attention={attention}
          flow={loaded ? tunnels.reduce((n, x) => n + (x.state === "up" ? x.rate : 0), 0) : null}
          goal={goal && <GoalCard key={goal.version} goal={goal} onOpen={openDonate} />}
          onDonate={donateUrl ? openDonate : undefined}
          goalSums={goal && <GoalSums goal={goal} />}
          onLogout={() => {
            void api.logout().finally(signOut);
          }}
          notice={<UpdatePill status={update.status} onOpen={() => setUpdating(true)} onServers={() => setUpdatingServers(true)} />}
        >
          {route.page === "map" && <MapPage servers={servers} loaded={loaded} navigate={navigate} outdated={update.status?.outdated.length ?? 0} onUpdateServers={() => setUpdatingServers(true)} />}
          {route.page === "servers" && <ServersPage servers={servers} loaded={loaded} agentsOn={agentsOn} onChanged={changed} />}
          {route.page === "tunnels" && (
            <TunnelsPage
              servers={servers}
              loaded={loaded}
              open={route.tunnel ?? null}
              setOpen={(name) => navigate({ page: "tunnels", tunnel: name ?? undefined })}
              onChanged={changed}
            />
          )}
          {route.page === "networks" && <NetworksPage servers={servers} onChanged={changed} onOpenTunnel={(name) => navigate({ page: "tunnels", tunnel: name })} />}
          {route.page === "logs" && <LogsPage servers={servers} />}
          {route.page === "settings" && (
            <SettingsPage
              section={route.section}
              onSection={(section) => navigate({ page: "settings", section })}
              hasPassword={info?.has_password ?? false}
              onPasswordSet={() => setInfo((i) => (i ? { ...i, has_password: true } : i))}
              updates={
                <>
                  <UpdatesSection status={update.status} reload={update.reload} />
                  {donateUrl && <DonateSection goal={goal} onOpen={openDonate} />}
                </>
              }
            />
          )}
          {donating && donateUrl && <DonateDialog url={donateUrl} goal={goal} version={update.status?.current ?? ""} onClose={() => setDonating(false)} />}
          {updating && update.status && <UpdateDialog status={update.status} onClose={() => setUpdating(false)} />}
          {updatingServers && update.status && (
            <ServersDialog
              status={update.status}
              onClose={() => {
                setUpdatingServers(false);
                update.reload();
              }}
            />
          )}
        </Shell>
      )}
    </>
  );
}
