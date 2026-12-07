/** Small uppercase heading used by every Repo panel section. */
export function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-1.5 px-2 mb-1 uppercase text-xs text-muted-foreground">
      {children}
    </div>
  );
}
