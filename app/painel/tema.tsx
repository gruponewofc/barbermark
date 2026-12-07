"use client";

// Configurações → Aparência: o dono escolhe a cor da barbearia no círculo cromático
// ou numa cor pronta. A prévia muda o painel inteiro na hora; só vale depois de salvar.
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { Icon } from "../effects";
import { applyTheme, DEFAULT_COLOR, hexToHsl, hslToHex, normalizeHex, onColor, PRESETS, readable, type Hsl } from "../../lib/theme";

const LOGO = "/logo-green.png";

/** Logo da Barbermark pintado com a cor do tema (o PNG é usado como máscara). */
export function BrandLogo({ width, className = "" }: { width: number; className?: string }) {
  const mask = `url(${LOGO}) center / contain no-repeat`;
  return <span role="img" aria-label="Barbermark" className={"bm-logo " + className}
    style={{ width, height: Math.round(width * 93 / 800), WebkitMask: mask, mask } as CSSProperties} />;
}

/** Círculo cromático: o ângulo escolhe o tom, a distância do centro escolhe a força da cor. */
export function ColorWheel({ value, onChange, size = 220 }: { value: Hsl; onChange: (next: Hsl) => void; size?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const pick = (e: PointerEvent<HTMLDivElement>) => {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    const dx = e.clientX - (box.left + box.width / 2), dy = e.clientY - (box.top + box.height / 2);
    const r = box.width / 2;
    let h = Math.round(Math.atan2(dx, -dy) * 180 / Math.PI); if (h < 0) h += 360;
    const s = Math.round(Math.min(1, Math.hypot(dx, dy) / r) * 100);
    onChange({ ...value, h, s });
  };
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 10 : 2;
    const next = { ...value };
    if (e.key === "ArrowRight") next.h = (value.h + step) % 360;
    else if (e.key === "ArrowLeft") next.h = (value.h - step + 360) % 360;
    else if (e.key === "ArrowUp") next.s = Math.min(100, value.s + step);
    else if (e.key === "ArrowDown") next.s = Math.max(0, value.s - step);
    else return;
    e.preventDefault(); onChange(next);
  };
  const angle = (value.h - 90) * Math.PI / 180, dist = value.s / 100 * (size / 2);
  return <div ref={ref} className="tm-wheel" style={{ width: size, height: size, "--l": `${value.l}%` } as CSSProperties}
    role="slider" tabIndex={0} aria-label="Círculo cromático: setas para os lados mudam o tom, para cima e para baixo a força da cor"
    aria-valuemin={0} aria-valuemax={359} aria-valuenow={value.h} aria-valuetext={`Tom ${value.h}°, força ${value.s}%`}
    onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); pick(e); }}
    onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) pick(e); }}
    onKeyDown={keys}>
    <span className="tm-handle" style={{ left: size / 2 + Math.cos(angle) * dist, top: size / 2 + Math.sin(angle) * dist, background: hslToHex(value) }} />
  </div>;
}

type Act = (body: Record<string, unknown>, ok?: string) => Promise<unknown>;

export function Aparencia({ saved, shopName, busy, act }: { saved: string | null; shopName: string; busy: boolean; act: Act }) {
  const start = normalizeHex(saved) ?? DEFAULT_COLOR;
  const [hsl, setHsl] = useState<Hsl>(() => hexToHsl(start));
  const [hex, setHex] = useState(start);
  const [typed, setTyped] = useState(start);
  const used = readable(hex);
  const changed = hex !== start;

  // Prévia ao vivo no painel inteiro. Ao sair da tela sem salvar, volta a cor salva.
  const savedRef = useRef(saved);
  useEffect(() => { savedRef.current = saved; }, [saved]);
  useEffect(() => { applyTheme(hex); }, [hex]);
  useEffect(() => () => applyTheme(savedRef.current), []);

  const setFromHsl = (next: Hsl) => { const h = hslToHex(next); setHsl(next); setHex(h); setTyped(h); };
  const setFromHex = (value: string) => { const h = normalizeHex(value); if (!h) return; setHex(h); setTyped(h); setHsl(hexToHsl(h)); };

  return <div className="pn-grid2 tm">
    <section className="pn-card glow">
      <h2><Icon name="sliders" size={18} /> Cor da barbearia</h2>
      <p className="pn-sub">Escolha uma cor pronta ou toque no círculo. Ela vale para o painel da equipe, para a tela de login e para o app dos seus clientes.</p>

      <div className="tm-presets" role="radiogroup" aria-label="Cores prontas">
        {PRESETS.map((p) => <button key={p.color} type="button" role="radio" aria-checked={hex === p.color} title={p.name}
          className={"tm-swatch" + (hex === p.color ? " on" : "")} style={{ background: p.color }} onClick={() => setFromHex(p.color)}>
          {hex === p.color && <span style={{ color: onColor(p.color) }}><Icon name="check" size={16} /></span>}
          <small>{p.name}</small>
        </button>)}
      </div>

      <div className="tm-pick">
        <ColorWheel value={hsl} onChange={setFromHsl} />
        <div className="tm-side">
          <label className="tm-light">Brilho
            <input type="range" min={25} max={85} value={hsl.l} onChange={(e) => setFromHsl({ ...hsl, l: Number(e.target.value) })}
              style={{ background: `linear-gradient(90deg, ${hslToHex({ ...hsl, l: 25 })}, ${hslToHex({ ...hsl, l: 55 })}, ${hslToHex({ ...hsl, l: 85 })})` }} />
          </label>
          <label className="pn-form tm-hex">Código da cor
            <span><i style={{ background: hex }} /><input value={typed} maxLength={7} spellCheck={false} autoComplete="off"
              onChange={(e) => { setTyped(e.target.value); setFromHex(e.target.value); }} aria-invalid={!normalizeHex(typed)} /></span>
          </label>
          {used !== hex && <p className="tm-note">Essa cor é escura demais para o fundo do painel. Para dar para ler, usamos um tom mais claro dela: <b style={{ color: used }}>{used}</b>.</p>}
        </div>
      </div>

      <div className="tm-actions">
        <button type="button" className="cta" disabled={busy || !changed} onClick={() => act({ action: "tema_salvar", color: hex }, "Cor salva! Toda a equipe e os clientes já veem a nova cor.")}>
          <Icon name="check" /> Salvar cor
        </button>
        {changed && <button type="button" className="pn-link-btn" onClick={() => setFromHex(start)}>Desfazer</button>}
        {start !== DEFAULT_COLOR && !changed && <button type="button" className="pn-link-btn" disabled={busy}
          onClick={() => { setFromHex(DEFAULT_COLOR); act({ action: "tema_salvar", color: null }, "Voltou para o verde Barbermark."); }}>Voltar ao verde Barbermark</button>}
      </div>
    </section>

    <section className="pn-card">
      <h2><Icon name="eye" size={18} /> Prévia</h2>
      <p className="pn-sub small">É assim que fica. O painel ao lado já está mostrando a cor escolhida.</p>
      <div className="tm-preview">
        <BrandLogo width={130} />
        <b className="tm-shop">{shopName}</b>
        <div className="tm-row"><span className="tag confirmado">Confirmado</span><span className="tm-chip on">Hoje</span><span className="tm-chip">Amanhã</span></div>
        <div className="tm-slot"><span>14:30</span><b>Corte + barba</b><small>com Caio</small></div>
        <button type="button" className="cta" tabIndex={-1}>Marcar horário</button>
        <p className="tm-msg">Oi, João! Seu horário é <b>amanhã às 14:30</b>. Responda <b>Sim</b> para confirmar.</p>
      </div>
    </section>
  </div>;
}
