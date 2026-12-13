// Coming from the Arcadia game hub: its address carries ?arcadia=<token>. The token says who is playing; keep it,
// tidy the address bar, and send it with every request so the server can report a finished daily game to Arcadia.
const KEY = "westerndle:arcadia";

function readStored(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

/** Pull ?arcadia= out of the address and remember it (the newest token wins: it names the player who just pressed Play). */
export function captureArcadiaToken(loc: Location = window.location, hist: History = window.history): string | null {
  const params = new URLSearchParams(loc.search);
  const fresh = params.get("arcadia");
  if (fresh !== null) {
    params.delete("arcadia");
    const rest = params.toString();
    hist.replaceState(null, "", loc.pathname + (rest ? `?${rest}` : "") + loc.hash);
    if (fresh.length > 0 && fresh.length <= 600) {
      try {
        localStorage.setItem(KEY, fresh);
      } catch {
        /* storage blocked: the token lives only in memory for this visit */
      }
      memory = fresh;
    }
  }
  return arcadiaToken();
}

let memory: string | null = null;

export function arcadiaToken(): string | null {
  return memory ?? readStored();
}

export function forgetArcadiaToken() {
  memory = null;
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}
