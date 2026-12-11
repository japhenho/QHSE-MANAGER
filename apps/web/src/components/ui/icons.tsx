import type { ReactNode, SVGProps } from 'react';

export type IconProps = Omit<SVGProps<SVGSVGElement>, 'children'>;
export type IconComponent = (props: IconProps) => ReactNode;

/** Decorative by default (`aria-hidden`): the accessible name always comes from adjacent text. */
function createIcon(paths: ReactNode): IconComponent {
  return function Icon(props: IconProps) {
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 24 24"
        width="24"
        height="24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
        {...props}
      >
        {paths}
      </svg>
    );
  };
}

export const HomeIcon = createIcon(
  <>
    <path d="M3 10.5 12 3l9 7.5" />
    <path d="M5 9.5V21h14V9.5" />
    <path d="M10 21v-6h4v6" />
  </>,
);

export const ActivityIcon = createIcon(<path d="M3 12h4l3-8 4 16 3-8h4" />);

export const MenuIcon = createIcon(<path d="M4 6h16M4 12h16M4 18h16" />);

export const CloseIcon = createIcon(<path d="M6 6l12 12M18 6 6 18" />);

export const CheckCircleIcon = createIcon(
  <>
    <circle cx="12" cy="12" r="9" />
    <path d="m8 12.5 2.8 2.8L16 9.5" />
  </>,
);

export const AlertTriangleIcon = createIcon(
  <>
    <path d="M12 3.5 2.5 20h19L12 3.5Z" />
    <path d="M12 10v4.5M12 17.2v.1" />
  </>,
);

export const XCircleIcon = createIcon(
  <>
    <circle cx="12" cy="12" r="9" />
    <path d="m9 9 6 6M15 9l-6 6" />
  </>,
);

export const InfoIcon = createIcon(
  <>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 11v5.5M12 7.5v.1" />
  </>,
);

export const DotIcon = createIcon(<circle cx="12" cy="12" r="4" fill="currentColor" />);

export const InboxIcon = createIcon(
  <>
    <path d="M3 13.5 5.5 5h13L21 13.5V19H3v-5.5Z" />
    <path d="M3 13.5h5.5l1 2.5h5l1-2.5H21" />
  </>,
);

export const RefreshIcon = createIcon(
  <>
    <path d="M20 5v5h-5" />
    <path d="M4 19v-5h5" />
    <path d="M19.4 10A8 8 0 0 0 5.2 7.5M4.6 14a8 8 0 0 0 14.2 2.5" />
  </>,
);

export const WifiOffIcon = createIcon(
  <>
    <path d="M3 3l18 18" />
    <path d="M8.5 15.5a5 5 0 0 1 7 0M5 12a10 10 0 0 1 4-2.6M19 12a10 10 0 0 0-5.5-3M2 8.5A15 15 0 0 1 6 5.8M22 8.5A15 15 0 0 0 10 4.1" />
    <path d="M12 19.5v.1" />
  </>,
);

export const CompassIcon = createIcon(
  <>
    <circle cx="12" cy="12" r="9" />
    <path d="m15.5 8.5-2 5-5 2 2-5 5-2Z" />
  </>,
);

export const ShieldCheckIcon = createIcon(
  <>
    <path d="M12 3 4.5 6v6c0 4.5 3.2 7.5 7.5 9 4.3-1.5 7.5-4.5 7.5-9V6L12 3Z" />
    <path d="m8.8 12 2.3 2.3 4.2-4.6" />
  </>,
);

export const KeyIcon = createIcon(
  <>
    <circle cx="8" cy="15" r="4" />
    <path d="m11 12 9-9M17 6l3 3M14 9l2 2" />
  </>,
);

export const UsersIcon = createIcon(
  <>
    <circle cx="9" cy="8" r="3.5" />
    <path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.2a6.5 6.5 0 0 1 3.5 5.8" />
  </>,
);

export const ScrollIcon = createIcon(
  <>
    <path d="M6 3h12v15a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3v-1h10v1a3 3 0 0 0 3 3" />
    <path d="M9 8h6M9 12h6" />
  </>,
);

export const BuildingIcon = createIcon(
  <>
    <path d="M4 21V5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v16M15 9h3a2 2 0 0 1 2 2v10M2 21h20" />
    <path d="M8 7h3M8 11h3M8 15h3" />
  </>,
);

export const FileIcon = createIcon(
  <>
    <path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z" />
    <path d="M14 3v5h5" />
  </>,
);

