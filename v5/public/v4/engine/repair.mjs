export function chain(label) {
  const path = []
  for (; label?.run; label = label.prev) path.push(label)
  return path.reverse()
}
// Select different prefix lengths before the last departure of a missed
// route. Keep the real incoming trip so restrictions still apply.
export function repairs(best, flags, last, active) {
  if (!best) return []
  const path = chain(best),
    out = []
  const open = flags.map((bit, i) => i).filter((i) => active.has(i) && last[i] > 0 && !(best.mask & flags[i]))
  open.sort((a, b) => last[a] - last[b] || a - b)
  for (const fraction of [0.75, 0.5, 0.25]) {
    for (const target of open) {
      const available = path.filter((x) => x.time < last[target])
      if (!available.length) continue
      const root = available[Math.floor(available.length * fraction)]
      if (out.some((x) => x.root === root)) continue
      out.push({ root, target })
      break
    }
  }
  return out
}
