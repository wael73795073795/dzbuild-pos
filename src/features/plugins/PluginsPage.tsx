import { PluginsManagerCard } from "./PluginsManagerCard";

export function PluginsPage() {
  const hasAnyContent = true;
  if (!hasAnyContent) return null;

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-4 sm:p-6">
      <PluginsManagerCard />
    </div>
  );
}
