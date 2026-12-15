import { authenticated, entity, text } from '@microsoft/rayfin-core';
import { Source, type ConnectorConfig } from '@microsoft/rayfin-connectors';
import type { GraphQLBackedConnector } from '@microsoft/rayfin-connector-fabric-graphql';

// These are keyless, read-only authored contracts, not discovered metadata.
// The deployment preflight compares them with actual connector discovery.
class EnvelopeFields {
  @text({ max: 10 }) date!: string;
  @text({ max: 200 }) enterprise!: string;
  @text({ max: 64 }) batch_id!: string;
  @text({ max: 200 }) row_key!: string;
  @text({ max: 1048576 }) payload!: string;
}

@entity('ScopeUsage')
@authenticated('read')
export class ScopeUsage extends Source({ schema: 'silver', table: 'usage_scope_day', primaryKey: [] }) {
  @text({ max: 10 }) date!: string;
  @text({ max: 200 }) enterprise!: string;
  @text({ max: 64 }) batch_id!: string;
  @text({ max: 200 }) row_key!: string;
  @text({ max: 1048576 }) payload!: string;
}

@entity('UserUsage')
@authenticated('read')
export class UserUsage extends Source({ schema: 'silver', table: 'usage_user_day', primaryKey: [] }) implements EnvelopeFields {
  @text({ max: 10 }) date!: string;
  @text({ max: 200 }) enterprise!: string;
  @text({ max: 64 }) batch_id!: string;
  @text({ max: 200 }) row_key!: string;
  @text({ max: 1048576 }) payload!: string;
}

@entity('Breakdown')
@authenticated('read')
export class Breakdown extends Source({ schema: 'silver', table: 'usage_breakdown_day', primaryKey: [] }) implements EnvelopeFields {
  @text({ max: 10 }) date!: string;
  @text({ max: 200 }) enterprise!: string;
  @text({ max: 64 }) batch_id!: string;
  @text({ max: 200 }) row_key!: string;
  @text({ max: 1048576 }) payload!: string;
}

@entity('RepositoryUsage')
@authenticated('read')
export class RepositoryUsage extends Source({ schema: 'silver', table: 'usage_repo_day', primaryKey: [] }) implements EnvelopeFields {
  @text({ max: 10 }) date!: string;
  @text({ max: 200 }) enterprise!: string;
  @text({ max: 64 }) batch_id!: string;
  @text({ max: 200 }) row_key!: string;
  @text({ max: 1048576 }) payload!: string;
}

@entity('TeamMembership')
@authenticated('read')
export class TeamMembership extends Source({ schema: 'silver', table: 'team_membership_day', primaryKey: [] }) implements EnvelopeFields {
  @text({ max: 10 }) date!: string;
  @text({ max: 200 }) enterprise!: string;
  @text({ max: 64 }) batch_id!: string;
  @text({ max: 200 }) row_key!: string;
  @text({ max: 1048576 }) payload!: string;
}

@entity('Billing')
@authenticated('read')
export class Billing extends Source({ schema: 'silver', table: 'billing_credit_day', primaryKey: [] }) implements EnvelopeFields {
  @text({ max: 10 }) date!: string;
  @text({ max: 200 }) enterprise!: string;
  @text({ max: 64 }) batch_id!: string;
  @text({ max: 200 }) row_key!: string;
  @text({ max: 1048576 }) payload!: string;
}

@entity('ProjectValue')
@authenticated('read')
export class ProjectValue extends Source({ schema: 'silver', table: 'value_fact', primaryKey: [] }) implements EnvelopeFields {
  @text({ max: 10 }) date!: string;
  @text({ max: 200 }) enterprise!: string;
  @text({ max: 64 }) batch_id!: string;
  @text({ max: 200 }) row_key!: string;
  @text({ max: 1048576 }) payload!: string;
}

@entity('Publication')
@authenticated('read')
export class Publication extends Source({ schema: 'ops', table: 'dataset_publication', primaryKey: [] }) implements EnvelopeFields {
  @text({ max: 10 }) date!: string;
  @text({ max: 200 }) enterprise!: string;
  @text({ max: 64 }) batch_id!: string;
  @text({ max: 200 }) row_key!: string;
  @text({ max: 1048576 }) payload!: string;
}

