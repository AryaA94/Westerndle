import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import type { User } from "./types";

/** Who is signed in. clientId is null when the server has no Google sign-in set up, and the UI then hides it. */
export function useAccount() {
  const [clientId, setClientId] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [imported, setImported] = useState(true); // assume yes until the server says otherwise
  const [isAdmin, setIsAdmin] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    Promise.all([api.authConfig(), api.me()])
      .then(([c, m]) => {
        setClientId(c.googleClientId);
        setUser(m.user);
        setImported(m.imported);
        setIsAdmin(!!m.isAdmin);
      })
      .catch(() => {})
      .finally(() => setReady(true));
  }, []);

  const signIn = useCallback(async (credential: string) => {
    const r = await api.signIn(credential);
    setUser(r.user);
    setImported(r.imported);
    setIsAdmin(!!r.isAdmin);
  }, []);

  const signOut = useCallback(async () => {
    await api.signOut().catch(() => {});
    setUser(null);
    setIsAdmin(false);
  }, []);

  return { clientId, isAdmin, user, imported, setImported, ready, signIn, signOut };
}
