import type { ReactNode } from "react";
// No link de teste as páginas são rotas no "#": o link troca a tela sem sair da página.
export default function Link({ href, children, className }: { href: string; children: ReactNode; className?: string }) {
  return <a className={className} href={"#" + href} onClick={(e) => {
    e.preventDefault();
    (globalThis as unknown as { __bmNav: { go(p: string): void } }).__bmNav.go(href === "/" ? "/painel" : href);
  }}>{children}</a>;
}
