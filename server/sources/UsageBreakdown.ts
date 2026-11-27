import type { AgentHostUsageRow, UsageTokenDetail } from './AgentHostStoreReader.js';
import type { UsageAgentBreakdown, UsageBreakdown, UsageTotals } from './SessionSource.js';

const NANO = 1_000_000_000;

function emptyTotals(): UsageTotals {
  return {
    input: { tokens: 0, aiCredits: 0 },
    cacheRead: { tokens: 0, aiCredits: 0 },
    cacheWrite: { tokens: 0, aiCredits: 0 },
    output: { tokens: 0, aiCredits: 0 },
    requestCount: 0,
    cacheNetSavingAiCredits: 0
  };
}

function addRow(totals: UsageTotals, details: UsageTokenDetail[]): void {
  const byType = new Map(details.map((detail) => [detail.tokenType, detail]));
  const unitPrice = (type: string) => {
    const detail = byType.get(type);
    return detail ? detail.costPerBatch / detail.batchSize / NANO : 0;
  };
  const buckets = [
    ['input', totals.input],
    ['cache_read', totals.cacheRead],
    ['cache_write', totals.cacheWrite],
    ['output', totals.output]
  ] as const;
  for (const [type, bucket] of buckets) {
    const detail = byType.get(type);
    if (!detail) continue;
    bucket.tokens += detail.tokenCount;
    bucket.aiCredits += detail.tokenCount * unitPrice(type);
  }
  const inputPrice = unitPrice('input');
  totals.cacheNetSavingAiCredits += (byType.get('cache_read')?.tokenCount ?? 0) * (inputPrice - unitPrice('cache_read'))
    - (byType.get('cache_write')?.tokenCount ?? 0) * (unitPrice('cache_write') - inputPrice);
  totals.requestCount += 1;
}

export function buildUsageBreakdown(usage: AgentHostUsageRow[], agentNames: Map<string, string>): UsageBreakdown | undefined {
  const totals = emptyTotals();
  const byAgent = new Map<string, UsageAgentBreakdown & { ids: Set<string> }>();
  for (const row of usage) {
    if (!row.tokenDetails) continue;
    addRow(totals, row.tokenDetails);
    const isMain = !row.agentId;
    const name = isMain ? 'Main agent' : agentNames.get(row.agentId!) ?? row.agentId!.slice(0, 8);
    const key = `${isMain ? 'main' : 'sub'}:${name}`;
    const agent = byAgent.get(key) ?? { name, isMain, instanceCount: 0, totals: emptyTotals(), ids: new Set<string>() };
    addRow(agent.totals, row.tokenDetails);
    if (row.agentId) agent.ids.add(row.agentId);
    byAgent.set(key, agent);
  }
  if (totals.requestCount === 0) return undefined;
  const agents = [...byAgent.values()]
    .map(({ ids, ...agent }) => ({ ...agent, instanceCount: ids.size || 1 }))
    .sort((left, right) => Number(right.isMain) - Number(left.isMain) || right.totals.requestCount - left.totals.requestCount);
  return { totals, agents, totalRequestCount: usage.length };
}
