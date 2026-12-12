import * as vscode from 'vscode';
import { GroupBy, Severity } from './types';
import { ScanOptions } from './runner';

export interface TrustablConfig {
  path: string;
  version: string;
  scanOnSave: boolean;
  scanOnOpen: boolean;
  detectors: string;
  strict: boolean;
  minSeverity: Severity;
  groupBy: GroupBy;
  timeoutMs: number;
  rulesRepo: string;
  rulesRef: string;
  vulnScan: boolean;
}

export function readConfig(): TrustablConfig {
  const c = vscode.workspace.getConfiguration('trustabl');
  return {
    path: c.get<string>('path', ''),
    version: c.get<string>('version', 'latest'),
    scanOnSave: c.get<boolean>('scanOnSave', true),
    scanOnOpen: c.get<boolean>('scanOnOpen', true),
    detectors: c.get<string>('detectors', ''),
    strict: c.get<boolean>('strict', false),
    minSeverity: c.get<Severity>('minSeverity', 'info'),
    groupBy: c.get<GroupBy>('groupBy', 'severity'),
    timeoutMs: c.get<number>('scanTimeoutSeconds', 120) * 1000,
    rulesRepo: c.get<string>('rulesRepo', ''),
    rulesRef: c.get<string>('rulesRef', ''),
    vulnScan: c.get<boolean>('vulnScan', false),
  };
}

// vulnScan defaults to the configured setting; the dedicated "Scan with
// Vulnerabilities" command passes true to force it for a single run.
export function toScanOptions(c: TrustablConfig, cachedRules: boolean, vulnScan: boolean = c.vulnScan): ScanOptions {
  return {
    cachedRules,
    timeoutMs: c.timeoutMs,
    detectors: c.detectors || undefined,
    strict: c.strict,
    rulesRepo: c.rulesRepo || undefined,
    rulesRef: c.rulesRef || undefined,
    vulnScan,
  };
}
