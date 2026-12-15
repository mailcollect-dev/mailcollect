// 10k-message perf fixture set (ARCHITECTURE §5 budget: list/search p95
// < 150ms with 10k stored). LAZY: generator yields contract-validated
// MessageSummary objects one at a time — nothing materializes unless
// consumed. Used by the api runner only with --perf.
import { MessageSummary } from '@mailcollect/shared'
import { rng, pick, at, CLOCK_MS } from './seed.mjs'

const SENDERS = ['noreply@app.test', 'billing@app.test', 'ci@app.test', 'alerts@app.test', 'digest@app.test']

/**
 * @param {number} count messages to generate (default 10000)
 * @yields {MessageSummary} zod-validated summary, ids fx_perf_00001..
 */
export function* perfMessages(count = 10000) {
  const rand = rng(42 + count)
  for (let i = 0; i < count; i++) {
    const sender = SENDERS[i % SENDERS.length]
    const summary = {
      id: `fx_perf_${String(i + 1).padStart(5, '0')}`,
      receivedAt: at(i * 7), // 7s apart, deterministic descending
      from: `"Perf ${i % 97}" <${sender}>`,
      to: [`box${i % 5}@mailcollect.test`],
      subject: `Perf capture #${i} — ${sender.split('@')[0]} payload`,
      snippet: `Deterministic perf body ${i}.`,
      hasAttachments: i % 11 === 0,
      size: 500 + pick(rand, 4500),
      read: i % 3 !== 0,
      starred: i % 37 === 0,
      folderIds: i % 13 === 0 ? ['fx_folder_archive'] : [],
    }
    yield MessageSummary.parse(summary)
  }
}

/** Convenience: newest timestamp of a perf set (for clock sanity). */
export function perfNewestAt(count = 10000) {
  return new Date(CLOCK_MS).toISOString()
}
