import { digestOperation, digestPayload, type OperationScope } from '@arkprotocol/protocol';
import type { PrincipalKind, PrincipalRef } from '@arkprotocol/identity';
import { createExecutionAuthorizationIssuer, verifyExecutionAuthorizationRecord, type PersistedExecutionAuthorization } from '@arkprotocol/authorization/portable';
import { verifyExecutionAuthorization, type ExecutionAuthorizationClaims } from '@arkprotocol/protocol/execution-authorization';

// Compile against installed public declaration files, not framework source.
// No credentials, authority or executable operation is created.
export type ConsumerContract = {
  operation: OperationScope;
  requester: PrincipalRef;
  executorKind: PrincipalKind;
  claims: ExecutionAuthorizationClaims;
  persisted: PersistedExecutionAuthorization;
};
export const exportsUnderTest = {
  digestOperation, digestPayload, createExecutionAuthorizationIssuer,
  verifyExecutionAuthorizationRecord, verifyExecutionAuthorization
};
