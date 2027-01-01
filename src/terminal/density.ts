export function density() {
  return window.devicePixelRatio || 1;
}

// Moving between displays or changing zoom can leave the CSS box unchanged.
export function watchDensity(notify: () => void) {
  let resolution: MediaQueryList | undefined;
  const update = () => {
    resolution?.removeEventListener?.("change", update);
    resolution = window.matchMedia?.(`(resolution: ${density()}dppx)`);
    resolution?.addEventListener?.("change", update);
    notify();
  };
  update();
  window.addEventListener("resize", update);
  return () => {
    window.removeEventListener("resize", update);
    resolution?.removeEventListener?.("change", update);
  };
}
