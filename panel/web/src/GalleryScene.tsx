import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import type { Ref } from "react";
import { aimFor, slideFor, startGallery } from "./gallery";
import type { Gallery } from "./gallery";
import nightWide from "./assets/gallery-night-wide.webp";
import nightTall from "./assets/gallery-night-tall.webp";
import dawnWide from "./assets/gallery-dawn-wide.webp";
import dawnTall from "./assets/gallery-dawn-tall.webp";

export interface Scene {
  drop: () => void;
  refuse: () => void;
  /** Off to the light; false if the scene is only a picture. */
  go: () => boolean;
}

/** The qanat around the sign-in form: a still picture, and the living scene over it where the device can. */
export function GalleryScene({ night, rtl, still, ref }: { night: boolean; rtl: boolean; still: boolean; ref: Ref<Scene> }) {
  const box = useRef<HTMLDivElement>(null);
  const run = useRef<Gallery | null>(null);
  const [live, setLive] = useState(false);
  const [at, setAt] = useState(50);
  const lastDrop = useRef(0);

  useImperativeHandle(ref, () => ({
    drop: () => {
      const now = performance.now();
      if (now - lastDrop.current < 140) return;
      lastDrop.current = now;
      run.current?.drop();
    },
    refuse: () => run.current?.refuse(),
    go: () => {
      if (!run.current || !box.current?.classList.contains("is-live")) return false;
      run.current.go();
      return true;
    },
  }));

  useEffect(() => {
    const el = box.current;
    if (!el || still) return;
    // A new canvas each time: one whose context was given up cannot be used again.
    const canvas = document.createElement("canvas");
    el.append(canvas);
    const off = () => {
      run.current?.stop();
      run.current = null;
      setLive(false);
      canvas.remove();
    };
    run.current = startGallery(canvas, {
      night,
      aim: () => aimFor(el.clientWidth, el.clientHeight, document.documentElement.dir === "rtl"),
      onReady: () => setLive(true),
      onGiveUp: off,
    });
    return off;
  }, [night, still]);

  // The picture was taken looking straight on; slid aside, its light falls where the scene's will.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const place = () => setAt(slideFor(el.clientWidth, el.clientHeight, rtl));
    place();
    const watch = new ResizeObserver(place);
    watch.observe(el);
    return () => watch.disconnect();
  }, [rtl]);

  const [wide, tall] = night ? [nightWide, nightTall] : [dawnWide, dawnTall];
  return (
    <div className={`gallery ${live ? "is-live" : ""}`} ref={box} aria-hidden="true">
      <picture>
        <source media="(max-width: 899px)" srcSet={tall} />
        <img src={wide} alt="" style={{ objectPosition: `${at}% 50%` }} />
      </picture>
    </div>
  );
}