export const BookIcon = createIcon(
  <>
    <path d="M5 4a1 1 0 0 1 1-1h12v16H6a1 1 0 0 0-1 1z" />
    <path d="M5 20a1 1 0 0 0 1 1h12v-2M9 7h6M9 11h4" />
  </>,
);

export const UploadIcon = createIcon(
  <>
    <path d="M12 16V4" />
    <path d="m7 9 5-5 5 5" />
    <path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" />
  </>,
);

export const DownloadIcon = createIcon(
  <>
    <path d="M12 4v12" />
    <path d="m7 11 5 5 5-5" />
    <path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" />
  </>,
);

export const TagIcon = createIcon(
  <>
    <path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9-9-9Z" />
    <path d="M7.5 7.5h.01" />
  </>,
);

export const SearchIcon = createIcon(
  <>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-4-4" />
  </>,
);

/** A clipboard with a tick: an action to carry out. */
export const ClipboardCheckIcon = createIcon(
  <>
    <rect x="5" y="4" width="14" height="17" rx="2" />
    <path d="M9 4V3h6v1M9 13l2 2 4-4" />
  </>,
);

export const TargetIcon = createIcon(
  <>
    <circle cx="12" cy="12" r="9" />
    <circle cx="12" cy="12" r="5" />
    <circle cx="12" cy="12" r="1" />
  </>,
);

export const ListChecksIcon = createIcon(
  <path d="M3 6l2 2 3-3M3 13l2 2 3-3M3 20h5M11 6h10M11 13h10M11 20h10" />,
);

export const ScanCheckIcon = createIcon(
  <path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M8 12l3 3 5-6" />,
);

export const GridIcon = createIcon(
  <>
    <rect x="3" y="3" width="18" height="18" rx="2" />
    <path d="M3 9h18M3 15h18M9 3v18M15 3v18" />
  </>,
);

export const ClockIcon = createIcon(
  <>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3 2" />
  </>,
);

export const IdCardIcon = createIcon(
  <>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <circle cx="9" cy="11" r="2.5" />
    <path d="M5.5 17a3.5 3.5 0 0 1 7 0M15 10h3M15 14h3" />
  </>,
);

export const ChartIcon = createIcon(<path d="M4 20V11M10 20V5M16 20v-6M21 20H3" />);

export const GraduationCapIcon = createIcon(
  <>
    <path d="M2 9.5 12 5l10 4.5-10 4.5z" />
    <path d="M6 11.5V16c2 2 10 2 12 0v-4.5" />
    <path d="M22 9.5V15" />
  </>,
);

export const CalendarIcon = createIcon(
  <>
    <rect x="3" y="5" width="18" height="16" rx="2" />
    <path d="M3 10h18M8 3v4M16 3v4" />
  </>,
);

/** A task broken into steps: task analyses (JSA). */
export const HardHatIcon = createIcon(
  <>
    <path d="M3 17h18v2H3z" />
    <path d="M5 17a7 7 0 0 1 14 0" />
    <path d="M10 10V6h4v4" />
  </>,
);

export const StepsIcon = createIcon(
  <>
    <path d="M4 6h4M4 12h4M4 18h4" />
    <path d="M11 6h9M11 12h9M11 18h9" />
  </>,
);

/** A signed form with a flame: permits to work and their types. */
export const PermitIcon = createIcon(
  <>
    <path d="M6 3h9l4 4v14H6z" />
    <path d="M15 3v4h4" />
    <path d="M12 17c-1.7 0-3-1.1-3-2.6 0-1.4 1.2-2.2 1.7-3.4.9.7 1.3 1.4 1.3 2 .5-.4.8-1 .9-1.6 1.2.9 2.1 2 2.1 3 0 1.5-1.3 2.6-3 2.6z" />
  </>,
);

/** Three arrows chasing each other: waste and its treatment routes. */
export const RecycleIcon = createIcon(
  <>
    <path d="M7 19H4.8a1.8 1.8 0 0 1-1.6-2.7L5 13" />
    <path d="M11 19h8.2a1.8 1.8 0 0 0 1.6-2.7L19 13" />
    <path d="M14 16l-3 3 3 3" />
    <path d="M8.3 9.5 10.4 6a1.8 1.8 0 0 1 3.1 0l1.2 2" />
    <path d="M5 13 3.7 8.2 8.3 9.5" />
    <path d="M19 13l1.3-4.8-4.8 1.1" />
  </>,
);

export const WrenchIcon = createIcon(
  <path d="M14.7 6.3a4 4 0 0 0-5.4 5.1L3 17.7 6.3 21l6.3-6.3a4 4 0 0 0 5.1-5.4l-2.6 2.6-2.4-.6-.6-2.4z" />,
);
