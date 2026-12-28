/** Local phase markers only. Blocked storage must never prevent a launch. */
export function markLaunch(phase: string) {
  try {
    localStorage.setItem('suits.boot', phase);
  } catch {
    /* storage unavailable */
  }
}

export function previousLaunch() {
  try {
    return localStorage.getItem('suits.boot.previous');
  } catch {
    return null;
  }
}