@entity('ProjectCost')
@authenticated('read')
export class ProjectCost extends Source({ schema: 'silver', table: 'ai_cost_fact', primaryKey: [] }) {
  @text({ max: 10 }) date!: string;
  @text({ max: 200 }) enterprise!: string;
  @text({ max: 64 }) batch_id!: string;
  @text({ max: 200 }) row_key!: string;
  @text({ max: 200 }) user!: string;
  @text({ max: 200, optional: true }) org?: string;
  @text({ max: 300, optional: true }) repo?: string;
  @text({ max: 120 }) project_id!: string;
  @text({ max: 200, optional: true }) model?: string;
  // The app-facing Delta contract keeps exact decimals as text on the JSON wire.
  @text({ max: 64 }) credits!: string;
  @text({ max: 160 }) usd!: string;
  @text({ max: 200 }) source!: string;
  @text({ max: 12 }) status!: string;
  @text({ max: 200 }) reason!: string;
  @text({ max: 40 }) accounting_version!: string;
  @text({ max: 7 }) period!: string;
  @text({ max: 160 }) price!: string;
  @text({ max: 4096 }) lineage!: string;
}

@entity('BookedCost')
@authenticated('read')
export class BookedCost extends Source({ schema: 'silver', table: 'ai_cost_booked', primaryKey: [] }) {
  @text({ max: 10 }) date!: string;
  @text({ max: 200 }) enterprise!: string;
  @text({ max: 64 }) batch_id!: string;
  @text({ max: 200 }) row_key!: string;
  @text({ max: 200 }) user!: string;
  @text({ max: 200, optional: true }) org?: string;
  @text({ max: 300, optional: true }) repo?: string;
  @text({ max: 120 }) project_id!: string;
  @text({ max: 200, optional: true }) model?: string;
  @text({ max: 64 }) credits!: string;
  @text({ max: 160 }) usd!: string;
  @text({ max: 200 }) source!: string;
  @text({ max: 12 }) status!: string;
  @text({ max: 200 }) reason!: string;
  @text({ max: 40 }) accounting_version!: string;
  @text({ max: 7 }) period!: string;
  @text({ max: 160 }) price!: string;
  @text({ max: 4096 }) lineage!: string;
}

@entity('AccountingPublication')
@authenticated('read')
export class AccountingPublication extends Source({ schema: 'ops', table: 'accounting_publication', primaryKey: [] }) {
  @text({ max: 10 }) date!: string;
  @text({ max: 200 }) enterprise!: string;
  @text({ max: 64 }) batch_id!: string;
  @text({ max: 200 }) row_key!: string;
  @text({ max: 1048576 }) payload!: string;
}

export const envelopeFields = ['date', 'enterprise', 'batch_id', 'row_key', 'payload'] as const;
export const costFields = ['date', 'enterprise', 'batch_id', 'row_key', 'user', 'org', 'repo', 'project_id',
  'model', 'credits', 'usd', 'source', 'status', 'reason', 'accounting_version', 'period', 'price', 'lineage'] as const;
export const connectorConfig = {
  connector: 'fabric-sqlanalytics',
  operations: ['read'],
  entities: {
    ScopeUsage: envelopeFields, UserUsage: envelopeFields, Breakdown: envelopeFields,
    RepositoryUsage: envelopeFields, TeamMembership: envelopeFields, Billing: envelopeFields,
    ProjectValue: envelopeFields, Publication: envelopeFields, ProjectCost: costFields,
    BookedCost: costFields, AccountingPublication: envelopeFields,
  },
} as const satisfies ConnectorConfig;

export type AnalyticsSchema = GraphQLBackedConnector<{
  ScopeUsage: typeof ScopeUsage; UserUsage: typeof UserUsage; Breakdown: typeof Breakdown;
  RepositoryUsage: typeof RepositoryUsage; TeamMembership: typeof TeamMembership;
  Billing: typeof Billing; ProjectValue: typeof ProjectValue; Publication: typeof Publication;
  ProjectCost: typeof ProjectCost;
  BookedCost: typeof BookedCost; AccountingPublication: typeof AccountingPublication;
}, typeof connectorConfig>;
