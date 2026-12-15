import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ensureSignedInWithFabric, initEmbeddedAuth } from '@microsoft/rayfin-auth-provider-fabric';
import type { FabricAuthOptions } from '@microsoft/rayfin-auth-provider-fabric';
import type { OpaqueSession } from '@microsoft/rayfin-auth';
import type { Controls, DashboardData, ControlKind, ControlRow } from '@metrics/shared';
import App from './App.js';
import { createClient, getControls, loadDashboard, putControls, type AppClient } from './service.js';
import './styles.css';

declare const __SYNTHETIC__: boolean;
const message = (error: unknown) => error instanceof Error ? error.message : 'Unexpected operation failure';
const cutoff = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);

function Shell() {
  const [client, setClient] = useState<AppClient | null>(null);
  const [session, setSession] = useState<OpaqueSession | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [data, setData] = useState<DashboardData | null>(null);
  const [controls, setControls] = useState<Controls | null>(null);
  const [isAdmin, setAdmin] = useState(false);
  const [loading, setLoading] = useState(false);
  const [range, setRange] = useState({ enterprise: __SYNTHETIC__ ? 'synthetic-enterprise' : '',
    since: __SYNTHETIC__ ? '2026-01-01' : cutoff, until: __SYNTHETIC__ ? '2026-01-02' : cutoff });
  const request = useRef(0);
  const options = useRef<FabricAuthOptions | null>(null);

  useEffect(() => {
    let active = true;
    let dispose: (() => void) | undefined;
    void (async () => {
      try {
        if (__SYNTHETIC__) {
          if (!['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) {
            throw new Error('Synthetic preview is restricted to localhost and must not be deployed');
          }
          const sample = await import('./demo.js');
          if (active) { setData(sample.demoData); setControls(sample.demoControls); setReady(true); }
          return;
        }
        const app = await createClient();
        if (!active) { app.dispose(); return; }
        const fabricOptions: FabricAuthOptions = { workspaceId: app.runtimeConfig!.workspaceId!, projectId: app.runtimeConfig!.itemId!,
          tenantId: app.runtimeConfig?.tenantId, fabricPortalUrl: app.runtimeConfig!.portalUrl!,
          returnOrigin: location.origin };
        options.current = fabricOptions;
        await initEmbeddedAuth(app.auth, fabricOptions);
        if (!active) { app.dispose(); return; }
        setClient(app); setSession(app.auth.getSession()); setReady(true);
        const subscription = app.auth.onSessionChange((updated) => {
          if (!active) return;
          setSession(updated);
          if (!updated?.isAuthenticated) {
            request.current++; setData(null); setControls(null); setAdmin(false); setLoading(false);
          }
        });
        dispose = () => { subscription(); app.dispose(); };
      } catch (e) { if (active) { setError(message(e)); setReady(true); } }
    })();
    return () => { active = false; dispose?.(); };
  }, []);

  function signIn() {
    if (!client || !options.current) return;
    setError(null);
    // Called synchronously inside a click gesture; do not lazy-import the provider.
    void ensureSignedInWithFabric(client.auth, options.current).then(setSession).catch((e: unknown) => setError(message(e)));
  }
  async function load(enterprise: string, since: string, until: string) {
    const revision = ++request.current;
    setLoading(true); setError(null);
    try {
      if (__SYNTHETIC__) {
        const sample = await import('./demo.js');
        if (enterprise !== 'synthetic-enterprise' || since !== '2026-01-01' || !['2026-01-02', '2026-01-31'].includes(until)) {
          throw new Error('Offline sample covers synthetic-enterprise, 2026-01-01 through 2026-01-02 or 2026-01-31 only');
        }
        setData(until === '2026-01-31' ? sample.demoMonthlyData : sample.demoData); setRange({ enterprise, since, until }); return;
      }
      if (!client || !session?.isAuthenticated) throw new Error('Sign-in required');
      const analytics = await loadDashboard(client, enterprise, since, until);
      const saved = await getControls(client);
      const admin = await client.functions.adminCapability.invoke();
      if (revision !== request.current) return;
      setData(analytics); setControls(saved); setAdmin(admin); setRange({ enterprise, since, until });
    } catch (e) { if (revision === request.current) { setData(null); setError(message(e)); } }
    finally { if (revision === request.current) setLoading(false); }
  }
  async function save(kind: ControlKind, rows: ControlRow[], expectedRevision: string) {
    if (!client || __SYNTHETIC__) throw new Error('Synthetic preview cannot save controls');
    await putControls(client, kind, rows, expectedRevision);
    setControls(await getControls(client));
  }
  function signOut() {
    if (!client) return;
    void client.auth.signOut().catch((e: unknown) => setError(message(e)));
  }

  if (!ready || (!__SYNTHETIC__ && !session?.isAuthenticated)) {
    return <main className="signin"><section className="panel"><p className="eyebrow">COPILOT METRICS · FABRIC</p>
      <h1>Enterprise intelligence,<br />without the guesswork.</h1>
      <p>Entra sign-in protects usage metadata and project controls. GitHub credentials never enter your browser.</p>
      {!ready ? <p role="status">Initializing secure session…</p> : <button className="primary" disabled={!client} onClick={signIn}>Sign in with Microsoft Fabric</button>}
      {error && <p role="alert" className="error">{error}</p>}
      <p className="muted">Offline sample: <code>npm run preview:synthetic</code>. No backend is provisioned by that command.</p>
    </section></main>;
  }
  return <App data={data} controls={controls} loading={loading} error={error} demo={__SYNTHETIC__}
    isAdmin={isAdmin} {...range} onLoad={(e, s, u) => void load(e, s, u)} onSave={save} onSignOut={signOut} />;
}

const root = document.getElementById('root');
if (!root) throw new Error('Missing app root');
createRoot(root).render(<Shell />);
