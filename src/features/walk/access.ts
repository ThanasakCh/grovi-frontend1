// Who may open the 3D walk: system admins and everyone who belongs to the Mae Kha canal project, whatever their role.
// The scene files themselves are public, so this decides what people see in the menu; it protects no data.
import { useEffect, useState } from "react";
import axios from "axios";
import { useAuth } from "../../contexts/AuthContext";
import { isSystemAdmin } from "../auth/SystemAdminRoute";

export interface Listed {
  template?: string | null;
  is_member?: boolean;
}
/** `list` is what GET /projects answers. Public projects are in it, too, for people who do not belong to them. */
export const inMaeKha = (list: unknown): boolean =>
  Array.isArray(list) && list.some((p: Listed | null) => p?.template === "mae_kha" && p.is_member === true);

const KEEP_MS = 5 * 60_000;
let known: { user: string; at: number; answer: Promise<boolean> } | null = null;
function ask(user: string): Promise<boolean> {
  if (known?.user === user && Date.now() - known.at < KEEP_MS) return known.answer;
  const mine = { user, at: Date.now(), answer: axios.get<unknown>("/projects").then((r) => inMaeKha(r.data)) };
  known = mine;
  // A failed request is asked again next time.
  mine.answer.catch(() => {
    if (known === mine) known = null;
  });
  return mine.answer;
}

export type WalkAccess = "yes" | "no" | "asking" | "failed";
export function useWalkAccess(): WalkAccess {
  const { user } = useAuth();
  const admin = isSystemAdmin(user);
  const id = user ? String(user.id) : null;
  const [answer, setAnswer] = useState<{ id: string; access: WalkAccess } | null>(null);
  useEffect(() => {
    if (admin || !id) return;
    let on = true;
    ask(id).then(
      (ok) => on && setAnswer({ id, access: ok ? "yes" : "no" }),
      () => on && setAnswer({ id, access: "failed" }),
    );
    return () => {
      on = false;
    };
  }, [admin, id]);
  if (admin) return "yes";
  if (!id) return "no";
  return answer?.id === id ? answer.access : "asking";
}
