import { useEffect, useRef } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { onMessage, send } from '../api';
import { getState } from '../store';

// Terminals stay dark in both themes: agents pick their colors for a dark background.
const THEME = {
  background: '#101218', foreground: '#dfe2ea', cursor: '#6ea8ff', selectionBackground: '#34405c',
  black: '#1b1e26', red: '#ff6b85', green: '#4fd394', yellow: '#f7c948', blue: '#6ea8ff', magenta: '#ff7ac8', cyan: '#4bd0dd', white: '#dfe2ea',
  brightBlack: '#6c7488', brightRed: '#ff93a6', brightGreen: '#7ee6b2', brightYellow: '#ffdc7a', brightBlue: '#97c0ff', brightMagenta: '#ffa3d9', brightCyan: '#7fe3ec', brightWhite: '#ffffff',
};

export function XTerm({ id }: { id: string }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const term = new Terminal({
      fontFamily: '"SF Mono", Menlo, "JetBrains Mono", monospace',
      fontSize: getState().config?.settings.terminalFontSize ?? 13,
      cursorBlink: true,
      scrollback: 5000, // same as the server keeps
      theme: THEME,
      allowProposedApi: true,
      macOptionIsMeta: true,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host.current!);
    let ready = false;
    const pending: string[] = [];
    const off = onMessage((m) => {
      if (m.id !== id) return;
      if (m.t === 'replay') {
        term.reset();
        term.write(m.data);
        ready = true;
        for (const p of pending.splice(0)) term.write(p);
      } else if (m.t === 'out') {
        if (ready) term.write(m.data); else pending.push(m.data);
      } else if (m.t === 'open') {
        send({ t: 'attach', id });
      }
    });
    const offOpen = onMessage((m) => { if (m.t === 'open') send({ t: 'attach', id }); });
    // Automatic terminal replies (cursor position, device attributes, colors) come from the server's
    // headless terminal; sending the browser's too would duplicate them into the agent's input.
    const AUTO_REPLY = /^(\x1b\[\d+;\d+R|\x1b\[[?>][\d;]*c|\x1b\][0-9]+;rgb:[^\x07\x1b]*(\x07|\x1b\\)|\x1b\[\?\d+;\d+\$y)$/;
    const sub = term.onData((d) => { if (!AUTO_REPLY.test(d)) send({ t: 'input', id, data: d }); });
    let last = '';
    const doFit = () => {
      if (!host.current || host.current.offsetWidth < 20) return;
      try { fit.fit(); } catch { return; }
      const key = `${term.cols}x${term.rows}`;
      if (key !== last) {
        last = key;
        send({ t: 'resize', id, cols: term.cols, rows: term.rows });
      }
    };
    let raf = 0;
    const ro = new ResizeObserver(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(doFit); });
    ro.observe(host.current!);
    doFit();
    send({ t: 'attach', id });
    return () => {
      off();
      offOpen();
      sub.dispose();
      ro.disconnect();
      cancelAnimationFrame(raf);
      term.dispose();
    };
  }, [id]);
  return <div className="xterm-host nodrag nowheel nopan" ref={host} onMouseDown={(e) => e.stopPropagation()} />;
}
