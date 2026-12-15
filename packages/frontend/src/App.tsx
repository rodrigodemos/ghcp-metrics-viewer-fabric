import { useMemo, useState } from 'react';
import {
  csvColumns, csvExport, parseControlCsv, parsePayload, validateControls,
  type Controls, type ControlKind, type ControlRow, type DashboardData, type Status,
} from '@metrics/shared';
import { attribution, bookedVersions, breakdown, payloadRows, scopeSummary, teamSummary, userSummary, type DisplayRow } from './dashboard.js';
import './styles.css';

export interface AppProps {
  data: DashboardData | null; controls: Controls | null; loading: boolean; error: string | null;
  demo: boolean; isAdmin: boolean; enterprise: string; since: string; until: string;
  onLoad: (enterprise: string, since: string, until: string) => void;
  onSave: (kind: ControlKind, rows: ControlRow[], expectedRevision: string) => Promise<void>;
  onSignOut: () => void;
}

const tabs = ['Overview', 'Teams', 'Languages', 'Editors', 'Copilot Chat', 'Agent Activity',
  'Pull Requests', 'Models', 'Users', 'Billing', 'Attribution', 'Controls', 'Diagnostics'] as const;
type Tab = typeof tabs[number];
const titles: Record<string, string> = {
  user_initiated_interaction_count: 'Interactions', code_generation_activity_count: 'Generations',
  code_acceptance_activity_count: 'Acceptances', loc_added_sum: 'LOC added', loc_deleted_sum: 'LOC deleted',
};
function display(value: unknown): string {
  if (value === undefined || value === null) return 'Unavailable';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}
