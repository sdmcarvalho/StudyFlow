"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BookIcon,
  BookmarkCheckIcon,
  CalendarIcon,
  CalendarMonthIcon,
  DocumentIcon,
  SettingsIcon,
  UsersIcon,
} from "@/components/ui/icons";
import styles from "./Sidebar.module.css";

const ITEMS = [
  { href: "/estudo", label: "Estudo", Icon: BookIcon },
  { href: "/testes", label: "Testes", Icon: BookmarkCheckIcon },
  { href: "/calendario", label: "Calendário", Icon: CalendarMonthIcon },
  { href: "/agenda", label: "Agenda", Icon: CalendarIcon },
  { href: "/configuracao", label: "Configuração", Icon: SettingsIcon },
];

/** Só o superusuário vê este item; vem logo depois de Configuração. */
const SUPER_ITEMS = [{ href: "/usuarios", label: "Usuários", Icon: UsersIcon }];

type SidebarProps = { id: string; open: boolean; onNavigate: () => void; isSuper: boolean };

export function Sidebar({ id, open, onNavigate, isSuper }: SidebarProps) {
  const pathname = usePathname();
  const items = isSuper ? [...ITEMS, ...SUPER_ITEMS] : ITEMS;

  return (
    <aside id={id} className={`${styles.sidebar} ${open ? styles.open : ""}`}>
      <div className={styles.brand}>
        <span className={styles.brandMark} aria-hidden="true">
          <DocumentIcon />
        </span>
        <span className={styles.brandName}>StudyFlow</span>
      </div>

      <nav className={styles.nav} aria-label="Navegação principal">
        {items.map(({ href, label, Icon }) => {
          const active = pathname === href || pathname.startsWith(`${href}/`);
          return (
            <Link
              key={href}
              href={href}
              className={`${styles.item} ${active ? styles.active : ""}`}
              aria-current={active ? "page" : undefined}
              onClick={onNavigate}
            >
              <span className={styles.icon} aria-hidden="true">
                <Icon />
              </span>
              <span className={styles.label}>{label}</span>
              <span className={styles.tooltip} role="tooltip">
                {label}
              </span>
            </Link>
          );
        })}
      </nav>
    </aside>
  );
}
