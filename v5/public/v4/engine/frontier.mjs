export const rank = (a, b) => b.count - a.count || a.time - b.time || a.rides - b.rides || a.meters - b.meters

// Keep distinct sets of routes, rather than filling the beam with paths
// through the same interchange. The width cut is deliberately heuristic.
export function retain(list, v, width, strict, stats) {
  let at = 0
  for (let i = 0; i < list.length; i++) {
    const x = list[i]
    if (x.mask === v.mask && (!strict || (v.run === x.run && v.stop === x.stop && v.walkSec === x.walkSec))) {
      if (x.time <= v.time && x.rides <= v.rides && x.meters <= v.meters) {
        stats.duplicates++
        return false
      }
      if (rank(x, v) <= 0) {
        stats.pruned++
        return false
      }
      list.splice(i, 1)
      stats.pruned++
      break
    }
  }
  while (
    at < list.length &&
    (list[at].score > v.score || (list[at].score === v.score && rank(list[at], v) <= 0))
  )
    at++
  if (at >= width) {
    stats.pruned++
    return false
  }
  if (at === list.length) list.push(v)
  else list.splice(at, 0, v)
  if (list.length > width) {
    list.pop()
    stats.pruned++
  }
  return true
}