function saveCsv(name: string, rows: DisplayRow[]) {
  const blob = new Blob([csvExport(Object.keys(rows[0] ?? {}), rows)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = `${name}.csv`; anchor.click();
  URL.revokeObjectURL(url);
}

export function DataTable({ rows, title, columns }: { rows: DisplayRow[]; title: string; columns?: string[] }) {
  const [sort, setSort] = useState<{ key: string; ascending: boolean } | null>(null);
  const [page, setPage] = useState(0);
  const fields = columns ?? Object.keys(rows[0] ?? {});
  const sorted = useMemo(() => !sort ? rows : [...rows].sort((a, b) =>
    String(a[sort.key] ?? '').localeCompare(String(b[sort.key] ?? ''), undefined, { numeric: true }) * (sort.ascending ? 1 : -1)), [rows, sort]);
  const last = Math.max(0, Math.ceil(sorted.length / 25) - 1);
  const selectedPage = Math.min(page, last);
  return <section className="panel">
    <div className="panel-title"><h2>{title}</h2><button disabled={!rows.length} onClick={() => saveCsv(title, rows)}>Export CSV</button></div>
    {!rows.length ? <p className="empty">No reported rows. This does not imply zero activity or complete source coverage.</p> :
      <><div className="table-scroll"><table><thead><tr>{fields.map((field) => <th key={field}
        aria-sort={sort?.key === field ? sort.ascending ? 'ascending' : 'descending' : 'none'}>
        <button onClick={() => { setSort({ key: field, ascending: sort?.key === field ? !sort.ascending : true }); setPage(0); }}>
          {titles[field] ?? field}{sort?.key === field ? sort.ascending ? ' ↑' : ' ↓' : ''}
        </button></th>)}</tr></thead><tbody>{sorted.slice(selectedPage * 25, selectedPage * 25 + 25).map((row, i) =>
        <tr key={i}>{fields.map((field) => <td key={field}>{row[field] ?? 'Unavailable'}</td>)}</tr>)}</tbody></table></div>
        <div className="pagination"><span>{rows.length} rows · Page {selectedPage + 1} of {last + 1}</span>
          <button disabled={selectedPage === 0} onClick={() => setPage(selectedPage - 1)}>Previous</button>
          <button disabled={selectedPage === last} onClick={() => setPage(selectedPage + 1)}>Next</button></div></>}
  </section>;
}

function Trend({ data }: { data: DashboardData }) {
  const daily = payloadRows(data.rows.usage_scope_day);
  const valid = daily.filter((r) => r.user_initiated_interaction_count != null);
  const max = Math.max(1, ...valid.map((r) => Number(r.user_initiated_interaction_count)));
  return <section className="panel"><div className="panel-title"><h2>Daily interactions</h2><span className="muted">Enterprise report, UTC</span></div>
    {valid.length ? <div className="trend" role="img" aria-label="Daily reported interaction counts">
      {daily.map((r) => <div className="trend-column" key={String(r.date)}>
        <span>{display(r.user_initiated_interaction_count)}</span>
        <div className="bar" style={{ height: r.user_initiated_interaction_count == null ? 0 : `${Math.max(1, Number(r.user_initiated_interaction_count) / max * 140)}px` }} />
        <small>{String(r.date).slice(5)}</small>
      </div>)}
    </div> : <p className="empty">Daily interactions unavailable in this report.</p>}
  </section>;
}

function ControlEditor({ controls, isAdmin, onSave }: Pick<AppProps, 'controls' | 'isAdmin' | 'onSave'>) {
  const [kind, setKind] = useState<ControlKind>('mappings');
  const [draft, setDraft] = useState<ControlRow[] | null>(null);
  const [draftRevision, setDraftRevision] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [editId, setEditId] = useState<string | undefined>();
  const [csv, setCsv] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [notice, setNotice] = useState('');
  const current = draft ?? controls?.[kind] ?? [];
  function stage(rows: ControlRow[]) {
    setDraft(rows);
    setDraftRevision((revision) => revision ?? controls?.revision ?? null);
  }
  function safely(action: () => void) {
    try { setError(''); setNotice(''); action(); setConfirmed(false); } catch (e) { setError(e instanceof Error ? e.message : 'Invalid control input'); }
  }
  async function commit() {
    if (!controls || !draft || !confirmed || draftRevision === null) return;
    setSaving(true); setError('');
    try {
      await onSave(kind, validateControls(kind, draft), draftRevision);
      setDraft(null); setDraftRevision(null); setConfirmed(false);
      setNotice(kind === 'invoices' ? 'Approval stored immutably. Booking stays disabled until this approval ID is explicitly selected in reviewed ingestion configuration.'
        : 'Saved. Analytics change after the next complete ingestion snapshot.');
    } catch (e) { setError(e instanceof Error ? e.message : 'Save failed; reload and check revision before retrying'); }
    finally { setSaving(false); }
  }
  return <section className="panel"><h2>Business controls</h2>
    <p>Effective dates are UTC [start, end). CSV import replaces the selected collection atomically, not a row-by-row append.
      Booked values and invoice approvals are immutable. Invoice CSVs append reviewed approvals, never replace history.
      Finance approval must cover only comparable Copilot AI-credit USD, excluding subscriptions, taxes and other products.
      Changes do not invent repository allocation.</p>
    {!isAdmin && <p className="notice">Read-only. Only server-authorized administrators can edit or import.</p>}
    <label>Collection <select value={kind} disabled={saving} onChange={(e) => {
      setKind(e.target.value as ControlKind); setDraft(null); setDraftRevision(null); setFields({}); setEditId(undefined);
      setError(''); setCsv(''); setConfirmed(false); setNotice('');
    }}><option value="mappings">Repository to project</option><option value="values">Monthly business value</option><option value="pricing">Effective credit price</option><option value="invoices">Finance-approved monthly invoices</option></select></label>
    <p className="muted">Control revision {controls?.revision ?? 'unavailable'} · maximum 500 rows per collection</p>
    <DataTable title={draft ? kind === 'invoices' ? 'Approval additions preview (history retained)' : 'Pending replacement preview' : 'Saved controls'} rows={current.map((r) =>
      Object.fromEntries(Object.entries(r).map(([k, v]) => [k, display(v)])))} />
    {isAdmin && controls && <>
      <div className="edit-list">{current.map((row, index) => <div key={row.id ?? index}>
        <span>{'repo' in row ? row.repo : 'project_id' in row ? `${row.project_id} / ${row.period}` : 'enterprise' in row ? `${row.enterprise} / ${row.period}` : row.valid_from}</span>
        <button disabled={saving || kind === 'invoices'} onClick={() => {
          setFields(Object.fromEntries(Object.entries(row).filter(([k]) => k !== 'id').map(([k, v]) => [k, v == null ? '' : String(v)])));
          setEditId(row.id ?? `draft-${index}`);
          setDraftRevision((revision) => revision ?? controls.revision);
        }}>Edit</button>
        <button disabled={saving || kind === 'invoices'} onClick={() => safely(() => stage(current.filter((_, i) => i !== index)))}>Remove</button>
      </div>)}</div>
      <form className="control-form" onSubmit={(e) => { e.preventDefault(); safely(() => {
        const row = { ...fields, ...(editId && !editId.startsWith('draft-') ? { id: editId } : {}) };
        const existingIndex = editId?.startsWith('draft-') ? Number(editId.slice(6)) : current.findIndex((r) => r.id === editId && editId !== undefined);
        const next: unknown[] = [...current];
        if (existingIndex !== undefined && existingIndex >= 0) next[existingIndex] = row;
        else next.push(row);
        stage(validateControls(kind, next)); setFields({}); setEditId(undefined);
      }); }}>
        {csvColumns[kind].map((key) => <label key={key}>{key}
          {key === 'status' ? <select required value={fields[key] ?? ''} onChange={(e) => setFields({ ...fields, [key]: e.target.value })}>
            <option value="">Choose status</option>{(kind === 'pricing' ? ['measured'] : ['estimated', 'measured', 'booked']).map((s) => <option key={s}>{s}</option>)}
          </select> : <input required={key !== 'valid_to'} type={key === 'period' ? 'month' : key.startsWith('valid_') ? 'date' : 'text'}
            value={fields[key] ?? ''} onChange={(e) => setFields({ ...fields, [key]: e.target.value })} />}
        </label>)}
        <button disabled={saving}>{editId ? 'Stage edit' : 'Stage new row'}</button>
      </form>
      <label className="csv-input">CSV {kind === 'invoices' ? 'approval additions' : 'replacement'}<input type="file" accept=".csv,text/csv" disabled={saving} onChange={(e) => {
        const file = e.target.files?.[0]; if (!file) return;
        if (file.size > 512000) { setError('CSV exceeds 512 KB limit'); return; }
        void file.text().then(setCsv).catch(() => setError('Could not read CSV file'));
      }} /><textarea value={csv} onChange={(e) => setCsv(e.target.value)} placeholder={csvColumns[kind].join(',')} rows={4} /></label>
      <button disabled={!csv || saving} onClick={() => safely(() => {
        const parsed = parseControlCsv(kind, csv);
        stage(validateControls(kind, kind === 'invoices' ? [...current, ...parsed] : parsed));
      })}>Validate and preview {kind === 'invoices' ? 'additions' : 'replacement'}</button>
      {draft && <div className="commit-box">
        <label><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
          I reviewed all {draft.length} {kind === 'invoices' ? 'approval ledger rows and finance authorization' : 'replacement rows and effective dates'}.</label>
        <button className="primary" disabled={!confirmed || saving} onClick={() => void commit()}>{saving ? 'Saving…' : 'Commit replacement'}</button>
        <button disabled={saving} onClick={() => { setDraft(null); setDraftRevision(null); setFields({}); setEditId(undefined); setConfirmed(false); }}>Discard draft</button>
      </div>}
    </>}
    {error && <p role="alert" className="error">{error}</p>}{notice && <p role="status" className="notice">{notice}</p>}
  </section>;
}

export default function App(props: AppProps) {
  const [tab, setTab] = useState<Tab>('Overview');
  const [enterprise, setEnterprise] = useState(props.enterprise);
  const [since, setSince] = useState(props.since);
  const [until, setUntil] = useState(props.until);
  const [dark, setDark] = useState(false);
  const [costStatus, setCostStatus] = useState<Status>('measured');
  const [valueStatus, setValueStatus] = useState<Status>('estimated');
  const [costVersion, setCostVersion] = useState('current');
  const data = props.data;
  const summary = data ? scopeSummary(data) : {};
  const costs = data ? attribution(data, props.since, props.until, costStatus, valueStatus, costVersion) : null;
  const versions = data ? bookedVersions(data, props.since, props.until) : [];
  let detailRows: DisplayRow[] = [];
  if (data) {
    if (tab === 'Teams') detailRows = teamSummary(data);
    if (tab === 'Languages') detailRows = breakdown(data, 'totals_by_language_feature', 'language');
    if (tab === 'Editors') detailRows = breakdown(data, 'totals_by_ide', 'ide');
    if (tab === 'Models') detailRows = breakdown(data, 'totals_by_model_feature', 'model');
    if (tab === 'Copilot Chat') detailRows = breakdown(data, 'totals_by_model_feature', 'feature',
      (r) => typeof r.feature === 'string' && r.feature.includes('chat'));
    if (tab === 'Agent Activity') detailRows = breakdown(data, 'totals_by_model_feature', 'feature',
      (r) => typeof r.feature === 'string' && r.feature.includes('agent'));
    if (tab === 'Users') detailRows = userSummary(data);
    if (tab === 'Pull Requests') detailRows = data.rows.usage_scope_day.map((r) => {
      const pr = parsePayload(r).pull_requests;
      return { Date: r.date, ...(pr && typeof pr === 'object' && !Array.isArray(pr)
        ? Object.fromEntries(Object.entries(pr).map(([k, v]) => [k, display(v)])) : { Report: 'Unavailable' }) };
    });
    if (tab === 'Billing') detailRows = data.rows.billing_credit_day.map((r) => ({
      Date: r.date, ...Object.fromEntries(Object.entries(parsePayload(r)).map(([k, v]) => [k, display(v)])),
    }));
    if (tab === 'Diagnostics') detailRows = data.publications.map((r) => ({ Date: r.date, Batch: r.batch_id,
      ...Object.fromEntries(Object.entries(parsePayload(r)).filter(([k]) => k !== 'source_manifests').map(([k, v]) => [k, display(v)])) }));
  }
  return <div className={`app ${dark ? 'dark' : ''}`}>
    <aside><div className="brand"><div className="brand-mark">C</div><div>Copilot Metrics<small>MICROSOFT FABRIC</small></div></div>
      <p className="nav-label">WORKSPACE ANALYTICS</p><nav aria-label="Dashboards">{tabs.map((name) =>
        <button className={tab === name ? 'active' : ''} key={name} onClick={() => setTab(name)}>{name}</button>)}</nav>
      <div className="sidebar-bottom"><span className="pill">Metadata only</span><p>No prompts. No code content.</p>
        <a href="https://github.com/github-copilot-resources/copilot-metrics-viewer">Based on GitHub Copilot Metrics Viewer · MIT</a></div>
    </aside>
    <main>
      <header><div><p className="eyebrow">{props.demo ? 'SYNTHETIC OFFLINE PREVIEW' : 'ENTERPRISE INTELLIGENCE'}</p><h1>{tab}</h1>
        <p className="subtitle">Usage, AI credits and transparent business value</p></div><div className="header-actions">
        <button aria-pressed={dark} onClick={() => setDark(!dark)}>{dark ? 'Light' : 'Dark'} theme</button>
        <button onClick={props.onSignOut}>{props.demo ? 'Synthetic mode' : 'Sign out'}</button></div></header>
      {props.demo && <div className="notice">All displayed records are synthetic. This preview has no Fabric backend and cannot save controls.</div>}
      <form className="filters" onSubmit={(e) => { e.preventDefault(); props.onLoad(enterprise, since, until); }}>
        <label>Enterprise<input value={enterprise} onChange={(e) => setEnterprise(e.target.value)} required /></label>
        <label>From (UTC)<input type="date" value={since} onChange={(e) => setSince(e.target.value)} required /></label>
        <label>Through (UTC)<input type="date" value={until} onChange={(e) => setUntil(e.target.value)} required /></label>
        <button className="primary" disabled={props.loading}>{props.loading ? 'Loading…' : 'Apply range'}</button>
      </form>
      {props.error && <div className="error" role="alert">{props.error}</div>}
      {props.loading && <p role="status">Loading complete published batches…</p>}
      {!data && !props.loading && <section className="panel empty">Choose a published enterprise and date range. No synthetic data substitutes for a failed live query.</section>}
      {data && <>
        <div className="quality-strip"><span className="dot" />{data.publications.length} published UTC days
          <span>Last loaded range: {props.since} to {props.until}</span>
          <span className="pill">Enterprise source, not organization sums</span></div>
        {tab === 'Overview' && <>
          <div className="kpi-grid">{Object.entries(summary).map(([label, value]) => <section className="kpi" key={label}>
            <span>{label}</span><strong>{value}</strong><small>Reported metadata</small></section>)}</div><Trend data={data} />
          <div className="notice">Active-user snapshots are not additive. Seat utilization and My Usage are unavailable under the approved permissions and identity scope.</div>
        </>}
        {tab === 'Attribution' && costs && <>
          <div className="filters">
            <label>Cost basis<select value={costStatus} onChange={(e) => {
              const status = e.target.value as Status; setCostStatus(status); setCostVersion(status === 'booked' ? '' : 'current');
            }}>{['measured', 'estimated', 'booked'].map((status) => <option key={status}>{status}</option>)}</select></label>
            <label>Cost version<select value={costVersion} onChange={(e) => setCostVersion(e.target.value)}>
              {costStatus !== 'booked' ? <option value="current">Current complete daily publications</option> :
                <><option value="">Choose a frozen invoice version</option>{versions.map((v) => <option value={v.version} key={v.version}>{v.label}</option>)}</>}
            </select></label>
            <label>Value scenario<select value={valueStatus} onChange={(e) => setValueStatus(e.target.value as Status)}>
              {['estimated', 'measured', 'booked'].map((status) => <option key={status}>{status}</option>)}
            </select></label>
          </div>
          {!costs.available && <p className="notice">No compatible cost version. Booked versions require exactly their complete UTC calendar month; unsupported estimated attribution is not zero.</p>}
          <div className="notice"><strong>Attribution signal unavailable.</strong> Approved GitHub reports do not link user/day activity to repositories.
            Mappings alone do not allocate costs. Unassigned credits are never dropped.</div>
          <div className="kpi-grid">{[
            [costStatus === 'booked' ? 'Booked invoice-adjusted cost (USD)' : 'Configured AI cost (USD)', costs.usd], ['Project credit coverage', costs.coverage === null ? 'N/A' : `${costs.coverage}%`],
            ['Unassigned credits', costs.unassigned], ['Unassigned cost (USD)', costs.unassignedUsd],
          ].map(([label, value]) => <section className="kpi" key={label}><span>{label}</span><strong>{value}</strong><small>{costStatus} cost / {valueStatus} value · never additive versions</small></section>)}</div>
          <DataTable title="Project attribution and monthly value" rows={costs.projects} />
          <p className="muted">Net value uses only the selected compatible period, cost version and value scenario, never their sum.
            Configured gross valuation is not the invoice total. Missing project cost is not zero.</p>
          {costStatus === 'booked' && <DataTable title="Invoice comparison and frozen lineage" rows={versions.filter((v) => v.version === costVersion).map((v) =>
            Object.fromEntries(Object.entries(v.metadata).map(([key, value]) => [key, display(value)])))} />}
          <DataTable title="Cost lineage" rows={costs.selectedCosts.map((r) => ({ Date: r.date, User: r.user,
            Project: r.project_id, Model: r.model ?? 'Unknown', Credits: r.credits, USD: r.usd, Price: r.price,
            Version: r.accounting_version, Status: r.status, Reason: r.reason, Lineage: r.lineage }))} />
        </>}
        {tab === 'Controls' && <ControlEditor controls={props.controls} isAdmin={props.isAdmin} onSave={props.onSave} />}
        {!['Overview', 'Attribution', 'Controls'].includes(tab) && <>
          {tab === 'Teams' && <p className="notice">Historical activity-day membership only. Teams with fewer than five seated users may be omitted. Team totals overlap; do not sum them into enterprise totals.</p>}
          {tab === 'Agent Activity' && <p className="notice">Reported agent activity and LOC are not the AI share of all shipped code.</p>}
          {tab === 'Billing' && <p className="notice">Gross credits, API net amounts and configured attribution USD have different bases. Unknown-user residuals remain included.
            No global top-spender claim is made from incomplete user detail.</p>}
          <DataTable key={tab} title={`${tab} report`} rows={detailRows} />
        </>}
      </>}
      <footer>Metadata-only analytics · Daily availability approximately two UTC days behind · No browser GitHub credentials</footer>
    </main>
  </div>;
}
