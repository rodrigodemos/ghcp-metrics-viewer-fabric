import { authenticated, entity, text } from '@microsoft/rayfin-core';
import { Source, type ConnectorConfig } from '@microsoft/rayfin-connectors';
import type { GraphQLBackedConnector } from '@microsoft/rayfin-connector-fabric-graphql';

@entity('ControlRevision')
@authenticated('read')
export class ControlRevision extends Source({ schema: 'dbo', table: 'app_control_revision', primaryKey: [] }) {
  @text({ max: 20 }) revision!: string;
}

@entity('ControlSnapshot')
@authenticated('read')
export class ControlSnapshot extends Source({ schema: 'dbo', table: 'app_control_snapshot', primaryKey: [] }) {
  @text({ max: 20 }) revision!: string;
  @text({ max: 2097152 }) payload!: string;
}

export const controlConnectorConfig = {
  connector: 'fabric-sqldatabase',
  operations: ['read'],
  entities: { ControlRevision: ['revision'], ControlSnapshot: ['revision', 'payload'] },
} as const satisfies ConnectorConfig;

export type ControlSchema = GraphQLBackedConnector<{
  ControlRevision: typeof ControlRevision; ControlSnapshot: typeof ControlSnapshot;
}, typeof controlConnectorConfig>;
