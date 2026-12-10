import { avatarInitial, avatarTone } from "./avatarLetters";
import { cx } from "./ui";

/** Round letter avatar (users have no picture; never the old placeholder image). Decorative: the name is next to it. */
export function Avatar({
  user,
  size = 32,
  className,
}: {
  user: { id?: string | number | null; name?: string | null; username?: string | null; email?: string | null } | null | undefined;
  size?: 32 | 40;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      data-testid="avatar"
      className={cx(
        "inline-flex shrink-0 items-center justify-center rounded-full font-bold leading-none select-none",
        size === 40 ? "h-10 w-10 text-base" : "h-8 w-8 text-sm",
        avatarTone(user?.id ?? user?.username ?? user?.email),
        className,
      )}
    >
      {avatarInitial(user)}
    </span>
  );
}
