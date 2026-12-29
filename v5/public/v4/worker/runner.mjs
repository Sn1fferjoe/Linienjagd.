import { solve } from '../engine/scan.mjs'
import { ingest } from '../../v3/gtfs.mjs'
// One active request per worker. The host discards mismatched job IDs too.
export function runner(send, loadZip) {
  let current, network, archive
  return async (msg) => {
    if (msg.type === 'cancel') {
      if (current?.id === msg.jobId) current.controller.abort()
      return
    }
    current?.controller.abort()
    const job = (current = { id: msg.jobId, controller: new AbortController() })
    const { signal } = job.controller
    const emit = (type, data = {}) => {
      if (job === current) send({ type, jobId: job.id, ...data })
    }
    try {
      if (msg.type === 'load') {
        network = null
        archive = null
        if (!msg.bytes || msg.bytes.byteLength > 160e6) throw Error('Invalid archive size')
        const start = performance.now(),
          zip = await loadZip(msg.bytes),
          open = performance.now()
        const n = await ingest(zip, msg.date)
        if (signal.aborted) return emit('cancelled')
        network = n
        archive = zip
        return emit('ready', { meta: n.meta, openMs: open - start, importMs: performance.now() - open })
      }
      if (msg.type !== 'run' || !network) throw Error('Load a schedule first')
      let candidateId = 0
      const run = await solve(network, msg.options, {
        ...msg.settings,
        signal,
        onCandidate: (itinerary) => emit('candidate', { candidateId: ++candidateId, itinerary }),
        onProgress: (progress) => emit('progress', { progress }),
      })
      if (signal.aborted) return emit('cancelled', { candidateId })
      emit('done', { candidateId, stats: run.stats, status: run.status })
      if (msg.shapes && run.candidates.length) {
        const { geometry } = await import('./shapes.mjs')
        const paths = await geometry(archive, run.candidates[0], signal)
        if (!signal.aborted) emit('geometry', { candidateId, paths })
      }
    } catch (e) {
      if (signal.aborted) return emit('cancelled')
      emit('error', { message: e.message, code: e.code ?? 'INPUT', section: e.section })
    }
  }
}
