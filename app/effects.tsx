"use client";

import { useEffect } from "react";

// Camada de movimento do site:
// - grid de fundo com brilho que acompanha o mouse (só desktop);
// - borda luminosa nos cartões (.glow) seguindo o ponteiro;
// - botões (.cta) "magnéticos";
// - entrada suave das seções ao rolar ([data-reveal]);
// - cabeçalho translúcido ao rolar e menu marcando a seção atual.
export function Effects() {
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add("js");
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const finePointer = matchMedia("(hover: hover) and (pointer: fine)").matches;
    const cleanups: (() => void)[] = [];

    // Entrada ao rolar
    const reveal = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.classList.add("in");
          reveal.unobserve(entry.target);
        }
      }
    }, { rootMargin: "0px 0px -8% 0px", threshold: 0.12 });
    document.querySelectorAll("[data-reveal]").forEach((el) => reveal.observe(el));
    cleanups.push(() => reveal.disconnect());

    // Cabeçalho e menu ativo
    const header = document.querySelector(".header");
    const onScroll = () => header?.classList.toggle("scrolled", scrollY > 12);
    onScroll();
    addEventListener("scroll", onScroll, { passive: true });
    cleanups.push(() => removeEventListener("scroll", onScroll));
    const links = Array.from(document.querySelectorAll<HTMLAnchorElement>(".nav nav a"));
    const spy = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        links.forEach((a) => a.classList.toggle("current", a.hash === "#" + entry.target.id));
      }
    }, { rootMargin: "-45% 0px -50% 0px" });
    document.querySelectorAll("main section[id]").forEach((s) => spy.observe(s));
    cleanups.push(() => spy.disconnect());

    if (finePointer && !reduce) {
      // Brilho do fundo com leve atraso, para o movimento parecer natural.
      let tx = innerWidth / 2, ty = innerHeight / 3, x = tx, y = ty, frame = 0;
      const tick = () => {
        x += (tx - x) * 0.14;
        y += (ty - y) * 0.14;
        root.style.setProperty("--mx", `${x.toFixed(1)}px`);
        root.style.setProperty("--my", `${y.toFixed(1)}px`);
        frame = Math.abs(tx - x) + Math.abs(ty - y) > 0.5 ? requestAnimationFrame(tick) : 0;
      };
      const onMove = (e: PointerEvent) => {
        tx = e.clientX; ty = e.clientY;
        root.classList.add("pointer-on");
        if (!frame) frame = requestAnimationFrame(tick);

        // Borda luminosa do cartão sob o mouse
        const card = (e.target as Element | null)?.closest?.<HTMLElement>(".glow");
        if (card) {
          const r = card.getBoundingClientRect();
          card.style.setProperty("--x", `${e.clientX - r.left}px`);
          card.style.setProperty("--y", `${e.clientY - r.top}px`);
        }
        // Botão magnético
        const button = (e.target as Element | null)?.closest?.<HTMLElement>(".cta");
        if (button) {
          const r = button.getBoundingClientRect();
          button.style.setProperty("--tx", `${((e.clientX - r.left) / r.width - 0.5) * 8}px`);
          button.style.setProperty("--ty", `${((e.clientY - r.top) / r.height - 0.5) * 6}px`);
        }
      };
      const onLeaveButton = (e: PointerEvent) => {
        const el = e.target as HTMLElement;
        if (el.classList?.contains("cta")) { el.style.removeProperty("--tx"); el.style.removeProperty("--ty"); }
      };
      const onLeaveWindow = () => root.classList.remove("pointer-on");
      addEventListener("pointermove", onMove, { passive: true });
      document.addEventListener("pointerout", onLeaveButton, true);
      document.addEventListener("pointerleave", onLeaveWindow);
      cleanups.push(() => {
        removeEventListener("pointermove", onMove);
        document.removeEventListener("pointerout", onLeaveButton, true);
        document.removeEventListener("pointerleave", onLeaveWindow);
        cancelAnimationFrame(frame);
      });
    }
    return () => cleanups.forEach((fn) => fn());
  }, []);

  return <div className="bg" aria-hidden="true"><div className="bg-glow" /></div>;
}

/** Ícones desenhados (em vez de símbolos de texto). */
export type IconName = "check" | "calendar" | "chat" | "bolt" | "home" | "users" | "megaphone" | "sliders" | "scissors"
  | "send" | "plus" | "left" | "right" | "clock" | "x" | "search" | "money" | "chart"
  | "mic" | "clip" | "smile" | "image" | "camera" | "file" | "pin" | "card" | "eye" | "edit" | "box" | "lock" | "alert" | "copy" | "list" | "phone" | "qr";

