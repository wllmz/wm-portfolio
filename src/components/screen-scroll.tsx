"use client";

import { useEffect } from "react";

/* hauteur de la barre du haut : chaque écran s'arrête juste dessous */
const TOP_BAR = 56;
/* durée du glissé d'un écran à l'autre */
const DURATION = 450;
/* cumul de défilement à partir duquel un geste compte comme un cran */
const THRESHOLD = 40;
/* après un glissé, l'inertie d'un pavé tactile continue d'envoyer des crans :
   on les ignore tant qu'ils arrivent à moins de ce délai les uns des autres */
const QUIET_MS = 180;
/* l'inertie ne fait que décroître : deux crans de suite nettement plus forts
   chacun que le précédent (×BOOST, et d'au moins BOOST_MIN px) font un nouveau
   geste, même sans pause. Deux, car le navigateur peut fusionner deux crans
   d'inertie en un seul, plus fort. Pas avant GESTURE_MS après le dernier cran
   retenu, le temps que le doigt du geste précédent ait fini d'accélérer. Un
   cran de sens inverse plus faible que BOOST_MIN (le doigt qui se lève) est
   du bruit. */
const BOOST = 1.5;
const BOOST_MIN = 8;
const GESTURE_MS = 250;
/* un écran plus haut que la fenêtre se lit en plusieurs pas : on garde ce
   recouvrement entre deux pas pour ne pas perdre le fil */
const OVERLAP = 40;

/* les écrans, dans l'ordre : le hero, un par projet, l'à propos, le contact */
const SCREENS = ".hero, .ec-snap, #a-propos, #contact";

/* lent au départ et à l'arrivée */
const ease = (t: number) =>
  t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;

/** Sur desktop, la page d'accueil défile comme un slider : un cran de molette,
    un geste de pavé tactile ou une touche (flèches, page, espace) mène à
    l'écran suivant ou précédent, dans un glissé à durée fixe. Un écran plus
    haut que la fenêtre se lit en plusieurs pas. Rien sur mobile, avec le
    mouvement réduit, ni dans un champ ou une fenêtre qui défile elle-même. */
