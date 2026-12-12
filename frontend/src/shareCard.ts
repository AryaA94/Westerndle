import type { Match, StreakRun, Feedback } from "./types";

const W = 1080;
const H = 1350;
const FONT = '"Bricolage Grotesque Variable", "Segoe UI", system-ui, sans-serif';
const SQUARE: Record<Match, string> = { correct: "#ffffff", close: "#d9a520", wrong: "rgba(255,255,255,0.24)", unknown: "rgba(255,255,255,0.08)" };

export interface CardInput {
  title: string; // e.g. "Daily #101", "Photo #101", "Endless"
  headline: string; // e.g. "4/7", "X/7", "🔥 5"
  sub: string; // e.g. "Solved it!", "Out of guesses", "in a row"
  rows: Match[][]; // one row of 4 results per guess
  maxRows: number;
  url: string;
}

/** Everything the card shows for a finished daily or photo game. Never includes the answer. */
export function dailyCard(opts: { mode: "daily" | "photo"; puzzle: number; guesses: Feedback[]; won: boolean; maxGuesses: number; url: string }): CardInput {
  const { mode, puzzle, guesses, won, maxGuesses, url } = opts;
  return {
    title: `${mode === "photo" ? "Photo" : "Daily"} #${puzzle}`,
    headline: won ? `${guesses.length}/${maxGuesses}` : `X/${maxGuesses}`,
    sub: won ? (guesses.length <= 2 ? "Wow. Nailed it!" : "Solved it!") : "Out of guesses",
    rows: guesses.map((g) => [g.zone.match, g.category.match, g.yearBuilt.match, g.size.match]),
    maxRows: maxGuesses,
    url,
  };
}

export function streakCard(run: StreakRun, url: string): CardInput {
  return { title: "Endless", headline: String(run.current), sub: run.current === 1 ? "building in a row" : "buildings in a row", rows: [], maxRows: 0, url };
}

function roundRect(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

/** Draw the result card to a PNG. */
export async function renderCard(card: CardInput): Promise<Blob> {
  // Make sure the heading font is loaded before drawing, or the canvas falls back to a plain one.
  try {
    await document.fonts.load(`800 64px ${FONT}`);
  } catch {
    /* fall back to system font */
  }
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const c = canvas.getContext("2d")!;

  const bg = c.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, "#6a35ad");
  bg.addColorStop(0.55, "#4f2683");
  bg.addColorStop(1, "#2f1650");
  c.fillStyle = bg;
  c.fillRect(0, 0, W, H);

  // Logo: WESTERN in white tiles, DLE in gold.
  const word = "WESTERNDLE";
  const tw = 78, th = 96, gap = 8;
  let x = (W - (word.length * tw + (word.length - 1) * gap)) / 2;
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.font = `800 56px ${FONT}`;
  for (let i = 0; i < word.length; i++) {
    c.fillStyle = i < 7 ? "#ffffff" : "#d9a520";
    roundRect(c, x, 90, tw, th, 14);
    c.fill();
    c.fillStyle = i < 7 ? "#4f2683" : "#2f1650";
    c.fillText(word[i], x + tw / 2, 90 + th / 2 + 3);
    x += tw + gap;
  }

  c.fillStyle = "#e3d8f2";
  c.font = `700 44px ${FONT}`;
  c.fillText(card.title.toUpperCase(), W / 2, 270);

  c.fillStyle = "#ffffff";
  c.font = `800 190px ${FONT}`;
  c.fillText(card.headline, W / 2, 440);
  c.fillStyle = "#e3d8f2";
  c.font = `600 48px ${FONT}`;
  c.fillText(card.sub, W / 2, 570);

  if (card.maxRows > 0) {
    // One row per allowed guess; rows not used stay as faint outlines.
    const cell = 62, g = 12, cols = 4;
    const gridW = cols * cell + (cols - 1) * g;
    const gx = (W - gridW) / 2;
    const gy = 640;
    for (let r = 0; r < card.maxRows; r++) {
      for (let k = 0; k < cols; k++) {
        const m = card.rows[r]?.[k];
        const cx = gx + k * (cell + g), cy = gy + r * (cell + g);
        roundRect(c, cx, cy, cell, cell, 12);
        if (m) {
          c.fillStyle = SQUARE[m];
          c.fill();
        } else {
          c.strokeStyle = "rgba(255,255,255,0.18)";
          c.lineWidth = 3;
          c.setLineDash([10, 10]);
          c.stroke();
          c.setLineDash([]);
        }
      }
    }
  } else {
    c.font = "300px serif";
    c.fillText("🔥", W / 2, 840);
  }

  c.fillStyle = "#ffffff";
  c.font = `700 40px ${FONT}`;
  c.fillText("Can you beat me?", W / 2, H - 150);
  c.fillStyle = "#c9b6e6";
  c.font = `600 36px ${FONT}`;
  c.fillText(card.url.replace(/^https?:\/\//, ""), W / 2, H - 90);

  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("no image"))), "image/png"));
}

/** What this browser can do with an image, so the buttons can say the right thing. */
export function shareAbilities(blob?: Blob) {
  const file = blob ? new File([blob], "westerndle.png", { type: "image/png" }) : undefined;
  return {
    nativeFile: !!file && typeof navigator.canShare === "function" && navigator.canShare({ files: [file] }),
    copyImage: typeof ClipboardItem !== "undefined" && !!navigator.clipboard?.write,
  };
}

export async function shareImage(blob: Blob, text: string): Promise<"shared" | "cancelled"> {
  const file = new File([blob], "westerndle.png", { type: "image/png" });
  try {
    await navigator.share({ files: [file], text });
    return "shared";
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") return "cancelled";
    throw e;
  }
}

export async function copyImage(blob: Blob) {
  await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
}

export function downloadImage(blob: Blob, name = "westerndle.png") {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
