// Each mounted data source owns one sequence. A late response from an older
// request must never replace a newer quote, study, or error after navigation.
export function readSequence() {
  let current = 0
  return {
    begin() {
      const version = ++current
      return () => version === current
    },
    invalidate() {
      current++
    },
  }
}
