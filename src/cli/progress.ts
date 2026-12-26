/** A single status line on stderr that never ends up in piped output. */
export function startProgress(enabled: boolean): { show(label: string): void; stop(): void } {
  if (!enabled) return { show() {}, stop() {} };
  let label = "";
  let since = 0;
  let timer: NodeJS.Timeout | undefined;
  const draw = () => {
    const seconds = Math.floor((performance.now() - since) / 1000);
    process.stderr.write(`\r\x1b[Krunning ${label}${seconds > 0 ? `  ${seconds}s` : ""}`);
  };
  return {
    show(next) {
      label = next;
      since = performance.now();
      draw();
      timer ??= setInterval(draw, 1000);
      timer.unref();
    },
    stop() {
      clearInterval(timer);
      if (label) process.stderr.write("\r\x1b[K");
      label = "";
    },
  };
}
