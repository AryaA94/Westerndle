/** Shown only when the player came from Arcadia: tells them their daily result is counted there, and links back. */
export function ArcadiaBanner({ url }: { url: string }) {
  return (
    <div className="bg-black/80 text-white" role="note">
      <div className="mx-auto flex max-w-2xl items-center justify-between gap-3 px-4 py-2 text-sm">
        <span>Playing from Arcadia. Finish the daily game and your score is added to its leaderboard.</span>
        <a href={url} className="shrink-0 font-semibold underline underline-offset-2">Back to Arcadia</a>
      </div>
    </div>
  );
}
