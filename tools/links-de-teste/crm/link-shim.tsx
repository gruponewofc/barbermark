import type { ReactNode } from "react";
// Na versão de teste não há outras páginas: o link vira só o conteúdo.
export default function Link({ children, className }: { href: string; children: ReactNode; className?: string }) {
  return <span className={className}>{children}</span>;
}
