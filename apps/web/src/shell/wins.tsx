// The ends of things. A step: a small mint tick where your eyes or thumb are, and a tap you can feel. A branch: the same,
// with its name. A whole plan or project: paper in the air, once. Nothing here blocks or waits.
import { Check } from "lucide-react";
import { useEffect, useRef } from "react";
import { useShell } from "./shell";

const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
export function Wins() {
  const s = useShell(), win = s.ui.use((u) => u.win), sheet = s.ui.use((u) => !!u.sheet), canvas = useRef<HTMLCanvasElement>(null), big = win?.kind === "plan" || win?.kind === "project";
  useEffect(() => {
    if (!win) return;
    navigator.vibrate?.(big ? [14, 60, 14, 60, 28] : win.kind === "branch" ? [12, 50, 18] : 12);
    const t = setTimeout(() => s.ui.set({ win: null }), big ? 2800 : win.kind === "branch" ? 2400 : 1500);
    const stop = big && canvas.current && !still() ? paper(canvas.current) : undefined;
    return () => { clearTimeout(t); stop?.(); };
  }, [win, big, s]);
  const words = !win ? "" : win.kind === "branch" ? `${win.title ?? "That part"} is done. All of it` : win.nth === 1 ? "First win today" : win.nth ? `${win.nth} wins today` : "Done";
  return (
    <div className="pointer-events-none fixed inset-0 z-80" aria-live="polite">
      {!win ? null : big ? <canvas ref={canvas} className="size-full" aria-hidden="true" /> : (
        <div key={win.id} className={`absolute inset-x-0 flex justify-center px-4 ${sheet ? "top-[calc(var(--safe-t)+14px)]" : "bottom-[calc(var(--bar-bottom)+var(--keys,0px)+18px)]"}`}>
          <span className="flex animate-rise items-center gap-2.5 rounded-full bg-raised py-2 pr-4.5 pl-2 text-[14px] font-medium shadow-pop ring-1 ring-rest-a/35 phone:text-[16px]"><span className="grid size-6.5 animate-pop place-items-center rounded-full fill-rest text-on-accent"><Check size={15} strokeWidth={3} /></span>{words}</span>
        </div>
      )}
    </div>
  );
}
/** Strips of paper thrown up from the foot of the page, turning as they fall. */
function paper(c: HTMLCanvasElement) {
  const x = c.getContext("2d"); if (!x) return;
  const k = Math.min(2, devicePixelRatio || 1), W = innerWidth, H = innerHeight; c.width = W * k; c.height = H * k; x.scale(k, k);
  const css = getComputedStyle(document.documentElement), ink = ["--focus-a", "--focus-b", "--break-a", "--tag"].map((v) => css.getPropertyValue(v).trim());
  const bits = Array.from({ length: W < 700 ? 70 : 120 }, (_, i) => { const a = -Math.PI / 2 + (Math.random() - .5) * 1.1, v = (.75 + Math.random() * .6) * Math.sqrt(H) * .62; return { x: W / 2 + (Math.random() - .5) * 80, y: H + 10, vx: Math.cos(a) * v * 1.5, vy: Math.sin(a) * v, w: 4 + Math.random() * 4, h: 9 + Math.random() * 8, r: Math.random() * 6, vr: (Math.random() - .5) * .24, f: Math.random() * 6, c: ink[i % ink.length]! }; });
  let raf = 0, last = performance.now(); const t0 = last;
  const frame = (t: number) => {
    const d = Math.min(3, (t - last) / 16.7); last = t; x.clearRect(0, 0, W, H);
    for (const p of bits) { p.vy += .34 * d; p.vx *= 1 - .014 * d; if (p.vy > 5) p.vy = 5; p.x += p.vx * d + Math.sin(p.f) * .6; p.y += p.vy * d; p.r += p.vr * d; p.f += .16 * d; x.save(); x.globalAlpha = Math.max(0, Math.min(1, (2700 - (t - t0)) / 600)); x.translate(p.x, p.y); x.rotate(p.r); x.scale(Math.cos(p.f), 1); x.fillStyle = p.c; x.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); x.restore(); }
    if (t - t0 < 2700) raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);
  return () => cancelAnimationFrame(raf);
}