export function ScreenScroll() {
  useEffect(() => {
    const desktop = window.matchMedia(
      "(min-width: 1101px), (min-width: 821px) and (orientation: landscape)",
    );
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    const html = document.documentElement;
    let moving = false;
    /* après un glissé, on attend un nouveau geste (une pause, un cran qui
       repart à la hausse ou change de sens) avant d'avancer encore */
    let settle = false;
    let total = 0;
    let lastWheel = 0;
    /* le dernier cran reçu (valeur absolue, sens), et non le dernier geste :
       on suit la décroissance de l'inertie cran par cran. Avec le nombre de
       crans de suite en hausse et l'heure du dernier geste retenu, ils
       reconnaissent un nouveau geste dans l'inertie */
    let lastAbs = 0;
    let lastSign = 0;
    let rising = 0;
    let lastStep = 0;
    /* un geste reçu pendant un glissé : il part dès que celui-ci finit */
    let queued = 0;
    let frame = 0;

    /* une popup ouverte garde la main : le clavier ou la molette ne font
       jamais défiler la page dessous, même focus sorti de la popup */
    const active = () =>
      desktop.matches &&
      !reduce.matches &&
      !document.querySelector('[aria-modal="true"]');

    /* le haut de chaque écran dans la page, plus le bas de la page (pied) */
    const stops = () => {
      const tops = Array.from(
        document.querySelectorAll<HTMLElement>(SCREENS),
      ).map((el) =>
        Math.max(0, el.getBoundingClientRect().top + window.scrollY - TOP_BAR),
      );
      tops.push(html.scrollHeight - window.innerHeight);
      return [...new Set(tops.map(Math.round))].sort((a, b) => a - b);
    };

    const stop = () => {
      cancelAnimationFrame(frame);
      moving = false;
      html.style.scrollBehavior = "";
    };

    const glide = (to: number) => {
      const from = window.scrollY;
      moving = true;
      /* le défilement doux du CSS ralentirait chaque pas de l'animation */
      html.style.scrollBehavior = "auto";
      const start = performance.now();
      const step = (now: number) => {
        const t = Math.min(1, (now - start) / DURATION);
        window.scrollTo(0, from + (to - from) * ease(t));
        if (t < 1) {
          frame = requestAnimationFrame(step);
          return;
        }
        stop();
        const dir = queued;
        queued = 0;
        if (dir && active()) go(dir);
      };
      frame = requestAnimationFrame(step);
    };

    /* l'écran suivant ou précédent. Un écran plus haut que la fenêtre se lit
       en plusieurs pas, sans sauter plus d'une hauteur : son bas reste
       atteignable */
    const go = (dir: number) => {
      const y = window.scrollY;
      const list = stops();
      const screen = window.innerHeight - TOP_BAR;
      const target =
        dir > 0
          ? list.find((top) => top > y + 2)
          : [...list].reverse().find((top) => top < y - 2);
      if (target === undefined) return;
      const next =
        Math.abs(target - y) <= screen + 2
          ? target
          : y + dir * (screen - OVERLAP);
      glide(next);
    };

    /* un champ, une liste, une popup ou une carte de face qui défile
       elle-même gardent leur défilement */
    const free = (target: EventTarget | null) => {
      if (!(target instanceof Element)) return false;
      if (target.closest('input, textarea, select, [aria-modal="true"]'))
        return true;
      const card = target.closest<HTMLElement>(".face-card");
      return !!card && card.scrollHeight > card.clientHeight;
    };

    const onWheel = (e: WheelEvent) => {
      if (!active() || e.ctrlKey || free(e.target)) return;
      /* un geste horizontal (Maj + molette, retour arrière au pavé) passe */
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      e.preventDefault();
      const now = performance.now();
      /* Firefox peut compter en lignes plutôt qu'en pixels */
      const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      /* un cran nul (fin de phase d'un pavé) ne dit rien du geste : il
         fausserait le sens retenu */
      if (delta === 0) return;
      const abs = Math.abs(delta);
      const sign = Math.sign(delta);
      const quiet = now - lastWheel > QUIET_MS;
      /* un petit cran de sens inverse, sans pause : le doigt qui se lève */
      if (!quiet && sign !== lastSign && abs < BOOST_MIN) return;
      const turned = sign !== lastSign;
      rising =
        abs > lastAbs * BOOST && abs - lastAbs >= BOOST_MIN ? rising + 1 : 0;
      /* sans pause, des crans qui repartent à la hausse ou changent de sens ne
         sont plus de l'inertie : c'est un nouveau geste */
      const fresh =
        quiet || (now - lastStep > GESTURE_MS && (turned || rising >= 2));
      lastWheel = now;
      lastAbs = abs;
      lastSign = sign;
      if (settle && !fresh) return;
      /* un nouveau geste ou un demi-tour repartent de zéro ; une hausse au
         milieu d'un geste pas encore compté ne lui fait pas perdre ce qu'il
         a cumulé */
      if (quiet || settle || turned) total = 0;
      settle = false;
      total += delta;
      if (Math.abs(total) < THRESHOLD) return;
      const dir = Math.sign(total);
      total = 0;
      settle = true;
      lastStep = now;
      /* pendant un glissé, le geste attend son tour (un seul en réserve) */
      if (moving) queued = dir;
      else go(dir);
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !active()) return;
      if (e.altKey || e.ctrlKey || e.metaKey || free(e.target)) return;
      const space = e.key === " ";
      const down =
        ["ArrowDown", "PageDown"].includes(e.key) || (space && !e.shiftKey);
      const up = ["ArrowUp", "PageUp"].includes(e.key) || (space && e.shiftKey);
      if (!down && !up) {
        /* une autre touche (Tab vers un lien plus bas…) reprend la main */
        interrupt();
        return;
      }
      /* l'espace garde son rôle sur un bouton ou un lien */
      if (
        space &&
        e.target instanceof Element &&
        e.target.closest("button, a")
      ) {
        return;
      }
      e.preventDefault();
      if (!moving) go(down ? 1 : -1);
    };

    /* un clic (barre de défilement, lien de la barre du haut) ou un focus
       qui fait défiler vers lui interrompent le glissé */
    const interrupt = () => {
      queued = 0;
      if (moving) stop();
    };

    window.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", interrupt);
    window.addEventListener("focusin", interrupt);
    return () => {
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", interrupt);
      window.removeEventListener("focusin", interrupt);
      stop();
    };
  }, []);

  return null;
}
