import type { Answer, BuildingName, Clue, DailyMeta, DailyMode, Feedback, GlobalStats, Mode, Yesterday } from "./types";

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  if (!res.ok) {
    const detail = await res.json().catch(() => ({}));
    throw new Error(detail.detail ?? `Request failed (${res.status})`);
  }
  return res.json() as Promise<T>;
}

const post = <T>(path: string, body?: unknown) =>
  call<T>(path, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) });

export interface GameRef {
  mode: Mode;
  puzzle?: number;
  token?: string;
}

export const api = {
  buildings: () => call<BuildingName[]>("/buildings"),
  daily: () => call<DailyMeta>("/daily"),
  newStreakRound: (exclude: string[]) =>
    post<{ token: string; maxGuesses: number; hintAfter: number | null }>("/practice", { mode: "streak", exclude }),
  yesterday: () => call<Yesterday | null>("/yesterday"),
  guess: (ref: GameRef, buildingId: string) => post<Feedback>("/guess", { ...ref, buildingId }),
  clues: (ref: GameRef, guesses: number) => post<Clue[]>("/clues", { ...ref, guesses }),
  hint: (ref: GameRef, guesses: number) => post<{ firstLetter: string }>("/hint", { ...ref, guesses }),
  reveal: (ref: GameRef, guesses: number) => post<Answer>("/reveal", { ...ref, guesses }),
  recordResult: (mode: DailyMode, puzzle: number, won: boolean, guesses: number) =>
    post<{ ok: boolean }>("/results", { mode, puzzle, won, guesses }),
  stats: (puzzle: number, mode: DailyMode = "daily") => call<GlobalStats>(`/stats/${puzzle}?mode=${mode}`),
  /** Photo-mode picture for a zoom level (0 = tightest). Plain URL so the browser can cache it. */
  // ?of= changes when the number of zoom levels does, so browsers don't reuse an old cached crop.
  photoUrl: (puzzle: number, level: number, levels: number) => `/api/photo/${puzzle}/${level}?of=${levels}`,
};
