/** "A terminal is still running X. Closing the <what> stops it." */
export function terminalsText(busy: string[], what: "project" | "window") {
  const names = [...new Set(busy)].join(", ");
  return busy.length === 1
    ? `A terminal is still running ${names}. Closing the ${what} stops it.`
    : `${busy.length} terminals are still running (${names}). Closing the ${what} stops them.`;
}
