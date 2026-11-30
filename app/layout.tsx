import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Barbermark | Gestão para barbearias",
  description: "Agenda, comandas e gestão da sua barbearia em um só app. Conheça a Barbermark.",
  icons: { icon: "/symbol-green.png" },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="pt-BR"><body>{children}</body></html>;
}
