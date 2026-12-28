import type { ReactElement, SVGProps } from "react";

/**
 * The in-app icon set from the brand kit (marca/files/icons): 24 grid, 2 px
 * round stroke, currentColor, no fill except dots. Size and color come from
 * the caller's classes (h-5 w-5 text-mk-sub). The run modes share their
 * names with MoveMode, so <Icon name={mode} /> draws a run's mode.
 */
const ICONS = {
  // Brand kit files/icons.
  back: <path d="M15 5l-7 7 7 7" />,
  bike: <><circle cx="6" cy="16" r="4" /><circle cx="18" cy="16" r="4" /><path d="M6 16l4-7h6l2 7M10 9l-1-3H7M16 9l-4 7h-6" /></>,
  boat: <path d="M3 17l2.5 4h13L21 17zM12 3v14M12 4l6 10h-6M12 7l-5 7h5" />,
  bus: <><rect x="4" y="3" width="16" height="15" rx="2" /><path d="M4 11h16M7 21v-3M17 21v-3" /><circle cx="8" cy="14.5" r=".8" /><circle cx="16" cy="14.5" r=".8" /></>,
  car: <><path d="M3 16v-4l2.5-5h13L21 12v4z" /><circle cx="7.5" cy="17" r="2" /><circle cx="16.5" cy="17" r="2" /><path d="M5 12h14" /></>,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  community: <><circle cx="9" cy="8" r="3.5" /><circle cx="17" cy="9" r="2.5" /><path d="M2.5 20c.8-3.5 3.3-5.5 6.5-5.5s5.7 2 6.5 5.5M15.5 14.6c2.8 0 4.9 1.8 5.5 5.4" /></>,
  cup: <><path d="M7 4h10v5a5 5 0 0 1-10 0z" /><path d="M7 6H4v1a3 3 0 0 0 3 3M17 6h3v1a3 3 0 0 1-3 3M12 14v4M8 20h8" /></>,
  fire: <path d="M12 21c-4 0-7-2.7-7-6.5 0-3 2-5 3.5-6.5 0 2 1 3 2 3.5C10.5 8 12 5 15 3c-.5 3 1.5 5 2.8 7 .8 1.3 1.2 2.7 1.2 4.3 0 3.8-3 6.7-7 6.7z" />,
  flag: <path d="M6 21V4M6 4l12 4-12 5" />,
  foot: <><circle cx="13" cy="4" r="2" /><path d="M10 21l2-6-2-3 1-4 3 3h3M8 11l3-3M12 15l3 2 1 4" /></>,
  globe: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.5 2.5 3.5 5.5 3.5 9s-1 6.5-3.5 9c-2.5-2.5-3.5-5.5-3.5-9s1-6.5 3.5-9z" /></>,
  help: <><circle cx="12" cy="12" r="9" /><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6" /><circle cx="12" cy="17" r=".6" fill="currentColor" /></>,
  horse: <path d="M7 21v-5l-2-4 3-6 4-2 1 3 5 2-1 3-3-1v10M7 16h6" />,
  locate: <><circle cx="12" cy="12" r="6" /><circle cx="12" cy="12" r="1.6" fill="currentColor" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3" /></>,
  me: <><circle cx="12" cy="8" r="4" /><path d="M4 21c1-4 4-6 8-6s7 2 8 6" /></>,
  moto: <><circle cx="5.5" cy="16" r="3.5" /><circle cx="18.5" cy="16" r="3.5" /><path d="M5.5 16h6l3-5h4M14 6h3l1.5 5M8 11h5" /></>,
  plane: <path d="M21 4l-7.5 7.5M21 4l-6 17-3.5-7.5L4 10z" />,
  play: <polygon points="12.0,3.0 19.8,7.5 19.8,16.5 12.0,21.0 4.2,16.5 4.2,7.5" />,
  share: <path d="M12 15V3M7 8l5-5 5 5M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" />,
  shield: <path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z" />,
  stats: <path d="M5 20V11M12 20V5M19 20v-7" />,
  swords: <path d="M4 4l9 9M4 4h4M4 4v4M20 4l-9 9M20 4h-4M20 4v4M7 17l-3 3M17 17l3 3M9 15l-2 2M15 15l2 2" />,
  train: <><rect x="5" y="3" width="14" height="14" rx="3" /><path d="M5 10h14M8 21l2-4M16 21l-2-4" /><circle cx="9" cy="13.5" r=".8" /><circle cx="15" cy="13.5" r=".8" /></>,
  badge: <><circle cx="12" cy="15" r="6" /><path d="M8.5 10.2L6 3h4l2 5 2-5h4l-2.5 7.2" /></>,
  crown: <path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z" />,
  doc: <><path d="M6 3h8l4 4v14H6z" /><path d="M14 3v4h4M9 12h6M9 16h6" /></>,
  gift: <><rect x="3" y="8" width="18" height="5" rx="1" /><path d="M5 13v8h14v-8M12 8v13M12 8c-1-3-5-4.5-5.5-2S10 8 12 8zM12 8c1-3 5-4.5 5.5-2S14 8 12 8z" /></>,
  link: <path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1" />,
  lock: <><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></>,
  // Not in marca/files/icons yet (Design adds it): the tick on done tips and
  // ready pills.
  check: <path d="M5 12.5l4.5 4.5L19 7" />,
  pin: <><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z" /><circle cx="12" cy="9.5" r="2.5" /></>,
  // Not in marca/files/icons yet: Invite on Home and the invite sheet's
  // tiles (B016-share-3, Design spec design/invite-home). Same grid and stroke.
  personAdd: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c.8-3.5 3.3-5.5 6.5-5.5s5.7 2 6.5 5.5M19 8v6M16 11h6" /></>,
  whatsapp: <><path d="M3.5 20.5l1.4-4.2a8.5 8.5 0 1 1 3.2 3z" /><path d="M9 8.5c-.3 3.4 3 6.8 6.5 6.5l.8-1.8-2-1-1 .9c-1.2-.5-2.3-1.6-2.8-2.8l.9-1-1-2z" /></>,
  telegram: <path d="M21 4L3 11l6 2.2L18 7l-7 7.5 7.5 5.5z" />,
  instagram: <><rect x="4" y="4" width="16" height="16" rx="4.5" /><circle cx="12" cy="12" r="3.6" /><circle cx="16.6" cy="7.4" r=".7" fill="currentColor" /></>,
  xLogo: <path d="M5 4l14 16M19 4L5 20" />,
  facebook: <path d="M14.5 21v-8h3l.5-3.5h-3.5V7.8c0-1 .3-1.8 1.8-1.8H18V3c-.4 0-1.6-.2-3-.2-3 0-4.6 1.8-4.6 5V9.5H7.5V13h2.9v8" />,
  copy: <><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V5.5A1.5 1.5 0 0 0 14.5 4h-9A1.5 1.5 0 0 0 4 5.5v9A1.5 1.5 0 0 0 5.5 16H8" /></>,
} satisfies Record<string, ReactElement>;

export type IconName = keyof typeof ICONS;

export function Icon({
  name,
  title,
  className = "h-5 w-5",
  ...rest
}: { name: IconName; title?: string } & Omit<SVGProps<SVGSVGElement>, "name">) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`shrink-0 ${className}`}
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
      {...rest}
    >
      {ICONS[name]}
    </svg>
  );
}
