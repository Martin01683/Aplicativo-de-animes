import { Component, createRef, type ReactNode } from 'react';

interface KeepInPlaceProps {
  /**
   * What can move the children (for example the download progress shown above
   * them). Whenever this value changes, the children are kept where they were.
   */
  watch: unknown;
  className?: string;
  children: ReactNode;
}

interface Snapshot {
  scroller: HTMLElement;
  top: number;
}

/** Nearest ancestor that scrolls vertically, or the page itself. */
function findScrollContainer(el: HTMLElement): HTMLElement {
  for (let node = el.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') return node;
  }
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement;
}

function visibleArea(scroller: HTMLElement): { top: number; bottom: number } {
  if (scroller === document.scrollingElement || scroller === document.documentElement) {
    return { top: 0, bottom: window.innerHeight };
  }
  const rect = scroller.getBoundingClientRect();
  return { top: rect.top, bottom: rect.bottom };
}

/**
 * Keeps its children at the same place on screen when `watch` changes: if a
 * layout change above them moved them, the nearest scroll container is scrolled
 * by the same distance. Only while they are on screen, so it never moves what
 * the user scrolled to instead.
 *
 * For buttons with a status card above them (APK download progress): without
 * it, the card appearing, growing and going away pushes the buttons around
 * under the user's finger.
 *
 * A class component because getSnapshotBeforeUpdate is the only React hook into
 * the moment right before the DOM changes.
 */
export class KeepInPlace extends Component<KeepInPlaceProps> {
  private readonly ref = createRef<HTMLDivElement>();

  getSnapshotBeforeUpdate(prevProps: KeepInPlaceProps): Snapshot | null {
    if (Object.is(prevProps.watch, this.props.watch)) return null;
    const el = this.ref.current;
    if (!el) return null;
    const scroller = findScrollContainer(el);
    const rect = el.getBoundingClientRect();
    const view = visibleArea(scroller);
    if (rect.bottom <= view.top || rect.top >= view.bottom) return null;
    return { scroller, top: rect.top };
  }

  componentDidUpdate(_prevProps: KeepInPlaceProps, _prevState: unknown, snapshot: Snapshot | null) {
    const el = this.ref.current;
    if (!snapshot || !el) return;
    // Measured after the browser already did its own adjustments (native scroll
    // anchoring, clamping at the end of the page), so this only fixes what is left.
    const moved = el.getBoundingClientRect().top - snapshot.top;
    if (Math.abs(moved) >= 0.5) snapshot.scroller.scrollTop += moved;
  }

  render() {
    return (
      <div ref={this.ref} className={this.props.className}>
        {this.props.children}
      </div>
    );
  }
}