export function Icon({ name, size = 14 }: { name: IconName; size?: number }) {
  const paths: Record<IconName, React.ReactNode> = {
    check: <path d="M5 12.5l4.2 4L19 7" />,
    calendar: <><rect x="4" y="5.5" width="16" height="14" rx="3" /><path d="M8 3.5v4M16 3.5v4M4 10h16" /></>,
    chat: <path d="M5 6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v6a2.5 2.5 0 0 1-2.5 2.5H11l-4 4v-4h0A2 2 0 0 1 5 13z" />,
    bolt: <path d="M13 3L6 13h5l-1 8 7-10h-5z" />,
    home: <path d="M4 11l8-6.5 8 6.5M6.5 9.5V19h11V9.5M10 19v-5h4v5" />,
    users: <><circle cx="9" cy="8.5" r="3.2" /><path d="M3.5 19c.6-3.3 2.8-5 5.5-5s4.9 1.7 5.5 5M15.5 5.6a3.1 3.1 0 0 1 0 5.8M17.5 14.3c1.7.6 2.8 2.1 3 4.7" /></>,
    megaphone: <path d="M4 10v4h3l7 4V6L7 10zM17 9.5a3.5 3.5 0 0 1 0 5M7 14l1.5 5h2.5l-1.3-4.4" />,
    sliders: <path d="M5 6h9M18 6h1M5 12h3M12 12h7M5 18h11M20 18h-1M14 4v4M8 10v4M16 16v4" />,
    scissors: <><circle cx="6.5" cy="7" r="2.5" /><circle cx="6.5" cy="17" r="2.5" /><path d="M8.6 8.4L20 16M8.6 15.6L20 8" /></>,
    send: <path d="M4 12l16-7-6 16-3-7zM11 14l9-9" />,
    plus: <path d="M12 5v14M5 12h14" />,
    left: <path d="M14.5 6l-6 6 6 6" />,
    right: <path d="M9.5 6l6 6-6 6" />,
    clock: <><circle cx="12" cy="12" r="8" /><path d="M12 7.5V12l3 2" /></>,
    x: <path d="M6 6l12 12M18 6L6 18" />,
    search: <><circle cx="11" cy="11" r="6" /><path d="M20 20l-4.5-4.5" /></>,
    money: <><rect x="3.5" y="6.5" width="17" height="11" rx="2.5" /><circle cx="12" cy="12" r="2.5" /><path d="M7 9.5v.01M17 14.5v.01" /></>,
    chart: <path d="M4 19h16M7 16v-5M11.5 16V7M16 16v-8" />,
    mic: <><rect x="9" y="3.5" width="6" height="11" rx="3" /><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" /></>,
    clip: <path d="M20 11.5l-7.8 7.8a5 5 0 0 1-7.1-7.1L13 4.3a3.4 3.4 0 0 1 4.8 4.8l-7.7 7.7a1.7 1.7 0 0 1-2.4-2.4l7.1-7.1" />,
    smile: <><circle cx="12" cy="12" r="8.5" /><path d="M8.5 14a4.5 4.5 0 0 0 7 0M9 9.5v.01M15 9.5v.01" /></>,
    image: <><rect x="3.5" y="4.5" width="17" height="15" rx="3" /><circle cx="9" cy="10" r="1.8" /><path d="M20.5 16l-5-5-8.5 8.5" /></>,
    camera: <><path d="M4 8.5A2 2 0 0 1 6 6.5h2l1.5-2h5l1.5 2h2a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" /><circle cx="12" cy="12.5" r="3.3" /></>,
    file: <><path d="M14 3.5H7.5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8z" /><path d="M14 3.5V8h4.5M9 13h6M9 16.5h4" /></>,
    phone: <><rect x="7" y="3" width="10" height="18" rx="2.5" /><path d="M11 17.5h2" /></>,
    qr: <><rect x="4" y="4" width="6" height="6" rx="1" /><rect x="14" y="4" width="6" height="6" rx="1" /><rect x="4" y="14" width="6" height="6" rx="1" /><path d="M14 14h2v2h-2zM18 18h2v2h-2zM14 18h2M18 14h2" /></>,
    pin: <><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z" /><circle cx="12" cy="10" r="2.4" /></>,
    card: <><rect x="3.5" y="6" width="17" height="12" rx="2.5" /><path d="M3.5 10h17M7 14.5h4" /></>,
    eye: <><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="3" /></>,
    edit: <path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16zM13.5 6.5l4 4" />,
    box: <><path d="M4 7.5L12 3.5l8 4v9l-8 4-8-4z" /><path d="M4 7.5l8 4 8-4M12 11.5v9" /></>,
    lock: <><rect x="5" y="10.5" width="14" height="10" rx="2.5" /><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" /></>,
    alert: <><path d="M12 4l9 16H3z" /><path d="M12 10v4.5M12 17.5v.01" /></>,
    copy: <><rect x="8.5" y="8.5" width="11" height="11" rx="2.5" /><path d="M15.5 8.5V6a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5" /></>,
    list: <path d="M8.5 6.5h11M8.5 12h11M8.5 17.5h11M4.5 6.5v.01M4.5 12v.01M4.5 17.5v.01" />,
  };
  return <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}
