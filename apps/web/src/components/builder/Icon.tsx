import type { SVGProps } from 'react';

/* Jeu d'icônes inline (aucune dépendance, aucun chargement réseau). */

export type IconName =
  | 'play'
  | 'pause'
  | 'reset'
  | 'download'
  | 'trash'
  | 'plus'
  | 'send'
  | 'stop'
  | 'monitor'
  | 'tablet'
  | 'smartphone'
  | 'file'
  | 'folder'
  | 'folder-open'
  | 'chevron-right'
  | 'chevron-down'
  | 'check'
  | 'alert'
  | 'x'
  | 'sparkles'
  | 'terminal'
  | 'code'
  | 'eye'
  | 'save'
  | 'logout'
  | 'arrow-left'
  | 'arrow-right'
  | 'cube'
  | 'layout'
  | 'motion'
  | 'shield'
  | 'bolt'
  | 'menu'
  | 'chat'
  | 'pencil';

interface IconDef {
  d: string;
  filled?: boolean;
  extra?: string;
}

const ICONS: Record<IconName, IconDef> = {
  play: { d: 'M7 4.5v15l12-7.5-12-7.5Z', filled: true },
  pause: { d: 'M8 5v14M16 5v14' },
  reset: { d: 'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5' },
  download: { d: 'M12 3v12m0 0 4.5-4.5M12 15l-4.5-4.5M4 19.5h16' },
  trash: { d: 'M4 7h16M9 7V4.5h6V7m-8 0 1 12.5h8L17 7M10 11v5M14 11v5' },
  plus: { d: 'M12 5v14M5 12h14' },
  send: { d: 'M4 12 20 4l-6 16-3.2-6.8L4 12Z' },
  stop: { d: 'M7 7h10v10H7z', filled: true },
  monitor: { d: 'M3.5 5h17v11h-17zM8.5 20h7M12 16v4' },
  tablet: { d: 'M5.5 3.5h13v17h-13zM11 17.5h2' },
  smartphone: { d: 'M8 3h8v18H8zM11 17.5h2' },
  file: { d: 'M6 3h8l4 4v14H6zM14 3v4h4' },
  folder: { d: 'M3 6.5h6l2 2.5h10v10.5H3z' },
  'folder-open': { d: 'M3 7h6l2 2.5h9M3 7v12.5h16.5L22 9.5H7.5L5 19' },
  'chevron-right': { d: 'm9 6 6 6-6 6' },
  'chevron-down': { d: 'm6 9 6 6 6-6' },
  check: { d: 'm5 12.5 4.5 4.5L19 7.5' },
  alert: { d: 'M12 4 2.8 19.5h18.4L12 4ZM12 10v4.5M12 17.2v.3' },
  x: { d: 'M6 6l12 12M18 6 6 18' },
  sparkles: {
    d: 'm12 3 1.9 5.4L19.5 10l-5.6 1.6L12 17l-1.9-5.4L4.5 10l5.6-1.6L12 3ZM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15ZM5 14l.6 1.9L7.5 16.5l-1.9.6L5 19l-.6-1.9L2.5 16.5l1.9-.6L5 14Z',
  },
  terminal: { d: 'm4.5 6 5 6-5 6M12 18h7.5' },
  code: { d: 'm8.5 7-5 5 5 5m7-10 5 5-5 5M14 4.5l-4 15' },
  eye: { d: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12ZM12 9.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6Z' },
  save: { d: 'M5 3.5h11l3 3V20.5H5zM8 3.5v5h7v-5M8 20.5v-6h8v6' },
  logout: { d: 'M9.5 4H5v16h4.5M14 8l4 4-4 4M18 12H9' },
  'arrow-left': { d: 'M19 12H5m0 0 6-6m-6 6 6 6' },
  'arrow-right': { d: 'M5 12h14m0 0-6-6m6 6-6 6' },
  cube: { d: 'm12 2.8 8.5 4.7v9L12 21.2l-8.5-4.7v-9L12 2.8ZM3.5 7.5 12 12.2l8.5-4.7M12 12.2v9' },
  layout: { d: 'M3.5 4.5h17v15h-17zM3.5 9.5h17M9.5 9.5v10' },
  motion: { d: 'M3 16c3.5 0 4.5-8 8-8s4.5 8 8 8M17 8.5h4M19 5.5h2M19 11.5h2' },
  shield: { d: 'M12 3 4.5 6v5.5c0 4.5 3 7.8 7.5 9.5 4.5-1.7 7.5-5 7.5-9.5V6L12 3ZM9 12l2.2 2.2L15 10.2' },
  bolt: { d: 'M13 2.5 4.5 13.5H11l-1 8 8.5-11H12l1-8Z' },
  menu: { d: 'M4 7h16M4 12h16M4 17h16' },
  chat: { d: 'M4 5h16v11H9.5L4 20V5ZM8.5 10.5h.2M12 10.5h.2M15.5 10.5h.2' },
  pencil: { d: 'M4 20h4l10.5-10.5-4-4L4 16v4ZM13 7l4 4M15.5 4.5l1.8-1.8a1.4 1.4 0 0 1 2 0l1.5 1.5a1.4 1.4 0 0 1 0 2L19 8' },
};

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'name'> {
  name: IconName;
  size?: number;
}

export function Icon({ name, size = 16, className, ...props }: IconProps) {
  const icon = ICONS[name];
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill={icon.filled ? 'currentColor' : 'none'}
      stroke={icon.filled ? 'none' : 'currentColor'}
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={className}
      {...props}
    >
      <path d={icon.d} />
    </svg>
  );
}
