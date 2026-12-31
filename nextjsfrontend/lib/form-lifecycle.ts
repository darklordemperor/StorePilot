// React's busy state renders feedback. This guard also covers two events in one render.
export function createSubmissionGate() {
  let pending = false;
  return {
    enter() {
      if (pending) return false;
      pending = true;
      return true;
    },
    release() {
      pending = false;
    },
  };
}

// Several scans may share one cart. Replacing it invalidates every outstanding scan.
export function createDraftScope() {
  let generation = 0;
  return {
    capture() {
      const version = generation;
      return () => version === generation;
    },
    reset() {
      generation++;
    },
  };
}
