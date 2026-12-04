// A template, not a layout: it is made fresh for each screen, so moving between tabs fades the new
// screen in (and its loading placeholder before it). Opacity only, on the page's own top-level
// pieces, so anything pinned to the window inside a page stays exactly where it is. Changing a
// filter or opening a conversation only changes the query string, which does not remount this.
export default function AdminTemplate({ children }: { children: React.ReactNode }) {
  return <div className="enter-each">{children}</div>;
}
